// Render a TUNL gameplay montage headlessly, frame by frame (Play / YouTube promo, App Store preview).
// node render-video.mjs <outDir> [day] [WxH out, default 1920x1080] [skin]
// 1920x886 = the App Store preview raster (iPhone 6.9"/6.5", Duo); its cut is shortened to fit 30 s.
import { launch, Session } from './cdp.mjs';
import { setTimeout as sleep } from 'node:timers/promises';
import fs from 'node:fs';
import path from 'node:path';

const AUTOPILOT = fs.readFileSync(new URL('./autopilot.js', import.meta.url), 'utf8');
const OUT = process.argv[2];
const DAY = process.argv[3] || '20260918';
fs.mkdirSync(OUT, { recursive: true });
const [OW, OH] = (process.argv[4] || '1920x1080').split('x').map(Number);
const PREVIEW = OH !== 1080;
const VW = 956, VH = Math.round(956 * OH / OW), DPR = OW / 956;

const { proc, wsUrl } = await launch(9334);
const s = await Session.attach(wsUrl);
await s.send('Page.enable'); await s.send('Runtime.enable');
await s.send('Network.enable'); await s.send('Network.setCacheDisabled', { cacheDisabled: true });
await s.send('Emulation.setDeviceMetricsOverride', { width: VW, height: VH, deviceScaleFactor: DPR, mobile: false });
await s.send('Emulation.setLocaleOverride', { locale: 'en-US' });
await s.send('Page.addScriptToEvaluateOnNewDocument', { source: `
  window.webkit = { messageHandlers: new Proxy({}, { get: () => ({ postMessage(){} }) }) };
  try { localStorage.clear();
    localStorage.setItem('tunnel_record_reset_v15','1'); localStorage.setItem('tunnel_best','1284');
    localStorage.setItem('tunnel_lifetime_dist','1840000'); localStorage.setItem('tunnel_total_runs','210');
    localStorage.setItem('tunnel_skin','${process.argv[5] || 3}'); localStorage.setItem('tunnel_all_ships','1');
    localStorage.setItem('tunnel_stardust','46'); localStorage.setItem('tunnel_shards','780');
    localStorage.setItem('tunnel_streak','12'); localStorage.setItem('tunnel_daily_runs','7');
    localStorage.setItem('tunnel_lang','en'); localStorage.setItem('tunl_notif_prompt_done','1');
  } catch(e){}` });

await s.send('Page.navigate', { url: `http://localhost:8787/tunl.html?d=${DAY}` });
for (let t = 0; t < 60; t++) {
  await sleep(500);
  if (await s.eval(`typeof getTheme === 'function' && typeof phase !== 'undefined' && document.readyState === 'complete'`)) break;
}
await sleep(1200);
await s.eval(AUTOPILOT);
await s.eval(`document.fonts.ready.then(()=>1)`);
await s.eval(`(()=>{ __tunl.freeze(); dayGrantT=0; for(let i=0;i<240;i++) update(1/60); dayGrantT=0; return 1; })()`);
console.log('canvas', await s.eval(`cv.width+'x'+cv.height`));

let n = 0;
async function grab() {
  const d = await s.eval(`cv.toDataURL('image/jpeg', 0.94)`);
  fs.writeFileSync(path.join(OUT, `f${String(n++).padStart(5, '0')}.jpg`), Buffer.from(d.split(',')[1], 'base64'));
}
// One video frame = two 1/60 game steps. `js` advances the game by one frame.
async function seg(name, frames, js, untilJs) {
  const start = n;
  for (let i = 0; i < frames; i++) {
    await s.eval(js); await s.eval('draw()'); await grab();
    if (untilJs && await s.eval(untilJs)) break;
  }
  console.log(name, n - start, 'frames', await s.eval(`JSON.stringify({phase, score, sx:Math.round(scrollX)})`));
}
const UPD = `(()=>{ update(1/60); update(1/60); })()`;
const FLY = `__tunl.run(2)`;
async function ff(stopJs, max = 30000) {
  const r = await s.eval(`JSON.stringify(__tunl.run(${max}, ()=> (${stopJs})))`);
  console.log('  ff', r);
  if (!JSON.parse(r).ok) throw new Error('autopilot died while fast-forwarding');
}
const calm = `milestoneFlash<=0 && levelIntroT<=0 && notifs.length===0`;

const L = (a, b) => PREVIEW ? b : a;
await seg('title', L(54, 45), UPD);
await s.eval(`startPlay()`);
await seg('approach', L(210, 170), FLY, `approachLeft<=0 && typeof scrollX!=='undefined' && scrollX>W*0.6`);
await ff(`score>=280 && ${calm}`);
await seg('flight', L(150, 135), FLY);
await ff(`score>=420 && frenzyTime<=0 && warpTime<=0 && ${calm}`);
await s.eval(`frenzyMeter = frenzyCost`);
await seg('star', L(225, 165), FLY);
await ff(`score>=620 && frenzyTime<=0 && frenzyChargeT<=0 && warpTime<=0 && ${calm}`);
await s.eval(`laserTime = LASER_SEC`);
await seg('laser', L(165, 120), FLY);
await ff(`score>=820 && laserTime<=0 && ${calm}`);
await s.eval(`shieldCount = Math.max(shieldCount, 2)`);
await seg('deep', L(90, 75), FLY);
// The crash: let go and let gravity take the ship into the floor.
await s.eval(`shieldCount=0; invulnT=0; hullScratches=0; wallGraceT=0; runCoins=Math.max(runCoins,38)`);
await seg('crash', 200, `(()=>{ holding=false; update(1/60); update(1/60); })()`, `phase==='dead' && deadT>2.6`);

console.log('total', n, 'frames =', (n / 30).toFixed(1), 's');
s.close(); proc.kill();
