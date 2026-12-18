// App Store creative assets (iOS 27 product page header 21:9 + search card 3:2), rendered by the
// game itself, headlessly, at the exact store raster - no upscaling. 2026-12-18, after Fruit
// Fugitives' code-rendered header loop.
//
// Needs a capture copy of the game whose constants.js reads the ship's x from window.__PXF
// (so the ship can sit in Apple's centred safe area), served on :8788:
//   rsync -a tunl.html src <dir>/ && sed -i '' 's/const PX      = W  \* 0.22;/const PX = W * (window.__PXF || 0.22);/' <dir>/src/constants.js
//
//   node header-video.mjs stills <outDir> <day,day,...>      contact sheet of candidate moments (1x)
//   node header-video.mjs video  <outDir> <day> <plan.json>  3840x1646 frames -> header mp4
//   node header-video.mjs still  <outDir> <day> <plan.json> <name>   one full-res still (search card: outW/outH in the plan)
//
// The HUD is switched off (drawHUD no-op) - a header carries no score or buttons. The loop is
// made seamless by crossfading the clip's tail into its head (ffmpeg, see the video branch).
import { launch, Session } from './cdp.mjs';
import { setTimeout as sleep } from 'node:timers/promises';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const AUTOPILOT = fs.readFileSync(new URL('./autopilot.js', import.meta.url), 'utf8');
const [MODE, OUT, DAYS, PLAN, NAME] = process.argv.slice(2);
fs.mkdirSync(OUT, { recursive: true });

const plan = PLAN ? JSON.parse(fs.readFileSync(PLAN, 'utf8')) : {};
const PXF = plan.pxf ?? 0.42;
// zoom: the store frame shows a 956/zoom-wide window of the game, the camera following the ship.
const ZOOM = plan.zoom ?? 1.75;
const OUTW = MODE === 'stills' ? 956 : (plan.outW ?? 3840), OUTH = MODE === 'stills' ? 410 : (plan.outH ?? 1646);
let VW = 956, VH = plan.vh ?? Math.round(956 * OUTH / OUTW), DPR = 1;
if (MODE !== 'stills') DPR = OUTW / (956 / ZOOM);

const { proc, wsUrl } = await launch(9341);
const s = await Session.attach(wsUrl);
await s.send('Page.enable'); await s.send('Runtime.enable');
await s.send('Network.enable'); await s.send('Network.setCacheDisabled', { cacheDisabled: true });
await s.send('Emulation.setDeviceMetricsOverride', { width: VW, height: VH, deviceScaleFactor: DPR, mobile: false });
await s.send('Emulation.setLocaleOverride', { locale: 'en-US' });
await s.send('Page.addScriptToEvaluateOnNewDocument', { source: `
  window.__PXF = ${PXF};
  window.webkit = { messageHandlers: new Proxy({}, { get: () => ({ postMessage(){} }) }) };
  try { localStorage.clear();
    localStorage.setItem('tunnel_record_reset_v15','1'); localStorage.setItem('tunnel_best','1284');
    localStorage.setItem('tunnel_lifetime_dist','1840000'); localStorage.setItem('tunnel_total_runs','210');
    localStorage.setItem('tunnel_skin','${plan.skin ?? 3}'); localStorage.setItem('tunnel_all_ships','1');
    localStorage.setItem('tunnel_stardust','46'); localStorage.setItem('tunnel_shards','780');
    localStorage.setItem('tunnel_streak','12'); localStorage.setItem('tunnel_daily_runs','7');
    localStorage.setItem('tunnel_lang','en'); localStorage.setItem('tunl_notif_prompt_done','1');
    localStorage.setItem('tunl_tutor_prac_done','1');
  } catch(e){}` });

async function load(day) {
  await s.send('Page.navigate', { url: `http://localhost:8788/tunl.html?d=${day}` });
  for (let t = 0; t < 60; t++) {
    await sleep(500);
    if (await s.eval(`typeof getTheme === 'function' && typeof phase !== 'undefined' && document.readyState === 'complete'`)) break;
  }
  await sleep(1200);
  await s.eval(AUTOPILOT);
  await s.eval(`document.fonts.ready.then(()=>1)`);
  await s.eval(`(()=>{ __tunl.freeze(); drawHUD = function(){}; window.__noNotif = () => { notifs.length = 0; milestoneFlash = 0; levelIntroT = 0; }; startPlay(); window.__cam = { y: null, k: ${plan.camK ?? 0.06} }; return 1; })()`);
}
const calm = `milestoneFlash<=0 && levelIntroT<=0 && notifs.length===0`;
async function ff(stopJs, max = 40000) {
  const r = JSON.parse(await s.eval(`JSON.stringify(__tunl.run(${max}, ()=> (${stopJs})))`));
  if (!r.ok) throw new Error('autopilot died: ' + JSON.stringify(r));
  return r;
}
// Camera: a window of (W/zoom x H/zoom) game px, centred on the ship's x, eased toward its y.
async function png(file, type = 'image/png') {
  await s.eval(`(__noNotif(), draw(), 1)`);
  const d = MODE === 'stills' ? await s.eval(`cv.toDataURL('${type}', 0.95)`) : await s.eval(`(()=>{
    const z = ${ZOOM}, ww = W / z, wh = ww * ${OUTH} / ${OUTW}, sc = cv.width / W;
    const c = window.__cam; c.y = c.y === null ? py : c.y + (py - c.y) * c.k;
    let y0 = Math.max(0, Math.min(H - wh, c.y - wh / 2 + ${plan.camBias ?? 0}));
    const x0 = PX - ww * ${plan.shipAt ?? 0.5};
    const o = window.__oc || (window.__oc = Object.assign(document.createElement('canvas'), { width: ${OUTW}, height: ${OUTH} }));
    const g = o.getContext('2d'); g.imageSmoothingQuality = 'high';
    g.drawImage(cv, x0 * sc, y0 * sc, ww * sc, wh * sc, 0, 0, o.width, o.height);
    return o.toDataURL('${type}', 0.95);
  })()`);
  fs.writeFileSync(file, Buffer.from(d.split(',')[1], 'base64'));
}
// Run the plan's staging: fast-forward to a score, then optional power-up.
async function stage(p) {
  await ff(`score>=${p.score ?? 300} && frenzyTime<=0 && warpTime<=0 && ${calm}`);
  for (const js of [].concat(p.ff || [])) await __ffExtra(js);
  if (p.laser) await s.eval(`laserTime = LASER_SEC`);
  if (p.star) await s.eval(`frenzyBegin()`);
  if (p.js) await s.eval(p.js);
  if (p.pre) await s.eval(`__tunl.run(${p.pre})`);
}
async function __ffExtra(js) { await ff(js); }

if (MODE === 'stills') {
  for (const day of DAYS.split(',')) {
    await load(day);
    for (const sc of [250, 450, 700]) {
      try {
        await ff(`score>=${sc} && ${calm}`);
        await png(path.join(OUT, `${day}-${sc}.png`));
        const st = await s.eval(`JSON.stringify({theme:getTheme().wall, sector:sectorAt(scrollX), stal:stalactites.length, coins:coins.length, warp:typeof portals!=='undefined'?portals.length:-1})`);
        console.log(day, sc, st);
      } catch (e) { console.log(day, sc, e.message); break; }
    }
  }
}

if (MODE === 'still') {
  await load(DAYS);
  await stage(plan);
  if (plan.after) await s.eval(`__tunl.run(${plan.after})`);
  await png(path.join(OUT, NAME));
  console.log('wrote', NAME, await s.eval(`cv.width+'x'+cv.height`));
}

if (MODE === 'video') {
  await load(DAYS);
  await stage(plan);
  const frames = path.join(OUT, 'frames');
  fs.rmSync(frames, { recursive: true, force: true }); fs.mkdirSync(frames);
  const total = Math.round((plan.seconds ?? 10) * 30) + 30;   // +1 s for the loop crossfade
  console.log('canvas', await s.eval(`cv.width+'x'+cv.height`), 'frames', total);
  for (let i = 0; i < total; i++) {
    if (plan.events && plan.events[i]) await s.eval(plan.events[i]);
    if (plan.everyFrame) await s.eval(plan.everyFrame);
    const r = JSON.parse(await s.eval(`JSON.stringify(__tunl.run(2))`));
    if (!r.ok && r.phase !== 'play') throw new Error('died at frame ' + i);
    await png(path.join(frames, `f${String(i).padStart(4, '0')}.png`));
    if (i % 30 === 0) process.stdout.write(i + ' ');
  }
  console.log();
}
s.close(); proc.kill();
