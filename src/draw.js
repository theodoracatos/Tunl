// TUNL. Copyright (c) 2026 Theodoracatos. All rights reserved. https://flytunl.ch
// ── Theme ─────────────────────────────────────────────────────────────
// One fixed rock palette for the whole calendar day (WEEKDAY_PALETTES,
// constants.js), not a within-run gradient by difficulty anymore -- see that
// array's doc comment. Recomputed from the real clock rather than cached at
// load, so a session left open across a UTC day boundary picks up the new
// day's rock the same way top5/dailyBest already roll over elsewhere.
function getTheme() {
    const p = WEEKDAY_PALETTES[weekdayIndex(_tunlActiveDate())];
    return { bg: WEEKDAY_BG, wall: p.wall, stal: p.stal, stalEdge: p.stalEdge, wallBase: p.wallBase };
}

// Depth light (constants.js DEPTH_LIGHT_* doc): how far the background is lifted toward
// the day's rock, and how strong the cave-mouth light is, at a world-x. Keyed to sectors,
// so it is the same on every device; nothing but drawWorld reads it.
function depthLightAt(wx) {
    const k = sectorAt(wx), n = DEPTH_LIGHT_STEPS.length;
    let level = k < n ? DEPTH_LIGHT_STEPS[k] : 0;
    if (k > 0 && k <= n) {
        const e = Math.max(0, (wx - sectorStartWx(k)) / DEPTH_STEP_EASE_WX);
        if (e < 1) level = lerp(DEPTH_LIGHT_STEPS[k - 1], level, e * e * (3 - 2 * e));
    }
    const u = Math.min(Math.max(wx / sectorStartWx(DEPTH_MOUTH_END_SECTOR), 0), 1);
    const t = u * u * (3 - 2 * u);
    return { lift: DEPTH_LIFT * level, mouth: DEPTH_MOUTH_ALPHA * (1 - t), mouthR: W * lerp(1.05, 0.45, t) };
}

// Run scenes (constants.js SCENE_* doc). Small canvases, pooled across runs so a session
// of quick restarts allocates a handful once instead of a few per run.
const _scenePool = [];
function _grabScene() {
    const c  = _scenePool.pop() || document.createElement('canvas');
    const rs = Math.min(_RASTER_SCALE, 2);
    const h  = Math.max(1, Math.round(H * SCENE_THUMB_H * rs));
    const w  = Math.max(1, Math.round(h * (SCENE_CROP_X1 - SCENE_CROP_X0) * W / H));
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    c.getContext('2d').drawImage(cv, W * SCENE_CROP_X0 * _RASTER_SCALE, 0,
        W * (SCENE_CROP_X1 - SCENE_CROP_X0) * _RASTER_SCALE, H * _RASTER_SCALE, 0, 0, w, h);
    return c;
}
function captureRunScenes() {
    if (phase === 'play') {
        // A warp or a backgrounded tab can jump a whole sector; that one is simply skipped.
        const k = sectorAt(scrollX), lastK = runScenes.length ? runScenes[runScenes.length - 1].k : -1;
        if (k > lastK && scrollX >= sectorStartWx(k) + SCENE_CAPTURE_LEAD_WX) {
            if (runScenes.length >= SCENE_MAX_KEPT) _scenePool.push(runScenes.splice(1, 1)[0].cv);
            runScenes.push({ k: k, cv: _grabScene() });
        }
    } else if (phase === 'dead' && !runDeathScene && deadT >= SCENE_DEATH_CAPTURE_SEC) {
        runDeathScene = { k: sectorAt(scrollX), cv: _grabScene() };
    }
}
function dropDeathScene() {
    if (runDeathScene) { _scenePool.push(runDeathScene.cv); runDeathScene = null; }
}
function resetRunScenes() {
    for (const s of runScenes) _scenePool.push(s.cv);
    runScenes.length = 0;
    dropDeathScene();
}

// Rough-rock silhouette noise for the wall's rendered edge (draw()'s "Wall
// arrays" block). A first version summed a few sine waves -- smooth by
// construction, so it only ever read as small ripples, never as an actual
// fractured edge. Real value noise instead: each octave's lattice points are
// connected with a straight LINE (_rockNoise), not smoothed, so the result
// has genuine corners rather than another curve -- stacked at three scales
// (big facets, medium chips, fine grain) the way a meteorite's broken
// surface actually reads. Deterministic hash of world-x (scrolls naturally,
// never writhes in place) plus a seed offset so the top and bottom edges use
// independent noise fields instead of mirroring the same bumps. Purely
// cosmetic: applied only to the rendered topArr/botArr, never to
// boundsAt()/boundsBase(), so collision is untouched.
function _rockHash(i) {
    const x = Math.sin(i * 127.1) * 43758.5453;
    return 2 * (x - Math.floor(x)) - 1;
}
function _rockNoise(x) {
    const i0 = Math.floor(x), t = x - i0;
    return _rockHash(i0) + t * (_rockHash(i0 + 1) - _rockHash(i0));
}
// Shared intensity CAP for the rock-noise treatment below (walls and
// stalactites both read this) -- set to 0 on request, so the ramp still
// runs (harmless: _rockRoughness() always returns 0) but every wall/
// stalactite edge is the plain smooth boundsAt() curve again. The noise
// functions and the ramp itself are left in place rather than ripped out,
// since this was a deliberate "turn it off", not "this approach was
// wrong" -- flip this one constant back up (0.3 was the last hand-tuned
// flat value, 1.0 the top of the score-1000 ramp) if it comes back.
const ROCK_ROUGHNESS_MAX = 0;

// Ramps the roughness from smooth (0) at the start of a run up to the full
// ROCK_ROUGHNESS_MAX cap at score 1000, reading `score` directly. The drain
// coin (systems.js) can now pull `score` DOWN mid-run, so this is no longer
// strictly monotone -- but `Math.min(score/1000, 1)` is still bounded to
// [<=0, 1] (update.js clamps score at 0) and the whole feature is currently
// off (ROCK_ROUGHNESS_MAX = 0), so a small dip just briefly eases the rock
// back toward smooth, which is fine. Plain linear ramp, not eased like
// _prog's sqrt -- "smooth" here just means no jump/step.
function _rockRoughness() {
    return Math.min(Math.max(score, 0) / 1000, 1) * ROCK_ROUGHNESS_MAX;
}

function _wallJagged(wx, seedOffset) {
    // Bail before the noise, not after multiplying it by zero. This runs twice per
    // wall sample and there are ~320 samples per frame at RSTEP 3, so with the
    // treatment switched off (ROCK_ROUGHNESS_MAX = 0, the shipping value) the six
    // _rockNoise calls per sample were ~3900 Math.sin per frame spent producing 0.
    // Measured 30.8 -> 2.5 us per frame's worth of wall samples.
    const r = _rockRoughness();
    if (r === 0) return 0;
    const x = wx + seedOffset;
    return (_rockNoise(x * 0.033) * 4.5   // big facets, ~30px feature scale
          + _rockNoise(x * 0.11)  * 2.2   // medium chips
          + _rockNoise(x * 0.30)  * 1.0)  // fine grain
         * r;
}

// Same rough-rock treatment as the walls, applied to a stalactite's own
// silhouette (draw()'s stalactite loop). Walks the same two cubic beziers
// the smooth silhouette used, but as a jagged polyline instead of a single
// curve, tapered to exactly zero jag at the base and tip (Math.sin(t*PI))
// so those two points stay sharp/flush rather than blunted. Returns one
// ordered point list, base_R -> tip -> base_L, exact at both ends -- the
// fill silhouette traces it forward, the edge-glow stroke below reuses the
// same array reversed, so the glow can never drift off the fill it's
// supposed to trace. Seeded on s.wx (fixed per stalactite) rather than
// screen-x, so the jag doesn't reshape as the stalactite scrolls by.
function _stalOutline(sx, hw, hw_base, len, dir, tipY, bLwall, bRwall, seed) {
    const STEPS = 6;
    const jAmp = hw * 0.22 * _rockRoughness();
    // Same early-out as _wallJagged: at jAmp 0 every _rockNoise below is multiplied
    // away, and this runs 12 times per on-screen stalactite per frame.
    const jag = jAmp === 0 ? () => 0 : (u) => _rockNoise(u) * jAmp;
    const bez = (p0, p1, p2, p3, t) => {
        const u = 1 - t;
        return u*u*u*p0 + 3*u*u*t*p1 + 3*u*t*t*p2 + t*t*t*p3;
    };
    const pts = [{ x: sx + hw_base, y: bRwall }]; // base_R, exact
    for (let i = 1; i <= STEPS; i++) {
        const t = i / STEPS, taper = Math.sin(t * Math.PI);
        const bx = bez(sx + hw_base, sx + hw*0.70, sx + hw*0.12, sx, t);
        const by = bez(bRwall, bRwall + dir*len*0.38, tipY - dir*len*0.18, tipY, t);
        pts.push({ x: bx + jag(seed + t * 9) * taper, y: by });
    }
    for (let i = 1; i <= STEPS; i++) {
        const t = i / STEPS, taper = Math.sin(t * Math.PI);
        const bx = bez(sx, sx - hw*0.12, sx - hw*0.70, sx - hw_base, t);
        const by = bez(tipY, tipY - dir*len*0.18, bLwall + dir*len*0.38, bLwall, t);
        pts.push({ x: bx + jag(seed + 100 + t * 9) * taper, y: by });
    }
    return pts; // [base_R, ...jagged, tip (exact), ...jagged, base_L (exact)]
}

// Small tileable rock-speckle pattern, built once at load and reused every
// frame by _paintStonePattern below -- filling with an already-rasterized
// CanvasPattern is one native fill call, far cheaper than any per-pixel noise
// computed in JS every frame.
const STONE_TILE = 72;
function _buildStonePattern() {
    const pc = document.createElement('canvas');
    pc.width = STONE_TILE; pc.height = STONE_TILE;
    const pctx = pc.getContext('2d');
    let seed = 42;
    const rnd = () => (seed = (seed * 9301 + 49297) % 233280) / 233280;
    for (let i = 0; i < 90; i++) {
        const x = rnd() * STONE_TILE, y = rnd() * STONE_TILE, r = 0.5 + rnd() * 1.6;
        pctx.beginPath();
        pctx.arc(x, y, r, 0, Math.PI * 2);
        pctx.fillStyle = rnd() < 0.5 ? 'rgba(0,0,0,0.35)' : 'rgba(255,255,255,0.10)';
        pctx.fill();
    }
    return pc;
}
const _stonePatternCanvas = _buildStonePattern();

// Paints the tiled stone pattern into the current clip region, scrolling in
// sync with scrollX. Caller is responsible for clipping to the wall shape
// first (ctx.save()/clip()) and restoring afterward.
//
// The texture is the tile already scaled to device pixels (smoothed once, here) and
// drawn 1:1 without filtering. Sampling the 72px tile with filtering at the raster
// scale every frame was the walls' main cost on a Redmi A5 (Mali, native app,
// 2026-12-02): a frozen deep scene went from 133 to 83 ms, with the texture matching
// the old one to 5/255 at most.
//
// A SHEET, not a CanvasPattern, wherever it fits (_STONE_SHEET_MAX_PX): on a GPU canvas
// the Android WebView (Chromium) read the pattern back from the GPU on every fill, ~28 ms
// a call blocked in fillRect on a Lenovo Tab M10, and those readbacks then made Chromium
// demote the whole game canvas to software raster on the main thread (native app traces,
// 2026-12-03). The sheet is the tile grid pre-drawn over the screen plus one tile of
// margin; each frame it is one drawImage shifted by the scroll, which measured free.
// Above the cap (a 3x iPhone would need ~33 MB) the 1:1 pattern stays; WebKit held
// 60 fps with it.
const _STONE_SHEET_MAX_PX = 6e6;
let _stonePat = null, _stonePatRs = 0, _stonePatSharp = false, _stoneSheet = null;
function _stonePattern() {
    const rs = _RASTER_SCALE;
    if ((_stonePat || _stoneSheet) && _stonePatRs === rs) return _stonePat;
    _stonePatRs = rs; _stonePat = null; _stoneSheet = null;
    const n = Math.max(1, Math.round(STONE_TILE * rs));
    const cols = Math.ceil((W + 8) / STONE_TILE) + 2, rows = Math.ceil((H + 16) / STONE_TILE) + 2;
    if (cols * rows * n * n <= _STONE_SHEET_MAX_PX) {
        const c = document.createElement('canvas');
        c.width = cols * n; c.height = rows * n;
        const g = c.getContext('2d');
        g.imageSmoothingEnabled = true;
        for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) g.drawImage(_stonePatternCanvas, i * n, j * n, n, n);
        _stoneSheet = { cv: c, w: cols * STONE_TILE, h: rows * STONE_TILE };
        return null;
    }
    const c = document.createElement('canvas');
    c.width = c.height = n;
    const g = c.getContext('2d');
    g.imageSmoothingEnabled = true;
    g.drawImage(_stonePatternCanvas, 0, 0, n, n);
    const pat = ctx.createPattern(c, 'repeat');
    if (pat && typeof pat.setTransform === 'function' && typeof DOMMatrix === 'function') {
        pat.setTransform(new DOMMatrix([STONE_TILE / n, 0, 0, STONE_TILE / n, 0, 0]));
        _stonePatSharp = true;
        return (_stonePat = pat);
    }
    _stonePatSharp = false;
    return (_stonePat = ctx.createPattern(_stonePatternCanvas, 'repeat'));
}
// box = [x0, y0, x1, y1] (optional): the caller's clip lies inside it, so only that part of
// the sheet is drawn - same mapping, same pixels, a fraction of the fill. The two wall
// passes drew a full screen each under their clip (~2 screens of fill a frame); fill rate
// is what a PowerVR GE8320 tablet runs out of (2026-12-03).
function _paintStonePattern(scrollX, alpha = 0.5, box = null) {
    const pat = _stonePattern();
    const o = scrollX % STONE_TILE;
    ctx.save();
    ctx.globalAlpha = alpha;
    if (_stoneSheet) {
        // The pattern's grid: a tile corner at (-o, 0); one tile of margin left and above.
        ctx.imageSmoothingEnabled = false;
        const S = _stoneSheet, ox = -o - STONE_TILE, oy = -STONE_TILE;
        if (box) {
            const kx = S.cv.width / S.w, ky = S.cv.height / S.h;   // sheet px per logical px
            const sx0 = Math.max(0, Math.floor((box[0] - ox) * kx) - 2), sx1 = Math.min(S.cv.width, Math.ceil((box[2] - ox) * kx) + 2);
            const sy0 = Math.max(0, Math.floor((box[1] - oy) * ky) - 2), sy1 = Math.min(S.cv.height, Math.ceil((box[3] - oy) * ky) + 2);
            if (sx1 > sx0 && sy1 > sy0)
                ctx.drawImage(S.cv, sx0, sy0, sx1 - sx0, sy1 - sy0, ox + sx0 / kx, oy + sy0 / ky, (sx1 - sx0) / kx, (sy1 - sy0) / ky);
        } else {
            ctx.drawImage(S.cv, ox, oy, S.w, S.h);
        }
    } else {
        if (_stonePatSharp) ctx.imageSmoothingEnabled = false;
        ctx.translate(-o, 0);
        ctx.fillStyle = pat;
        ctx.fillRect(o - 4, -8, W + 8, H + 16);
    }
    ctx.restore();
}

// ── Crystal stalactites (constants.js CRYSTAL_* doc) ──────────────────
// A cluster of upright, tapered prisms instead of the 1.0 cone. The ceiling
// grows a twin, the floor a druse; everything else that varies comes from the
// seed, never from rng(), so the cave stays identical on every device and a
// spike does not reshape as it scrolls past.
//
// Prism fields: a = tilt from the wall normal (0 = upright), L = length as a
// share of the spike length (of the nest height for lip crystals), w = half
// width at the foot in hw, wt = the share of that left at the shoulder, dx =
// lateral offset in hw, sh = where the shaft ends and the termination begins,
// lip = sits beside the collision triangle, on rock (see the doc block).
// The ceiling's twin. Sparser than the floor's druse - a stalactite is a
// slimmer thing than a stalagmite cluster - but built the same way, and for the
// same reason: a companion crystal has to stand CLOSE to the axis or the
// triangle's flank cuts it down. The first cut put the twin at dx 0.48 with a
// 0.24 tilt, and clampLen left 6-9% of the length of it: invisible at game size.
// Upright at dx 0.13 it keeps 70%.
const CRYSTAL_ARCH_TOP = {
    mirror: true,
    prisms: [
        { a: 0, L: 1.00, w: 0.72, wt: 0.34, dx:  0.00, sh: 0.55 },
        { a: 0, L: 0.70, w: 0.26, wt: 0.40, dx:  0.13, sh: 0.58 },
        { a: 0, L: 0.46, w: 0.24, wt: 0.40, dx: -0.19, sh: 0.58 },
        { a: 0, L: 0.80, w: 0.30, wt: 0.42, dx: -1.05, sh: 0.54, lip: true },
        { a: 0, L: 0.55, w: 0.26, wt: 0.42, dx:  1.12, sh: 0.54, lip: true },
    ],
};
const CRYSTAL_ARCH_BOT = {          // "Druse" - what grows from the floor
    mirror: true,
    prisms: [
        { a: 0, L: 1.00, w: 0.60, wt: 0.40, dx:  0.00, sh: 0.46 },
        { a: 0, L: 0.92, w: 0.22, wt: 0.44, dx:  0.11, sh: 0.58 },
        { a: 0, L: 0.78, w: 0.22, wt: 0.44, dx: -0.17, sh: 0.58 },
        { a: 0, L: 0.60, w: 0.20, wt: 0.46, dx:  0.34, sh: 0.56 },
        { a: 0, L: 0.46, w: 0.20, wt: 0.46, dx: -0.42, sh: 0.56 },
        { a: 0, L: 1.00, w: 0.34, wt: 0.44, dx:  0.86, sh: 0.52, lip: true },
        { a: 0, L: 0.86, w: 0.32, wt: 0.44, dx: -0.94, sh: 0.52, lip: true },
        { a: 0, L: 0.70, w: 0.30, wt: 0.46, dx:  1.44, sh: 0.54, lip: true },
        { a: 0, L: 0.56, w: 0.28, wt: 0.46, dx: -1.52, sh: 0.54, lip: true },
        { a: 0, L: 0.44, w: 0.26, wt: 0.46, dx:  2.00, sh: 0.54, lip: true },
        { a: 0, L: 0.34, w: 0.24, wt: 0.46, dx: -2.08, sh: 0.54, lip: true },
    ],
};

// 0..1 hash off the same deterministic field the rock noise uses.
function _cHash(i) { return 0.5 + 0.5 * _rockHash(i); }

function _toHsl(c) {
    const r = c[0]/255, g = c[1]/255, b = c[2]/255;
    const mx = Math.max(r,g,b), mn = Math.min(r,g,b), d = mx - mn;
    let h = 0;
    if (d) { h = mx === r ? ((g-b)/d + (g < b ? 6 : 0)) : mx === g ? ((b-r)/d + 2) : ((r-g)/d + 4); h *= 60; }
    const l = (mx+mn)/2;
    return [h, d ? d/(1 - Math.abs(2*l - 1)) : 0, l];
}
function _fromHsl(h, sat, l) {
    h = ((h % 360) + 360) % 360;
    const c = (1 - Math.abs(2*l - 1)) * sat, x = c * (1 - Math.abs((h/60) % 2 - 1)), m = l - c/2;
    let r, g, b;
    if (h < 60)       { r=c; g=x; b=0; }
    else if (h < 120) { r=x; g=c; b=0; }
    else if (h < 180) { r=0; g=c; b=x; }
    else if (h < 240) { r=0; g=x; b=c; }
    else if (h < 300) { r=x; g=0; b=c; }
    else              { r=c; g=0; b=x; }
    return [(r+m)*255, (g+m)*255, (b+m)*255];
}

// Tones for one material, cached: the theme only moves on a sector step, the
// deep palette drift or a warp, so this recomputes a few dozen times per run
// rather than per spike per frame.
let _crystalToneKey = '', _crystalTone = null;
function _crystalTones(theme, mat) {
    const key = theme.stalEdge.join(',') + '|' + mat.name;
    if (key === _crystalToneKey) return _crystalTone;
    const [h, sat] = _toHsl(theme.stalEdge);
    const base = _fromHsl(h, Math.min(1, sat * CRYSTAL_SAT), 0.58);
    const at = (l, sMul) => rgb(_fromHsl(h, Math.min(1, sat * CRYSTAL_SAT * (sMul === undefined ? 1 : sMul)), l));
    _crystalTone = {
        base,
        lit:     at(0.50 + mat.light * 0.62),
        mid:     at(0.48),
        dark:    at(0.48 - mat.dark * 0.62, 0.9),
        tipLit:  at(0.48 + mat.tip * 0.45, 0.62),
        tipMid:  at(0.60),
        tipDark: at(0.40, 0.92),
        core:    rgb(_fromHsl(h, sat * 0.35, 0.92), 0.30 + mat.core * 0.45),
        rim:     rgb(_fromHsl(h, sat * 0.50, 0.88), 0.75),
        gloss:   rgb(_fromHsl(h, sat * 0.30, 0.95), 0.90),
        band:    rgb(_fromHsl(h, sat * 0.40, 0.86), 0.16),
        socket:  rgb(lerpClr(theme.wall, theme.stal, 0.5)),
        shard:   rgb(lerpClr(theme.wall, base, 0.5), 0.85),
        crack:   rgb(lerpClr(theme.wall, [0,0,0], 0.45), 0.7),
        glow:    base,
    };
    _crystalToneKey = key;
    return _crystalTone;
}

// The construction clamp. A prism's tip must stay inside the collision flank:
//     |dx + L*sin a| <= HB * (1 - L*cos a / len),  HB = 0.85*hw
// Two linear inequalities, both solved WITH their signs - taking absolute
// values costs an inward-leaning prism up to half its length.
function _crystalClampLen(L, a, dx, hw, len) {
    const HB = hw * 0.85, sa = Math.sin(a), ca = Math.cos(a), k = HB * ca / len;
    if (Math.abs(dx) >= HB) return 0;
    let lim = len;
    const d1 = sa + k; if (d1 > 1e-6) lim = Math.min(lim, (HB - dx) / d1);
    const d2 = k - sa; if (d2 > 1e-6) lim = Math.min(lim, (HB + dx) / d2);
    return Math.max(0, Math.min(L, lim * 0.995));
}

// Build one cluster. Prism 0 is the main crystal: on the axis, no offset, full
// length, so its tip lands exactly on the triangle's apex.
function _buildCluster(arch, hw, len, seed, mat) {
    const flip = (arch.mirror && _cHash(seed * 0.007 + 3.3) < 0.5) ? -1 : 1;
    // Nest height varies per spike (CRYSTAL_NEST_MIN..1 of CRYSTAL_NEST_MAX), so
    // no two druses in a field stand equally tall.
    const lipCap = len * CRYSTAL_NEST_MAX *
        (CRYSTAL_NEST_MIN + (1 - CRYSTAL_NEST_MIN) * _cHash(seed * 0.0031 + 7.7));
    const out = [];
    for (let i = 0; i < arch.prisms.length; i++) {
        const p = arch.prisms[i], main = i === 0, lip = !!p.lip;
        const jA = (_cHash(seed * 0.017 + i * 3.1) - 0.5) * 0.14 * (1 + mat.rough * 2);
        const jL = 0.90 + _cHash(seed * 0.029 + i * 5.7) * 0.20;
        // A prism whose nominal angle is 0 stays at exactly 0 - the jitter only
        // touches the deliberately turned ones, or the druse tilts again.
        const a  = (main || p.a === 0) ? 0 : flip * (p.a + jA);
        const dx = main ? 0 : flip * hw * p.dx * Math.min(CRYSTAL_WIDE, 1.45);
        let   w  = hw * p.w * CRYSTAL_WIDE * (main ? 1 : 0.94 + _cHash(seed * 0.041 + i * 7.3) * 0.16);
        w = Math.min(w, Math.max(hw * 0.16, hw * (lip ? CRYSTAL_LIP_MAX : CRYSTAL_BASE_MAX) - Math.abs(dx)));
        const L  = main ? len
                 : lip  ? lipCap * p.L * (0.94 + (jL - 0.90) * 0.5)
                        : _crystalClampLen(len * p.L * jL, a, dx, hw, len);
        out.push({ a, L, w, wt: p.wt, dx, sh: p.sh, lip });
    }
    // Nest behind, then outside-in, so the main crystal ends up on top.
    out.sort((x, y) => (y.lip ? 1 : 0) - (x.lip ? 1 : 0) || Math.abs(y.dx) - Math.abs(x.dx));
    return out;
}

// One crystal, rooted at (dx, dy), growing toward +y in the cluster's local
// frame. Three flat longitudinal faces plus a three-faced termination, lit from
// upper left - the same material language as the ship's facets. No shadowBlur.
function _drawPrism(ctx, pr, C, mat, extraLen) {
    const a = pr.a, L = pr.L + (extraLen || 0), dx = pr.dx, dy = pr.dy || 0, sh = pr.sh;
    const w0 = pr.w, w1 = pr.w * pr.wt;
    const ux = Math.sin(a), uy = Math.cos(a), px = uy, py = -ux;
    const P  = (t, o) => [dx + ux*L*t + px*o, dy + uy*L*t + py*o];
    const halfAt = (t) => t <= sh ? w0 + (w1 - w0) * (t / sh) : w1;
    const pt = (t, f) => P(t, halfAt(t) * f);
    const tip = P(1, 0);
    const poly = (pts, fill) => {
        ctx.beginPath();
        ctx.moveTo(pts[0][0], pts[0][1]);
        for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
        ctx.closePath();
        ctx.fillStyle = fill;
        ctx.fill();
    };
    const cut = [-1, -0.24, 0.32, 1];
    const tone = [C.lit, C.mid, C.dark];
    for (let i = 0; i < 3; i++)
        poly([pt(0, cut[i]), pt(sh, cut[i]), pt(sh, cut[i+1]), pt(0, cut[i+1])], tone[i]);
    const tipTone = [C.tipLit, C.tipMid, C.tipDark];
    for (let i = 0; i < 3; i++)
        poly([pt(sh, cut[i]), tip, pt(sh, cut[i+1])], tipTone[i]);
    // Light pipe along the axis
    ctx.beginPath();
    ctx.moveTo(P(0.06, 0)[0], P(0.06, 0)[1]);
    ctx.lineTo(P(0.94, 0)[0], P(0.94, 0)[1]);
    ctx.strokeStyle = C.core;
    ctx.lineWidth = Math.max(0.8, w1 * 0.55);
    ctx.stroke();
    // Growth banding (calcite, rhodonite) - one stroke per band, only where the
    // shaft is wide enough for it to read.
    if (mat.bands > 0 && w0 > 2.4) {
        ctx.strokeStyle = C.band;
        ctx.lineWidth = 1;
        for (let k = 1; k <= 3; k++) {
            const t = k / 4 * sh;
            ctx.beginPath();
            ctx.moveTo(pt(t, -0.92)[0], pt(t, -0.92)[1]);
            ctx.lineTo(pt(t,  0.92)[0], pt(t,  0.92)[1]);
            ctx.stroke();
        }
    }
    // Rim on the lit side, plus a hard specular for the glassy minerals
    ctx.beginPath();
    ctx.moveTo(pt(0, -1)[0], pt(0, -1)[1]);
    ctx.lineTo(pt(sh, -1)[0], pt(sh, -1)[1]);
    ctx.lineTo(tip[0], tip[1]);
    ctx.strokeStyle = C.rim;
    ctx.lineWidth = 1;
    ctx.stroke();
    if (mat.gloss > 0) {
        ctx.beginPath();
        ctx.moveTo(pt(0.10, -0.45)[0], pt(0.10, -0.45)[1]);
        ctx.lineTo(pt(0.90, -0.10)[0], pt(0.90, -0.10)[1]);
        ctx.globalAlpha *= mat.gloss;
        ctx.strokeStyle = C.gloss;
        ctx.lineWidth = Math.max(1, w1 * 0.5);
        ctx.stroke();
        ctx.globalAlpha /= mat.gloss;
    }
}

// Hue of today's crystal, for the shards a breaking one throws (systems.js
// burstStalCrack). Undefined while CRYSTAL_STALS is off, so the rock-coloured
// default stands - and it stays rock for boulders, mines and cannon shots,
// which are not crystal and must not read as one.
function crystalShardHue() {
    if (!CRYSTAL_STALS) return undefined;
    const mat = CRYSTAL_MATERIALS[weekdayIndex(_tunlActiveDate())];
    return _toHsl(_crystalTones(getTheme(), mat).base)[0];
}

// Bakes one cluster into offscreen canvases: the socket (nest crystals plus the
// rock lip, which stays behind when the spike lets go), the body, and - only once
// it has struck - the body with its shafts lengthened into the rock. Rebuilt when
// the raster scale or the tone key changes, never per frame.
// Canvases of replaced crystal sprites, reused by the next bake. _xtalFit refits a spike
// about every other frame somewhere on screen (the wall moves under it), and a fresh canvas
// per bake was 53 allocations a second on a Lenovo Tab M10 (native app, 2026-12-03).
const _xtalCanvasPool = [];
function _xtalRecycle(spr) {
    for (const c of [spr.full, spr.socket, spr.body, spr.landed])
        if (c && _xtalCanvasPool.length < 24) _xtalCanvasPool.push(c);
}
function _xtalSprites(s, X, C, mat, hw, len, landed, loose) {
    const key = _crystalToneKey;
    let spr = X.spr;
    if (!spr && s._xtalSprOld) { _xtalRecycle(s._xtalSprOld); s._xtalSprOld = null; }
    if (!spr || spr.key !== key || spr.rs !== _RASTER_SCALE) {
        if (spr) _xtalRecycle(spr);
        // Tight bounds per sprite, computed from the cluster itself. The socket
        // is wide and the body is narrow, so one shared box would have made both
        // blits about twice the pixels they need.
        const pad = 8, rs = _RASTER_SCALE;
        const box = (wantLip) => {
            let x0 = -2, x1 = 2, y0 = -18, y1 = 4;
            for (const pr of X.cluster) {
                if (!!pr.lip !== wantLip) continue;
                const halfMax = Math.max(pr.w, pr.w * pr.wt);
                x0 = Math.min(x0, pr.dx - halfMax); x1 = Math.max(x1, pr.dx + halfMax);
                y0 = Math.min(y0, pr.dy);
                y1 = Math.max(y1, pr.dy + pr.L + pr.grow + (wantLip ? 0 : hw * CRYSTAL_LAND_SINK));
            }
            if (wantLip) { x0 = Math.min(x0, -X.span); x1 = Math.max(x1, X.span); }
            else         { y1 += hw * 2.4; x0 -= hw * 1.2; x1 += hw * 1.2; }   // room for the glow
            return { x0: x0 - pad, y0: y0 - pad, w: x1 - x0 + pad * 2, h: y1 - y0 + pad * 2 };
        };
        const make = (b, paint) => {
            const c = _xtalCanvasPool.pop() || document.createElement('canvas');
            const cw = Math.max(1, Math.ceil(b.w * rs)), ch = Math.max(1, Math.ceil(b.h * rs));
            const g = c.getContext('2d');
            // A reused canvas starts clean: cleared AND its drawing state back to defaults.
            if (c.width !== cw || c.height !== ch) { c.width = cw; c.height = ch; }
            else if (typeof g.reset === 'function') g.reset();
            else c.width = cw;
            g.setTransform(rs, 0, 0, rs, -b.x0 * rs, -b.y0 * rs);
            paint(g);
            return c;
        };
        const sb = box(true), bb = box(false);
        // Union of the two, for the common case: as long as nothing is falling,
        // socket and body are one picture and one blit instead of two.
        const fb = { x0: Math.min(sb.x0, bb.x0), y0: Math.min(sb.y0, bb.y0) };
        fb.w = Math.max(sb.x0 + sb.w, bb.x0 + bb.w) - fb.x0;
        fb.h = Math.max(sb.y0 + sb.h, bb.y0 + bb.h) - fb.y0;
        const paintSocket = (g) => {
            g.beginPath();
            g.moveTo(-X.span, -16);
            for (const [o, y] of X.lip) g.lineTo(o, y);
            g.lineTo(X.span, -16);
            g.closePath();
            g.fillStyle = C.socket;
            g.fill();
            for (const pr of X.cluster) if (pr.lip) _drawPrism(g, pr, C, mat, 0);
        };
        // Socket and body apart are only needed by a spike that comes loose: baked then.
        spr = X.spr = {
            key, rs, sb, bb, fb,
            socket: null,
            body:   null,
            full:   make(fb, g => { paintSocket(g); _xtalBody(g, X, C, mat, 0); }),
            landed: null,
            make, paintSocket,
        };
    }
    if (loose && !spr.socket) {
        spr.socket = spr.make(spr.sb, spr.paintSocket);
        spr.body   = spr.make(spr.bb, g => _xtalBody(g, X, C, mat, 0));
    }
    // The landed variant is only ever needed by the handful of spikes that fall.
    if (landed && !spr.landed)
        spr.landed = spr.make(spr.bb, g => _xtalBody(g, X, C, mat, hw * CRYSTAL_LAND_SINK));
    return spr;
}

// The load-bearing crystals plus the tip glow. `extra` buries the tips once the
// chunk has struck - by LENGTHENING the shafts, never by moving the body down,
// which would sink the base and leave the collision standing above the drawing.
function _xtalBody(g, X, C, mat, extra) {
    for (const pr of X.cluster) {
        if (pr.lip) continue;
        _drawPrism(g, pr, C, mat, pr.grow + extra);
    }
    if (CRYSTAL_GLOW > 0) {
        const main = X.cluster[X.cluster.length - 1];
        const gx = Math.sin(main.a) * main.L, gy = Math.cos(main.a) * main.L, R = X.span * 0.7;
        const rg = g.createRadialGradient(gx, gy, 0, gx, gy, R);
        rg.addColorStop(0, rgb(lerpClr(C.glow, [255,255,255], 0.45), 0.42 * CRYSTAL_GLOW));
        rg.addColorStop(1, 'rgba(0,0,0,0)');
        g.fillStyle = rg;
        g.fillRect(gx - R, gy - R, R * 2, R * 2);
    }
}

// Root geometry of one crystal cluster, cached on the stalactite and kept on the
// live wall. The wall under a spike changes while it is on screen (refreshWave()
// retunes the wave every frame), so a cache built once drifts off it. Two cheap
// corrections instead of a per-frame rebuild:
//   - TILT: the wall's slope across the cluster (sampled at +-XTAL_FIT_R hw) is
//     compared with the slope the cache was built on, and the blit is sheared
//     vertically by the difference (X.k). A vertical shear moves every root by
//     k*dx and keeps every crystal upright and its length unchanged; the main
//     crystal sits at dx 0, so its tip - the collision apex - does not move.
//   - BEND: what a shear cannot follow is curvature. When the wall's sag at
//     +-XTAL_FIT_R hw moves more than XTAL_FIT_PX from the cached one, the roots
//     and the sprite are rebuilt - about once per spike per screen crossing.
// Measured over S0-S10 at H 440/600: raw drift up to 19/26 px, with the fit under
// 2 px. Only lifting shows (the wall fill is drawn over anything sunk deeper).
const XTAL_FIT_R = 3.0, XTAL_FIT_PX = 0.5;
function _xtalFit(s, hw, len, dir, baseY, mat, wallAt) {
    const wL = wallAt(-hw * XTAL_FIT_R), wR = wallAt(hw * XTAL_FIT_R);
    const slope = (wR - wL) * dir / (2 * hw * XTAL_FIT_R);
    const sag   = ((wL + wR) / 2 - baseY) * dir;
    let X = s._xtal;
    if (!X || X.w !== W || X.h !== H || Math.abs(sag - X.sag) > XTAL_FIT_PX) {
        const cluster = _buildCluster(s.isTop ? CRYSTAL_ARCH_TOP : CRYSTAL_ARCH_BOT,
                                      hw, len, s.wx, mat);
        const SINK = hw * CRYSTAL_SINK;
        for (const pr of cluster) {
            const raw = (wallAt(pr.dx) - baseY) * dir;
            // Load-bearing crystals may only be pushed deeper, never lifted, or
            // the tip leaves the triangle; what the root loses, the shaft gets
            // back in length (grow below).
            pr.dy   = (pr.lip ? raw : Math.min(raw, 0)) - SINK;
            pr.grow = pr.lip ? 0 : -pr.dy;
        }
        const SPAN = hw * 3.4, lip = [];
        for (let i = 0; i <= 20; i++) {
            const o = -SPAN + 2 * SPAN * (i / 20);
            const bump = Math.max(0, 1 - Math.abs(o) / (hw * 1.6));
            lip.push([o, (wallAt(o) - baseY) * dir + len * 0.030 + len * 0.075 * bump]);
        }
        if (X && X.spr) s._xtalSprOld = X.spr;   // its canvases go back to the pool (_xtalSprites)
        X = s._xtal = { w: W, h: H, cluster, lip, span: SPAN, slope, sag, k: 0 };
    }
    X.k = slope - X.slope;
    return X;
}

// Draws one stalactite as a crystal cluster. Handles the three states the old
// cone handled in one translate: attached, falling (socket stays behind), and
// struck (buried tip, debris). fallY is stalFallY(s), i.e. exactly what
// stalHit() adds to the collision triangle - the picture and the hitbox move
// together by construction.
function drawCrystalSpike(s, sx, wobX, fallY, theme) {
    const hw = s.width / 2, dir = s.isTop ? 1 : -1, len = s.length;
    const wallAt = (off) => s.isTop ? boundsAt(s.wx + off).top : boundsAt(s.wx + off).bot;
    const baseY  = (wallAt(-hw) + wallAt(hw)) / 2;
    const mat = CRYSTAL_MATERIALS[weekdayIndex(_tunlActiveDate())];
    const C   = _crystalTones(theme, mat);

    // Everything that only depends on the spike and the cave SHAPE is built once
    // and kept on the stalactite. Rebuilding it per frame cost ~34 boundsAt()
    // calls per spike (21 for the rock lip alone) and allocated a fresh cluster
    // every frame - measured 6.8x the whole draw() of the old cone at eight
    // visible spikes. But the shape does NOT hold still: refreshWave() moves the
    // wave frequency and amplitude with scrollX, so the wall under a spike tilts
    // and bends while it crosses the screen. Frozen root offsets left the outer
    // nest crystals and the rock lip up to 26 px off the wall - short crystals
    // floating in the corridor. _xtalFit() keeps the cache honest (see there).
    const X = _xtalFit(s, hw, len, dir, baseY, mat, wallAt);
    const cluster = X.cluster;
    const b = boundsAt(s.wx);
    const fallMax = Math.max(0, (b.bot - b.top) - len);
    const landed  = fallY > 0 && fallY >= fallMax - 0.01;

    // Sprites: the cluster is baked once into two offscreen canvases and from
    // then on blitted. Drawn live it was ~90 path operations per floor druse and
    // measured 6.3x the entire draw() of the old cone at eight visible spikes -
    // small polygon fills, not the geometry, are what costs. Same cut the 3D ship
    // doc block anticipates. The sprites are keyed on the tone key, so the deep
    // palette drift and a warp rebuild them a handful of times per run, not per
    // frame; the raster scale matches the main canvas so nothing softens.
    const spr = _xtalSprites(s, X, C, mat, hw, len, landed, fallY > 0);

    if (!fallY) {
        // Attached: socket and body are one picture, so one blit.
        ctx.save();
        ctx.translate(sx + wobX, baseY);
        ctx.scale(1, dir);
        ctx.transform(1, X.k, 0, 1, 0, 0);
        ctx.drawImage(spr.full, spr.fb.x0, spr.fb.y0, spr.fb.w, spr.fb.h);
        ctx.restore();
    } else {
        // Loose: the socket stays at the wall, only the body falls.
        ctx.save();
        ctx.translate(sx, baseY);
        ctx.scale(1, dir);
        ctx.transform(1, X.k, 0, 1, 0, 0);
        ctx.drawImage(spr.socket, spr.sb.x0, spr.sb.y0, spr.sb.w, spr.sb.h);
        ctx.restore();
        ctx.save();
        ctx.translate(sx + wobX, baseY + fallY);
        ctx.scale(1, dir);
        ctx.drawImage(landed ? spr.landed : spr.body, spr.bb.x0, spr.bb.y0, spr.bb.w, spr.bb.h);
        ctx.restore();
    }

    // ── Impact: shards and cracks where it went in ──────────────────────
    if (landed) {
        const fy0 = b.bot;
        ctx.beginPath();
        for (let k = 0; k < 5; k++) {
            const o = (k - 2) / 2 * hw * 1.6 * (0.6 + _cHash(s.wx * 0.013 + k) * 0.8);
            const h = hw * (0.18 + _cHash(s.wx * 0.017 + k) * 0.30);
            ctx.moveTo(sx + o - h * 0.5, fy0);
            ctx.lineTo(sx + o, fy0 - h);
            ctx.lineTo(sx + o + h * 0.5, fy0);
        }
        ctx.fillStyle = C.shard;
        ctx.fill();
        ctx.beginPath();
        for (let k = 0; k < 3; k++) {
            const o = (k - 1) * hw * 1.1;
            ctx.moveTo(sx, fy0 + 1);
            ctx.lineTo(sx + o * 1.6, fy0 + hw * (0.5 + _cHash(s.wx * 0.019 + k) * 0.6));
        }
        ctx.strokeStyle = C.crack;
        ctx.lineWidth = 1;
        ctx.stroke();
    }
}

// ── Coins ("Gegenstand", 13.0) ─────────────────────────────────────────
// Every coin draws the thing it does - a magnet is a magnet, slow time is a
// Sanduhr - so a player learns the type without being told. No frame (tried and
// removed: it shrank the object below recognisable). See CLAUDE.md "Coin rendering".
// Flat facets lit from above, same material as the ship; no shadowBlur.
// Visual size only - the hitbox stays COIN_R * COIN_SIZE_MULT (systems.js).
const COIN_OBJECT_SCALE = 1.5;
// Gold is the main coin but has the smallest hitbox; it gets a little extra so it doesn't
// read as the least important thing on screen.
const COIN_OBJECT_BOOST = { gold: 1.2 };
const COIN_BASE_CLR = {
    gold: [255,225,50], blue: [60,200,255], red: [190,50,255], orange: [255,122,0],
    green: [50,255,120], bomb: [255,60,60], poison: [110,200,20], drain: [215,80,140],
    repair: [255,190,120],   // repair kit (systems.js drawRepairKits), the HUD hull row's colour
    laser: [255,70,110],     // ruby: the first laser was a ruby rod (constants.js LASER_* doc)
};
const _COIN_WHITE = [255,255,255], _COIN_BLACK = [0,0,0];
const _coinToneCache = new Map();
// Colour string for a coin type mixed toward white (k > 0) or black (k < 0), cached
// because every coin asks for the same handful of tones every frame.
function coinTone(type, k, a) {
    const key = type + k + (a === undefined ? '' : '/' + a);
    let s = _coinToneCache.get(key);
    if (s === undefined) {
        const c = COIN_BASE_CLR[type];
        s = rgb(k >= 0 ? lerpClr(c, _COIN_WHITE, k) : lerpClr(c, _COIN_BLACK, -k), a);
        _coinToneCache.set(key, s);
    }
    return s;
}
function _coinPoly(pts) {
    ctx.beginPath();
    for (let i = 0; i < pts.length; i++) i ? ctx.lineTo(pts[i][0], pts[i][1]) : ctx.moveTo(pts[i][0], pts[i][1]);
    ctx.closePath();
}

// Objects. Each draws around (0,0) at half-extent ~s, ctx already translated.
function _coinGold(s, t, wx) {
    // Gem plus two chevrons pushing outward: the corridor widens. Deliberately calm
    // (no flip, slow shallow breathe) - gold is the common coin and sits on screen
    // most of the run, so it moves no more than the blue sanduhr does.
    const dh = s * 0.8, dw = s * 0.55;
    const f = (a, b, k) => { _coinPoly([[0,0], a, b]); ctx.fillStyle = coinTone('gold', k); ctx.fill(); };
    f([0,-dh], [dw,0], 0.55); f([0,-dh], [-dw,0], 0.15); f([dw,0], [0,dh], -0.28); f([-dw,0], [0,dh], -0.5);
    _coinPoly([[0,-dh], [dw,0], [0,dh], [-dw,0]]);
    ctx.strokeStyle = coinTone('gold', 0.45); ctx.lineWidth = 1; ctx.stroke();
    const off = s * (1.12 + 0.06 * Math.sin(t * 1.6 + wx * 0.01));
    ctx.strokeStyle = coinTone('gold', 0.3); ctx.lineWidth = Math.max(1.2, s * 0.13);
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    for (const d of [-1, 1]) {
        ctx.beginPath(); ctx.moveTo(-s*0.36, d*(off - s*0.24)); ctx.lineTo(0, d*off); ctx.lineTo(s*0.36, d*(off - s*0.24)); ctx.stroke();
    }
    ctx.lineCap = 'butt'; ctx.lineJoin = 'miter';
}
function _coinSlow(s, t, wx) {
    // Sanduhr that runs through in 4s - the length of one blue coin's slow-time.
    const w = s*0.6, h = s*0.92, n = s*0.07, p = ((t * 0.25 + wx * 0.001) % 1 + 1) % 1, a = 1 - p;
    const glass = [[-w,-h], [w,-h], [n,0], [w,h], [-w,h], [-n,0]];
    _coinPoly(glass); ctx.fillStyle = coinTone('blue', -0.75, 0.9); ctx.fill();
    _coinPoly([[-w*a,-h*a], [w*a,-h*a], [0,0]]); ctx.fillStyle = coinTone('blue', 0.35); ctx.fill();
    const q = Math.min(p * 1.1, 1) * 0.55;
    _coinPoly([[-w,h], [w,h], [w*(1-q),h*(1-q)], [-w*(1-q),h*(1-q)]]); ctx.fillStyle = coinTone('blue', 0); ctx.fill();
    if (p < 0.95) {
        ctx.beginPath(); ctx.moveTo(0,0); ctx.lineTo(0, h*(1-q));
        ctx.strokeStyle = coinTone('blue', 0.5); ctx.lineWidth = Math.max(0.8, s*0.07); ctx.stroke();
    }
    _coinPoly(glass); ctx.strokeStyle = coinTone('blue', 0.5); ctx.lineWidth = 1; ctx.stroke();
    ctx.fillStyle = coinTone('blue', 0.6);  ctx.fillRect(-w - s*0.14, -h - s*0.16, 2*w + s*0.28, s*0.16);
    ctx.fillStyle = coinTone('blue', -0.1); ctx.fillRect(-w - s*0.14, h, 2*w + s*0.28, s*0.16);
}
function _coinShield(s) {
    const P = [[0,-s*0.95], [s*0.82,-s*0.62], [s*0.72,s*0.22], [0,s*1.02], [-s*0.72,s*0.22], [-s*0.82,-s*0.62]];
    _coinPoly([P[0], P[5], P[4], P[3]]); ctx.fillStyle = coinTone('red', 0.22); ctx.fill();
    _coinPoly([P[0], P[1], P[2], P[3]]); ctx.fillStyle = coinTone('red', -0.3); ctx.fill();
    _coinPoly(P); ctx.strokeStyle = coinTone('red', 0.5); ctx.lineWidth = 1; ctx.stroke();
    ctx.save(); ctx.scale(0.6, 0.6); _coinPoly(P); ctx.restore();
    ctx.strokeStyle = 'rgba(255,255,255,0.45)'; ctx.lineWidth = Math.max(0.8, s*0.08); ctx.stroke();
}
function _coinAmmo(s, t) {
    // Fadenkreuz: the one "aim and fire" mark every player already knows. Three
    // cartridges were tried first and read as "three sticks" at ~17pt.
    const pulse = 0.5 + 0.5 * Math.sin(t * 4);
    ctx.beginPath(); ctx.arc(0, 0, s * 0.68, 0, Math.PI * 2);
    ctx.fillStyle = coinTone('orange', -0.8, 0.55); ctx.fill();
    ctx.strokeStyle = coinTone('orange', 0.15); ctx.lineWidth = s * 0.17; ctx.stroke();
    ctx.beginPath();
    for (let k = 0; k < 4; k++) {
        const a = k * Math.PI / 2, c = Math.cos(a), si = Math.sin(a);
        ctx.moveTo(c * s * 0.32, si * s * 0.32); ctx.lineTo(c * s * 1.02, si * s * 1.02);
    }
    ctx.strokeStyle = coinTone('orange', 0.4); ctx.lineWidth = s * 0.15; ctx.lineCap = 'round'; ctx.stroke(); ctx.lineCap = 'butt';
    ctx.beginPath(); ctx.arc(0, 0, s * (0.12 + 0.05 * pulse), 0, Math.PI * 2);
    ctx.fillStyle = coinTone('orange', 0.75); ctx.fill();
}
function _coinMagnet(s, t, wx) {
    // Horseshoe with its poles toward the ship (which always sits to the left), sparks
    // drifting into the gap.
    const R0 = s*0.5, th = s*0.4, cx = s*0.2, L = -s*0.5;
    const path = () => { ctx.beginPath(); ctx.moveTo(L,-R0); ctx.lineTo(cx,-R0); ctx.arc(cx, 0, R0, -Math.PI/2, Math.PI/2); ctx.lineTo(L,R0); };
    ctx.lineWidth = th;
    path(); ctx.strokeStyle = coinTone('green', 0); ctx.stroke();
    ctx.save(); ctx.beginPath(); ctx.rect(-s*2, -s*2, s*4, s*1.85); ctx.clip();
    path(); ctx.strokeStyle = coinTone('green', 0.35); ctx.stroke(); ctx.restore();
    ctx.save(); ctx.beginPath(); ctx.rect(-s*2, s*0.2, s*4, s*2); ctx.clip();
    path(); ctx.strokeStyle = coinTone('green', -0.3); ctx.stroke(); ctx.restore();
    ctx.fillStyle = '#eef2f7'; ctx.fillRect(L - s*0.28, -R0 - th/2, s*0.3, th);
    ctx.fillStyle = '#a9b2bf'; ctx.fillRect(L - s*0.28,  R0 - th/2, s*0.3, th);
    for (let k = 0; k < 3; k++) {
        const p = (t * 0.9 + k / 3 + wx * 0.001) % 1;
        ctx.beginPath(); ctx.arc(-s*1.55 + p*s*0.95, (k - 1)*R0*0.9*(1 - p*0.2), Math.max(0.7, s*0.08), 0, Math.PI*2);
        ctx.fillStyle = coinTone('green', 0.5, Math.round(Math.sin(Math.PI * p) * 10) / 10); ctx.fill();
    }
}
function _coinBomb(s, t, wx) {
    const cy = s*0.15, R = s*0.7, fx = s*0.66, fy = -s*1.08;
    ctx.save(); ctx.translate(s*0.4, -s*0.4); ctx.rotate(0.8);
    ctx.fillStyle = coinTone('bomb', -0.2); ctx.fillRect(-s*0.17, -s*0.13, s*0.34, s*0.26); ctx.restore();
    ctx.beginPath(); ctx.arc(0, cy, R, 0, Math.PI*2); ctx.fillStyle = coinTone('bomb', -0.6); ctx.fill();
    ctx.save(); ctx.clip();
    ctx.beginPath(); ctx.arc(-s*0.22, cy - s*0.2, R*0.78, 0, Math.PI*2); ctx.fillStyle = coinTone('bomb', -0.3); ctx.fill();
    ctx.restore();
    ctx.beginPath(); ctx.arc(-s*0.28, cy - s*0.3, s*0.13, 0, Math.PI*2); ctx.fillStyle = 'rgba(255,255,255,0.75)'; ctx.fill();
    ctx.beginPath(); ctx.arc(0, cy, R, 0, Math.PI*2); ctx.strokeStyle = coinTone('bomb', 0.1); ctx.lineWidth = 1; ctx.stroke();
    // Straight fuse out of the cap - a curved one read as a cherry stem.
    ctx.beginPath(); ctx.moveTo(s*0.46, -s*0.56); ctx.lineTo(fx, fy);
    ctx.strokeStyle = '#d9ccb0'; ctx.lineWidth = Math.max(1, s*0.09); ctx.stroke();
    // Burning fuse spark
    const fl = 0.6 + 0.4 * Math.sin(t * 23 + wx) * Math.sin(t * 7);
    ctx.strokeStyle = 'rgba(255,230,120,0.9)'; ctx.lineWidth = Math.max(0.8, s*0.07); ctx.lineCap = 'round';
    ctx.beginPath();
    for (let k = 0; k < 6; k++) {
        const a = k * Math.PI / 3 + t * 4, l = s * (0.14 + 0.14 * fl);
        ctx.moveTo(fx + Math.cos(a)*s*0.05, fy + Math.sin(a)*s*0.05); ctx.lineTo(fx + Math.cos(a)*l, fy + Math.sin(a)*l);
    }
    ctx.stroke(); ctx.lineCap = 'butt';
    ctx.beginPath(); ctx.arc(fx, fy, s*0.07, 0, Math.PI*2); ctx.fillStyle = '#fff'; ctx.fill();
}
function _coinPoison(s, t, wx) {
    // Giftflasche: bubbling liquid, dark X, cork.
    const cy = s*0.25, R = s*0.62;
    const glass = () => {
        ctx.beginPath(); ctx.moveTo(-s*0.17, -s*0.88); ctx.lineTo(s*0.17, -s*0.88);
        ctx.lineTo(s*0.17, cy - R*Math.cos(0.28)); ctx.arc(0, cy, R, -Math.PI/2 + 0.28, Math.PI*1.5 - 0.28); ctx.closePath();
    };
    glass(); ctx.fillStyle = 'rgba(190,255,170,0.10)'; ctx.fill();
    ctx.save(); ctx.clip();
    const lvl = cy - R*0.25 + Math.sin(t * 3 + wx) * s * 0.04;
    ctx.fillStyle = coinTone('poison', 0);   ctx.fillRect(-s, lvl, s*2, s*2);
    ctx.fillStyle = coinTone('poison', 0.4); ctx.fillRect(-s, lvl, s*2, Math.max(1, s*0.08));
    for (let k = 0; k < 3; k++) {
        const p = (t * 0.8 + k / 3 + wx * 0.002) % 1;
        ctx.beginPath(); ctx.arc((k - 1)*s*0.25, cy + R*0.8 - p*R*1.1, Math.max(0.6, s*0.07), 0, Math.PI*2);
        ctx.fillStyle = `rgba(230,255,200,${(0.8 * (1 - p)).toFixed(2)})`; ctx.fill();
    }
    ctx.restore();
    ctx.beginPath();
    ctx.moveTo(-s*0.26, cy - s*0.05); ctx.lineTo(s*0.26, cy + s*0.47);
    ctx.moveTo(s*0.26, cy - s*0.05);  ctx.lineTo(-s*0.26, cy + s*0.47);
    ctx.strokeStyle = 'rgba(12,30,0,0.9)'; ctx.lineWidth = Math.max(1.1, s*0.13); ctx.lineCap = 'round'; ctx.stroke(); ctx.lineCap = 'butt';
    glass(); ctx.strokeStyle = coinTone('poison', 0.55); ctx.lineWidth = 1; ctx.stroke();
    ctx.fillStyle = '#8a6a3a'; ctx.fillRect(-s*0.21, -s*1.08, s*0.42, s*0.22);
}
function _coinDrain(s, t, wx) {
    // Strudel turning inward around a dark hole: the score gets sucked away.
    const rot = -t * 2.2 - wx * 0.006;
    ctx.beginPath(); ctx.arc(0, 0, s*0.98, 0, Math.PI*2); ctx.fillStyle = coinTone('drain', -0.8, 0.85); ctx.fill();
    ctx.lineCap = 'round';
    for (let k = 0; k < 3; k++) {
        let px = 0, py = 0;
        for (let i = 0; i <= 12; i++) {
            const u = i / 12, a = rot + k * 2 * Math.PI / 3 + u * 3.2, r = s * (0.95 - 0.72 * u);
            const x = Math.cos(a) * r, y = Math.sin(a) * r;
            if (i) {
                ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(x, y);
                ctx.strokeStyle = coinTone('drain', 0.25, Math.round((1 - u * 0.55) * 10) / 10);
                ctx.lineWidth = Math.max(0.7, s * (0.2 - 0.14 * u)); ctx.stroke();
            }
            px = x; py = y;
        }
    }
    ctx.lineCap = 'butt';
    ctx.beginPath(); ctx.arc(0, 0, s*0.22, 0, Math.PI*2); ctx.fillStyle = 'rgba(6,2,5,0.95)'; ctx.fill();
    ctx.beginPath(); ctx.arc(0, 0, s*0.98, 0, Math.PI*2); ctx.strokeStyle = coinTone('drain', 0.2, 0.8); ctx.lineWidth = 1; ctx.stroke();
}
function _coinRepair(s, t, wx) {
    // A wrench, in the HUD hull row's colour: a tool for the hull, and the row it refills.
    // No plate behind it (the coin rule: no frame) and no plus sign - the ammo crosshair
    // already reads as one. The glint sweeps along the handle.
    ctx.save(); ctx.rotate(-Math.PI / 4);
    const L = s*0.78, hw = s*0.17, jaw = s*0.46, jx = L - jaw*0.35;
    const shape = () => {
        ctx.beginPath();
        ctx.rect(-L, -hw, jx + L, 2*hw);
        ctx.moveTo(-L + hw*1.6, 0); ctx.arc(-L, 0, hw*1.6, 0, Math.PI*2);
        // Open jaw: the circle minus a slot toward the tip, as one outline (a painted
        // slot would show as a dark bar over whatever is behind the coin).
        const th = Math.asin(0.34), hs = jaw * 0.34;
        ctx.moveTo(jx, hs); ctx.lineTo(jx + jaw * Math.cos(th), hs);
        ctx.arc(jx, 0, jaw, th, Math.PI*2 - th); ctx.lineTo(jx, -hs); ctx.closePath();
    };
    shape(); ctx.fillStyle = coinTone('repair', 0.1); ctx.fill();
    // Lit upper half, same "facets lit from above" material as the other coins.
    ctx.save(); shape(); ctx.clip();
    ctx.fillStyle = coinTone('repair', 0.5); ctx.fillRect(-L*1.4, -jaw*1.2, L*2.8, jaw*1.2);
    const g = ((t * 0.6 + wx * 0.001) % 1.6) - 0.3;
    ctx.fillStyle = 'rgba(255,255,255,0.45)'; ctx.fillRect(-L + g * 2*L, -jaw, s*0.16, jaw*2);
    ctx.restore();
    // The hole in the ring end.
    ctx.fillStyle = coinTone('repair', -0.85);
    ctx.beginPath(); ctx.arc(-L, 0, hw*0.7, 0, Math.PI*2); ctx.fill();
    ctx.restore();
}
function _coinLaser(s, t, wx) {
    // A cut ruby firing a beam: the first laser was a ruby, and the cave is full of crystals.
    // A faceted hexagonal gem, a short bold beam leaving it to the right (the way it fires)
    // and a star glint where the beam leaves. A rod-with-collar version read as a syringe.
    // Facets lit from above like every coin; no shadowBlur.
    const cx = -s*0.3, R = s*0.62;
    const fl = 0.8 + 0.2 * Math.sin(t * 29 + wx);
    const bx = cx + R*0.8;
    _coinPoly([[bx, -s*0.24], [s*1.15, -s*0.13*fl], [s*1.15, s*0.13*fl], [bx, s*0.24]]);
    ctx.fillStyle = coinTone('laser', 0.25, 0.8); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.95)'; ctx.fillRect(bx, -s*0.06, s*1.15 - bx, s*0.12);
    const P = [];
    for (let k = 0; k < 6; k++) { const a = -Math.PI/2 + k * Math.PI/3; P.push([cx + Math.cos(a)*R, Math.sin(a)*R]); }
    const tones = [0.55, 0.3, -0.35, -0.55, -0.1, 0.35];
    for (let k = 0; k < 6; k++) {
        _coinPoly([[cx, 0], P[k], P[(k + 1) % 6]]);
        ctx.fillStyle = coinTone('laser', tones[k]); ctx.fill();
    }
    ctx.save(); ctx.translate(cx, 0); ctx.scale(0.45, 0.45); ctx.translate(-cx, 0);
    _coinPoly(P); ctx.fillStyle = coinTone('laser', 0.4); ctx.fill();
    ctx.restore();
    _coinPoly(P); ctx.strokeStyle = coinTone('laser', 0.6); ctx.lineWidth = 1; ctx.stroke();
    // Star glint on the exit face.
    const g = s * 0.38 * fl, w = s * 0.07;
    _coinPoly([[bx - g, 0], [bx - w, -w], [bx, -g], [bx + w, -w], [bx + g, 0], [bx + w, w], [bx, g], [bx - w, w]]);
    ctx.fillStyle = '#fff'; ctx.fill();
}
// Frenzy's star (constants.js FRENZY_* doc) wears the ship's own light colour, the one hue
// that is not already a signal (cyan = corridor, red = danger, orange = ON FIRE, gold =
// shards). coinTone() caches by key, so each ship gets its own key.
function _fzToneKey() {
    const k = 'fz' + activeSkin;
    if (!COIN_BASE_CLR[k]) COIN_BASE_CLR[k] = (SKINS[activeSkin] || SKINS[0]).shadow;
    return k;
}
// 1 through a star, blinking faster and faster over its last FRENZY_WARN_SEC.
function _frenzyFlicker() {
    if (frenzyTime >= FRENZY_WARN_SEC) return 1;
    const hz = lerp(6, 14, 1 - frenzyTime / FRENZY_WARN_SEC);
    return Math.sin(gtime * hz * Math.PI * 2) > -0.2 ? 1 : 0.35;
}
// The star's contour light (constants.js FRENZY_CONTOUR_W): round-joined strokes of the
// visible hull faces at the live roll, sweep and pitch, widest and faintest first. One
// stroke() paints its whole path once, so faces meeting at an edge never add up; only the
// rings add up with each other. Drawn before the hull, so only the part outside shows.
// Called inside the ship's pitch rotation; the flat hull (no _SHIP3D) goes without.
const _FZ_CONTOUR_RINGS = [[1, 0.10], [0.68, 0.13], [0.41, 0.18], [0.18, 0.26]];
// Outline only (2026-12-03): an edge that visible faces cover from both sides lies inside the
// hull, and the opaque hull drawn next hides everything its stroke paints there - outside the
// hull the nearest drawn line is always an outline edge. So with an opaque hull (`outline`)
// only the other edges are stroked, as round-capped segments: the same union of round strokes,
// about a quarter of the edges, the star ~27 -> ~19 ms a frame on an iPad 6 (native app).
// Edge ids per face are static (unswung points; faces of different swing parts never share an
// id, the swing moves them apart); `dir` orients each edge one way for the side test.
const _fzEdgeIds = new Map();
let _fzEdgeFlags = new Uint8Array(64);
function _fzFaceEdges(f) {
    if (f.fzE) return f.fzE;
    const key = q => f.swing + ':' + q[0] + ',' + q[1] + ',' + q[2], n = f.p.length, id = [], dir = [];
    for (let i = 0; i < n; i++) {
        const ka = key(f.p[i]), kb = key(f.p[(i + 1) % n]), k = ka < kb ? ka + '|' + kb : kb + '|' + ka;
        if (!_fzEdgeIds.has(k)) _fzEdgeIds.set(k, _fzEdgeIds.size);
        id.push(_fzEdgeIds.get(k)); dir.push(ka < kb ? 1 : -1);
    }
    if (_fzEdgeFlags.length < _fzEdgeIds.size) _fzEdgeFlags = new Uint8Array(_fzEdgeIds.size * 2);
    return (f.fzE = { id, dir });
}
function _fzTraceOutline(vis) {
    const fl = _fzEdgeFlags;
    for (const v of vis) _fzFaceEdges(v.f);
    fl.fill(0);
    for (const v of vis) {   // 1: a face lies left of the edge, 2: right (screen space, edge's own direction)
        const P = v.P, n = P.length, E = v.f.fzE;
        let cx = 0, cy = 0; for (const q of P) { cx += q[0]; cy += q[1]; } cx /= n; cy /= n;
        for (let i = 0; i < n; i++) {
            const A = P[i], B = P[(i + 1) % n];
            const c = E.dir[i] * ((B[0] - A[0]) * (cy - A[1]) - (B[1] - A[1]) * (cx - A[0]));
            if (c > 0) fl[E.id[i]] |= 1; else if (c < 0) fl[E.id[i]] |= 2;
        }
    }
    for (const v of vis) {
        const P = v.P, n = P.length, E = v.f.fzE;
        for (let i = 0; i < n; i++) {
            const e = E.id[i];
            if ((fl[e] & 3) === 3 || (fl[e] & 4)) continue;
            fl[e] |= 4;
            const A = P[i], B = P[(i + 1) % n];
            ctx.moveTo(A[0], A[1]); ctx.lineTo(B[0], B[1]);
        }
    }
}
function _frenzyContour(x, y, r, lc, a, outline) {
    if (!_SHIP3D) return;
    const vis = _ship3dProject(x, y, r);
    const breath = 0.85 + 0.15 * Math.sin(gtime * FRENZY_TREM_HZ / 4 * Math.PI * 2);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.beginPath();
    if (outline) _fzTraceOutline(vis);
    else for (const v of vis) { const P = v.P; ctx.moveTo(P[0][0], P[0][1]); for (let i = 1; i < P.length; i++) ctx.lineTo(P[i][0], P[i][1]); ctx.closePath(); }
    for (const [w, al] of _FZ_CONTOUR_RINGS) {
        ctx.lineWidth = 2 * FRENZY_CONTOUR_W * PR * w;
        ctx.strokeStyle = `rgba(${lc[0]},${lc[1]},${lc[2]},${al * a * breath})`;
        ctx.stroke();
    }
    ctx.restore();
}
// Glints (constants.js FRENZY_GLINT_*): a four-point star pops at nose, top wingtip, tail
// and bottom wingtip in turn, one per 8th of the track, over the hull. Wingtips follow the
// sweep (_ship3dTip). Called inside the ship's pitch rotation.
function _frenzyGlints(x, y, r, L, hot, a) {
    const step = 2 / FRENZY_TREM_HZ, n = Math.floor(gtime / step);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = a;
    for (let j = 0; j < 3; j++) {
        const idx = n - j, age = gtime - idx * step;
        if (age < 0 || age > FRENZY_GLINT_SEC) continue;
        const u = age / FRENZY_GLINT_SEC, s = Math.sin(Math.PI * u) * PR * FRENZY_GLINT_R;
        const k = ((idx % 4) + 4) % 4;
        let gx, gy;
        if (k === 0) { gx = x + r * 1.36; gy = y; }
        else if (k === 2) { gx = x - r; gy = y - r * 0.3; }
        else if (_SHIP3D) [gx, gy] = _ship3dTip(k === 1 ? 1 : -1, x, y, r);
        else { gx = x - r * 0.3; gy = y + (k === 1 ? -0.82 : 0.82) * r; }
        const h = ctx.createRadialGradient(gx, gy, 0, gx, gy, s * 0.9);
        h.addColorStop(0, `rgba(${hot[0]},${hot[1]},${hot[2]},0.35)`); h.addColorStop(1, `rgba(${L[0]},${L[1]},${L[2]},0)`);
        ctx.fillStyle = h; ctx.beginPath(); ctx.arc(gx, gy, s * 0.9, 0, Math.PI * 2); ctx.fill();
        const w = s * 0.16, c = Math.cos(u * 0.5), sn = Math.sin(u * 0.5);
        const pt = (px, py2) => [gx + px * c - py2 * sn, gy + px * sn + py2 * c];
        ctx.beginPath();
        [[0, -s], [w, -w], [s, 0], [w, w], [0, s], [-w, w], [-s, 0], [-w, -w]].forEach(([px, py2], i) => {
            const [qx, qy] = pt(px, py2); if (i) ctx.lineTo(qx, qy); else ctx.moveTo(qx, qy);
        });
        ctx.closePath();
        const g = ctx.createRadialGradient(gx, gy, 0, gx, gy, s);
        g.addColorStop(0, 'rgba(255,255,255,1)');
        g.addColorStop(0.35, `rgba(${hot[0]},${hot[1]},${hot[2]},0.95)`);
        g.addColorStop(1, `rgba(${L[0]},${L[1]},${L[2]},0.1)`);
        ctx.fillStyle = g; ctx.fill();
    }
    ctx.restore();
}
function _coinFrenzy(s, t, wx) {
    // A five-point star, faceted and lit from above like every coin, white-hot at the core.
    const k = _fzToneKey(), R = s * 0.95, r = R * 0.42;
    const P = [];
    for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + i * Math.PI / 5, q = i % 2 ? r : R; P.push([Math.cos(a) * q, Math.sin(a) * q]); }
    for (let i = 0; i < 10; i++) {
        _coinPoly([[0, 0], P[i], P[(i + 1) % 10]]);
        const up = (P[i][1] + P[(i + 1) % 10][1]) / 2 < 0;
        ctx.fillStyle = coinTone(k, up ? (i % 2 ? 0.55 : 0.3) : (i % 2 ? -0.1 : -0.35)); ctx.fill();
    }
    ctx.beginPath(); ctx.arc(0, 0, r * 0.55, 0, Math.PI * 2);
    ctx.fillStyle = `rgba(255,255,255,${0.75 + 0.2 * Math.sin(t * 9.33 * Math.PI * 2)})`; ctx.fill();
}
const COIN_OBJECTS = {
    gold: _coinGold, frenzy: _coinFrenzy, blue: _coinSlow, red: _coinShield, orange: _coinAmmo,
    green: _coinMagnet, bomb: _coinBomb, poison: _coinPoison, drain: _coinDrain,
    repair: _coinRepair, laser: _coinLaser,
};

// One coin at screen position (x, y). Visual only: the hitbox is systems.js's
// COIN_R * COIN_SIZE_MULT circle and is untouched by anything drawn here.
function drawCoin(x, y, type, wx, scale = 1) {
    // Object drawn at COIN_OBJECT_SCALE of the hitbox radius, no frame: at ~17pt a frame
    // around the object left the object itself too small to tell what it was.
    const sizeMult = type === 'repair' ? REPAIR_KIT_SIZE : COIN_SIZE_MULT[type] || (type === 'drain' ? 1.1 : 1.05);
    const s = COIN_R * sizeMult * COIN_OBJECT_SCALE * (COIN_OBJECT_BOOST[type] || 1) * scale;

    const g = ctx.createRadialGradient(x, y, s * 0.2, x, y, s * 2.2);
    g.addColorStop(0,   coinTone(type, 0, 0.2));
    g.addColorStop(0.4, coinTone(type, 0, 0.07));
    g.addColorStop(1,   coinTone(type, 0, 0));
    ctx.beginPath(); ctx.arc(x, y, s * 2.2, 0, Math.PI * 2); ctx.fillStyle = g; ctx.fill();

    ctx.save();
    ctx.translate(x, y);
    COIN_OBJECTS[type](s, vtime, wx);   // slowed clock during a blue-coin slow (constants.js SLOW_FX doc)
    ctx.restore();
}

// ── Draw helpers ──────────────────────────────────────────────────────

// ── Ship (K5 "Facette + Licht", 12.0; F-14 hull 2026-09-22) ─────────────
// The F-14's planform, generated from the 3D model with the wings folded (tools/gen-ship-topdown.js),
// cut into flat facets lit from above, plus a few
// emissive details in the skin's own glow colour. See docs/agents/ship-render.md.
//
// Envelope (do not grow it): span +-0.98r, nose +1.40r. The span sits just inside
// the PR hitbox circle (it used to stop at 0.92r, so you died ~8% before the wing
// visibly touched), and the nose was cut from 1.72r because everything ahead of
// update.js's forward collision probe (+0.7*PR) visibly slid through rock.
//
// BEGIN generated top-down hull: tools/gen-ship-topdown.js (do not hand-edit)
// The 3D model (_ship3dFaces) seen from above with the outer panels at SHIP_TOPDOWN_SWEEP
// of SHIP3D_SWEEP_MAX. Facets are disjoint (the seam pass strokes every outline); top/bot
// are tone() amounts. Keep the facet ORDER: paint.js's WINGTIPS pattern fills 1, 5 and 6.
const SHIP_OUTLINE = (() => {
    const top = [[1.4,0],[1.361,-0.018],[1.052,-0.09],[0.857,-0.144],[0.698,-0.159],[0.62,-0.204],
                 [0.5,-0.252],[0.407,-0.27],[0.008,-0.48],[-0.082,-0.525],[-0.136,-0.543],
                 [-0.556,-0.807],[-0.565,-0.807],[-0.718,-0.705],[-0.718,-0.699],
                 [-0.37,-0.336],[-0.367,-0.324],[-0.373,-0.312],[-0.64,-0.306],
                 [-0.919,-0.624],[-1.051,-0.624],[-1.003,-0.27],[-1,-0.261],[-0.985,-0.258],
                 [-0.979,-0.246],[-0.979,-0.147],[-0.856,-0.138],[-0.844,-0.132],
                 [-0.841,-0.12],[-0.844,-0.111],[-0.856,-0.105],[-0.991,-0.102],
                 [-1.045,-0.075],[-1.069,-0.06],[-1.069,0]];
    return top.concat(top.slice(1, -1).reverse().map(p => [p[0], -p[1]]));
})();
const SHIP_FACETS = [
    { p: [[1.4,0],[1.394,-0.009],[1.247,-0.048],[1.019,-0.099],[1.019,-0.003]], top: 0.46, bot: -0.04 }, // nose cone
    { p: [[-1,-0.261],[-0.979,-0.261],[-0.979,-0.285],[-0.97,-0.288],[-0.82,-0.3],[-0.64,-0.303],[-0.919,-0.624],[-1.051,-0.624]], top: -0.08, bot: -0.54 }, // taileron
    { p: [[1.019,0],[1.016,-0.102],[0.857,-0.144],[0.698,-0.159],[0.62,-0.204],[0.5,-0.252],[0.431,-0.267],[0.419,-0.264],[0.44,-0.252],[0.605,-0.168],[0.365,-0.183],[-0.043,-0.18],[-0.358,-0.168],[-0.346,-0.312],[-0.367,-0.333],[-0.37,-0.315],[-0.382,-0.309],[-0.82,-0.3],[-0.979,-0.285],[-0.979,-0.261],[-0.991,-0.261],[-0.979,-0.246],[-0.979,-0.147],[-0.856,-0.138],[-0.844,-0.132],[-0.844,-0.111],[-0.856,-0.105],[-0.991,-0.102],[-1.069,-0.06],[-1.069,-0.003]], top: 0.3, bot: -0.2 }, // fuselage, nacelle deck, beaver tail
    { p: [[-0.358,-0.168],[0.218,-0.183],[0.365,-0.183],[0.575,-0.168],[0.605,-0.171],[-0.082,-0.525],[-0.112,-0.537],[-0.163,-0.543],[-0.208,-0.537],[-0.256,-0.516],[-0.28,-0.498],[-0.316,-0.456],[-0.337,-0.408]], top: 0.16, bot: -0.32 }, // glove
    { p: [[0.575,-0.168],[0.605,-0.171],[-0.082,-0.525],[-0.112,-0.537],[-0.175,-0.54],[0.533,-0.171]], top: 0.26, bot: -0.22 }, // glove leading edge
    { p: [[-0.349,-0.312],[-0.337,-0.408],[-0.316,-0.456],[-0.298,-0.48],[-0.256,-0.516],[-0.208,-0.537],[-0.163,-0.543],[-0.127,-0.54],[-0.541,-0.798],[-0.565,-0.807],[-0.718,-0.705],[-0.718,-0.699]], top: 0.16, bot: -0.32 }, // outer wing (outside the glove)
    { p: [[-0.133,-0.537],[-0.127,-0.54],[-0.139,-0.549],[-0.556,-0.807],[-0.565,-0.807],[-0.586,-0.792],[-0.586,-0.786],[-0.193,-0.543]], top: 0.26, bot: -0.22 }, // wing leading edge
];
const SHIP_TOPDOWN = {"le":[[1.4,0],[1.361,-0.018],[1.052,-0.09],[0.857,-0.144],[0.698,-0.159],[0.62,-0.204],[0.5,-0.252],[0.407,-0.27],[0.008,-0.48],[-0.082,-0.525],[-0.136,-0.543],[-0.556,-0.807]],"intake":[[0.647,-0.171],[0.656,-0.174],[0.62,-0.195],[0.5,-0.243],[0.476,-0.246],[0.605,-0.177]],"seamY":0.177,"fin":[0.227,0.259],"tip":[-0.64,0.755]};
// END generated top-down hull

const _SHIP_DARK = [6, 8, 16], _SHIP_WHITE = [255, 255, 255];
const _shipToneCache = new Map();
// Facet colours per (colour, glow) pair, computed once - drawShip runs every frame
// for the player, ghost, hero and every shop cell.
function _shipTones(color, sr, sg, sb, kit) {
    const key = color + sr + ',' + sg + ',' + sb + '/' + paintToneKey(kit);
    let t = _shipToneCache.get(key);
    if (t) return t;
    const light = lerpClr(_SHIP_WHITE, [sr, sg, sb], 0.15);
    // Hangar paint (paint.js): the kit's hull colour, re-shaded by its material. The glow
    // (sr, sg, sb) is untouched, so the ship's light stays its identity.
    const [base, kUp, kDn] = _paintShade(paintHullRgb(color, kit), kit);
    const tone  = k0 => {
        const k = Math.max(-0.92, Math.min(0.92, k0 >= 0 ? k0 * kUp : k0 * kDn));
        return rgb(k >= 0 ? lerpClr(base, light, k) : lerpClr(base, _SHIP_DARK, -k));
    };
    t = {
        base:   rgb(base),
        top:    SHIP_FACETS.map(f => tone(f.top)),
        bot:    SHIP_FACETS.map(f => tone(f.bot)),
        podUp:  tone(0.24),
        podDn:  tone(-0.42),
        podSh:  rgb(lerpClr(base, _SHIP_DARK, 0.75), 0.45),
    };
    _shipToneCache.set(key, t);
    return t;
}

// Hue neighbours of a ship's glow, used by the paint layer (paint.js) for sheens that throw
// colour. Cached per glow.
const _auroraCache = new Map();
function _auroraPair(sr, sg, sb) {
    const key = sr + ',' + sg + ',' + sb;
    let p = _auroraCache.get(key);
    if (p) return p;
    const mx = Math.max(sr, sg, sb), mn = Math.min(sr, sg, sb);
    if (mx - mn < mx * 0.3) {
        // Near-white ships (PEARL, NOVA) have no hue to swing: pearlescent instead.
        p = ['rgb(150,215,255)', 'rgb(255,175,235)'];
    } else {
        const shift = deg => {
            const a = deg * Math.PI / 180, c = Math.cos(a), s1 = Math.sin(a), k = 1 / 3, q = Math.sqrt(k);
            // Rotate around the grey axis (hue rotation that keeps lightness roughly put).
            const m = [c + (1-c)*k, (1-c)*k - q*s1, (1-c)*k + q*s1];
            const cl = v => Math.max(0, Math.min(255, Math.round(v)));
            return `rgb(${cl(sr*m[0] + sg*m[1] + sb*m[2])},${cl(sr*m[2] + sg*m[0] + sb*m[1])},${cl(sr*m[1] + sg*m[2] + sb*m[0])})`;
        };
        p = [shift(24), shift(-24)];
    }
    _auroraCache.set(key, p);
    return p;
}

// AURORA is the dearest finish, so it gets a wider swing than the +-24 degrees the other
// finishes borrow: three hues at +-45 around the ship's own. The base paint underneath is
// untouched, so the ship still reads as itself.
const _auroraTrioCache = new Map();
function _auroraTrio(sr, sg, sb) {
    const key = sr + ',' + sg + ',' + sb;
    let t = _auroraTrioCache.get(key);
    if (t) return t;
    const mx = Math.max(sr, sg, sb), mn = Math.min(sr, sg, sb);
    if (mx - mn < mx * 0.3) {
        t = [[120, 235, 255], [190, 160, 255], [255, 165, 225]];   // pearl: no hue to swing
    } else {
        const rot = deg => {
            const a = deg * Math.PI / 180, c = Math.cos(a), s1 = Math.sin(a), k = 1 / 3, q = Math.sqrt(k);
            const m = [c + (1-c)*k, (1-c)*k - q*s1, (1-c)*k + q*s1];
            const cl = v => Math.max(0, Math.min(255, Math.round(v)));
            return [cl(sr*m[0] + sg*m[1] + sb*m[2]), cl(sr*m[2] + sg*m[0] + sb*m[1]), cl(sr*m[1] + sg*m[2] + sb*m[0])];
        };
        t = [rot(45), rot(0), rot(-45)];
    }
    _auroraTrioCache.set(key, t);
    return t;
}

function _shipPoly(x, y, r, pts, sy, g = ctx) {
    g.moveTo(x + pts[0][0]*r, y + pts[0][1]*r*sy);
    for (let i = 1; i < pts.length; i++) g.lineTo(x + pts[i][0]*r, y + pts[i][1]*r*sy);
    g.closePath();
}

function shipPath(x, y, r, g = ctx) {
    g.beginPath();
    _shipPoly(x, y, r, SHIP_OUTLINE, 1, g);
}

// `fx` (default true) enables the emissive details (wingtip strobes, spine lights).
// The ghost and the wrecked death-frame ship pass false - a ghost with running lights
// reads as a second live ship.
function drawShip(x, y, r, color, sr, sg, sb, blur, fx, lv) {
    blur = blur === undefined ? 20 : blur;
    fx   = fx === undefined ? true : fx;
    lv   = lv || 0;   // paint kit (paint.js), falsy = FACTORY
    const T = _shipTones(color, sr, sg, sb, lv);
    const edgeA = lv && lv.m === 1 ? 0.45 : lv && lv.m === 5 ? 1.3 : 1;
    const lw = Math.max(r * 0.016, 0.45);

    // Base fill with glow (the one shadowBlur this function spends), as a baked draw
    // (_bakedDraw): the hero ship's glow was ~22 ms a frame on a Mali.
    // Only the hangar, shop, title and paint screens call drawShip (flight draws drawShip3D),
    // where the ship stands still; without a glow there is nothing to bake.
    const baseFill = (g) => {
        shipPath(x, y, r, g);
        g.fillStyle   = T.base;
        g.shadowColor = `rgba(${sr},${sg},${sb},0.9)`;
        g.shadowBlur  = blur;
        g.fill();
    };
    if (blur > 0) _bakedDraw(`ship|${x},${y},${r},${T.base},${sr},${sg},${sb},${blur}`, x - r * 1.6, y - r * 1.6, x + r * 1.6, y + r * 1.6, blur * 2, baseFill);
    else baseFill(ctx);
    ctx.shadowBlur  = 0;

    // Facets: top half lit, bottom half in shadow
    for (const sy of [-1, 1]) {
        const tones = sy < 0 ? T.top : T.bot;
        for (let i = 0; i < SHIP_FACETS.length; i++) {
            ctx.beginPath();
            _shipPoly(x, y, r, SHIP_FACETS[i].p, -sy);
            ctx.fillStyle = tones[i];
            ctx.fill();
        }
        // Seams as a single faint light/dark hairline pass per half - never black
        // ink lines, which read as a technical drawing instead of a hull.
        ctx.beginPath();
        for (const f of SHIP_FACETS) _shipPoly(x, y, r, f.p, -sy);
        ctx.strokeStyle = sy < 0 ? 'rgba(255,255,255,0.10)' : 'rgba(0,0,0,0.09)';
        ctx.lineWidth   = lw;
        ctx.lineJoin    = 'round';
        ctx.stroke();
    }

    if (paintHasOverlay(lv)) _drawPaintOverlay(x, y, r, lv, color, sr, sg, sb);

    // Spine ridge + lit leading edge
    ctx.beginPath();
    ctx.moveTo(x + r*1.40, y - r*0.004);
    ctx.lineTo(x - r*0.92, y - r*0.004);
    ctx.strokeStyle = `rgba(255,255,255,${0.42 * edgeA})`;
    ctx.lineWidth   = Math.max(r * 0.028, 0.6);
    ctx.stroke();
    // Lit leading edge, nose to folded wing tip (SHIP_TOPDOWN.le, generated with the outline)
    ctx.beginPath();
    SHIP_TOPDOWN.le.forEach(([px, qy], i) => (i ? ctx.lineTo : ctx.moveTo).call(ctx, x + r*px, y + r*qy));
    ctx.strokeStyle = `rgba(255,255,255,${Math.min(0.55 * edgeA, 0.85)})`;
    ctx.lineWidth   = Math.max(r * 0.035, 0.7);
    ctx.lineCap     = 'round';
    ctx.stroke();
    // Shadow-side rim: the lit leading edge above gives the top wing a crisp line, but the
    // shadow-side facets are near-black and sit inside the skin-coloured halo, so with no
    // edge of its own the lower wing dissolved into the glow and read as out of focus (most
    // visible on the big title-screen hero). A thin, quiet outline of the lower half only.
    ctx.save();
    ctx.beginPath();
    ctx.rect(x - r * 2, y, r * 4, r * 2);
    ctx.clip();
    shipPath(x, y, r);
    ctx.strokeStyle = rgb(lerpClr([sr, sg, sb], _SHIP_WHITE, 0.45), Math.min(0.55 * edgeA, 0.8));
    ctx.lineWidth   = Math.max(r * 0.02, 0.6);
    ctx.lineJoin    = 'round';
    ctx.stroke();
    ctx.restore();

    // Engines, seen from ABOVE: on a real F-14 the nacelles disappear under the flat
    // centre body, so there are no pods lying on top of the hull here (they used to be
    // drawn as two pointed tubes and read as exactly that - user, 2026-09-22). What is
    // left is what you would actually see: the tunnel seam each side of the fuselage, the
    // raked intake mouth peeking out ahead of the glove, and the hot nozzles at the tail.
    const now = gtime;
    for (const s of [-1, 1]) {
        const cy = y + s * r * SHIP_NOZZLE_Y;
        // Tunnel seam: where the fuselage meets the nacelle deck
        ctx.beginPath();
        ctx.moveTo(x + r*0.62, y + s * r*SHIP_TOPDOWN.seamY);
        ctx.lineTo(x - r*0.86, y + s * r*SHIP_TOPDOWN.seamY);
        ctx.strokeStyle = s < 0 ? 'rgba(255,255,255,0.13)' : 'rgba(0,0,0,0.16)';
        ctx.lineWidth   = lw;
        ctx.stroke();
        // Intake: the raked mouth reads from above as a dark slot just inside the glove
        // leading edge, between the fuselage side and that edge. It has to sit INSIDE the
        // silhouette - this pass is not clipped to the hull.
        ctx.beginPath();
        SHIP_TOPDOWN.intake.forEach(([px, qy], i) => (i ? ctx.lineTo : ctx.moveTo).call(ctx, x + r*px, y - s * r*qy));
        ctx.closePath();
        ctx.fillStyle = T.podSh;
        ctx.fill();
        // Nozzle: hot ring at the tail
        const ng = ctx.createRadialGradient(x + SHIP_NOZZLE_X * r, cy, 0, x + SHIP_NOZZLE_X * r, cy, r*0.11);
        ng.addColorStop(0,   'rgba(255,250,225,0.95)');
        ng.addColorStop(0.5, `rgba(${sr},${sg},${sb},0.6)`);
        ng.addColorStop(1,   `rgba(${sr},${sg},${sb},0)`);
        ctx.beginPath();
        ctx.ellipse(x + SHIP_NOZZLE_X * r, cy, r*0.055, r*0.05, 0, 0, Math.PI*2);
        ctx.fillStyle = ng;
        ctx.fill();
        // Fin: root on the nacelle deck, tip leaning 0.03r outboard
        const fy0 = y + s * r * SHIP_TOPDOWN.fin[0], fy1 = y + s * r * SHIP_TOPDOWN.fin[1];
        ctx.beginPath();
        ctx.moveTo(x - r*0.42, fy0); ctx.lineTo(x - r*0.90, fy0);
        ctx.lineTo(x - r*0.98, fy1); ctx.lineTo(x - r*0.80, fy1); ctx.closePath();
        ctx.fillStyle = s < 0 ? T.top[0] : T.podDn;
        ctx.fill();
        ctx.beginPath();
        ctx.moveTo(x - r*0.42, fy0); ctx.lineTo(x - r*0.80, fy1);
        ctx.strokeStyle = s < 0 ? 'rgba(255,255,255,0.35)' : 'rgba(0,0,0,0.35)';
        ctx.lineWidth   = lw;
        ctx.stroke();
    }

    // Cockpit canopy: long tandem glass in two facets and a glint
    ctx.beginPath();
    ctx.moveTo(x + r*1.07, y); ctx.lineTo(x + r*0.90, y - r*0.068);
    ctx.lineTo(x + r*0.56, y - r*0.060); ctx.lineTo(x + r*0.44, y); ctx.closePath();
    ctx.fillStyle = 'rgba(175,225,250,0.97)';
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(x + r*1.07, y); ctx.lineTo(x + r*0.44, y);
    ctx.lineTo(x + r*0.56, y + r*0.060); ctx.lineTo(x + r*0.90, y + r*0.068); ctx.closePath();
    ctx.fillStyle = 'rgba(14,34,62,0.96)';
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(x + r*0.95, y - r*0.045);
    ctx.lineTo(x + r*0.66, y - r*0.042);
    ctx.strokeStyle = 'rgba(255,255,255,0.95)';
    ctx.lineWidth   = Math.max(r * 0.022, 0.5);
    ctx.stroke();

    if (!fx) return;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    // Spine running lights, chasing nose-to-tail
    for (let i = 0; i < 4; i++) {
        const u = (now * 0.9 + i / 4) % 1;
        const a = Math.sin(u * Math.PI) * 0.9;
        ctx.beginPath();
        ctx.ellipse(x + r*(0.52 - u*1.36), y, r*0.06, r*0.022, 0, 0, Math.PI*2);
        ctx.fillStyle = `rgba(${(sr+255)>>1},${(sg+255)>>1},${(sb+255)>>1},${a})`;
        ctx.fill();
    }
    // Wingtip strobes: a hard-edged dot at rest, the soft halo only on the flash (a 10%
    // gradient at r*0.16 just smeared the wingtip - same reasoning as drawShip3D's).
    const flash = ((now * 0.85) % 1) < 0.07;
    for (const s of [-1, 1]) {
        const lx = x + r*SHIP_TOPDOWN.tip[0], ly = y + s * r * SHIP_TOPDOWN.tip[1];
        if (flash) {
            const sg2 = ctx.createRadialGradient(lx, ly, 0, lx, ly, r*0.14);
            sg2.addColorStop(0,   'rgba(255,255,255,0.80)');
            sg2.addColorStop(0.3, `rgba(${sr},${sg},${sb},0.55)`);
            sg2.addColorStop(1,   `rgba(${sr},${sg},${sb},0)`);
            ctx.beginPath();
            ctx.arc(lx, ly, r*0.14, 0, Math.PI*2);
            ctx.fillStyle = sg2;
            ctx.fill();
        }
        ctx.beginPath();
        ctx.arc(lx, ly, Math.max(r * 0.04, 0.8), 0, Math.PI*2);
        ctx.fillStyle = flash ? 'rgba(255,255,255,0.95)' : `rgba(${sr},${sg},${sb},0.45)`;
        ctx.fill();
    }
    ctx.restore();
}

// ── 3/4 side view (constants.js SHIP_VIEW_3D) ──────────────────────────
// The F-14 hull as a small 3D model: x forward (nose +1.40), y span (+-0.98), z up, all
// in r units, matching SHIP_OUTLINE's planform. Rolled SHIP3D_ROLL_BASE (+ shipRoll's
// swing) about the long axis and projected orthographically, flat-shaded and lit from
// screen-up like the facets above. Ported from the F-14 concept study (2026-09-22,
// https://claude.ai/artifact/83BUEJDUKVSVMjS6HVtUUE). Drawn in the caller's pitch-rotated
// frame, so shipPitch works exactly as it does for drawShip.
// Refined 2026-10-04 (variant C of https://claude.ai/artifact/1FHHdTBZkrhJSwaVQr26xS, after
// the user found the hull unrealistic and rejected a spaceship): glove, outer panels,
// tailerons and beaver tail are BEVELLED PLATES (sharp outline, raised flat core) - box slabs
// showed their side walls as light/dark strips at roll 67. The outer panel's root is a DISC
// round SHIP3D_PIVOT with both panel edges tangent to it, and the glove holds the same disc a
// hair larger, so no root corner swings out of the glove at any sweep; the glove is drawn
// over its panel (`cover`, _ship3dProject). The forward body is back to the slimmer widths
// (glove from 0.62 r, ~70 deg against the 09-23 wedge's 77; the real jet has 68) and the
// centre body and nacelles are bulkier.
// Fin points carry the z of their root as a 4th value so SHIP3D_FIN_SCALE stretches the
// fins without fattening the body. Self-contained: test-collision.js runs it in a vm with
// only the SHIP_NOZZLE_* / SHIP3D_PIVOT constants.
function _ship3dFaces() {
    const F = [];
    const add = (p, kind, ref, fin) => { const f = { p, kind, ref, fin: !!fin }; F.push(f); return f; };
    const cen = Ps => [0, 1, 2].map(j => Ps.reduce((s, q) => s + q[j], 0) / Ps.length);
    const finBox = (Q, ny, nz) => {
        const l = Math.hypot(ny, nz), oy = ny / l * 0.012, oz = nz / l * 0.012;
        const A = Q.map(q => [q[0], q[1] + oy, q[2] + oz, q[3]]), B = Q.map(q => [q[0], q[1] - oy, q[2] - oz, q[3]]);
        const ref = cen(Q).concat(Q[0][3]);
        add(A, 'hull', ref, true); add(B, 'hull', ref, true);
        for (let k = 0; k < 4; k++) { const k2 = (k + 1) % 4; add([A[k], A[k2], B[k2], B[k]], 'hull', ref, true); }
    };
    // Convex hull (CCW) and a sampled disc, for the glove and panel outlines.
    const hull2 = pts => {
        const p = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
        const cr = (O, a, b) => (a[0] - O[0]) * (b[1] - O[1]) - (a[1] - O[1]) * (b[0] - O[0]);
        const lo = [], up = [];
        for (const q of p) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
        for (const q of p.slice().reverse()) { while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop(); up.push(q); }
        return lo.slice(0, -1).concat(up.slice(0, -1));
    };
    const disc = (c, r) => Array.from({ length: 24 }, (_, k) => [c[0] + r * Math.cos(k / 24 * 2 * Math.PI), c[1] + r * Math.sin(k / 24 * 2 * Math.PI)]);
    // Bevelled plate: outline on the mid-surface z(x, y), its core pulled toward the spine
    // segment A-B by k and raised/lowered by t(x, y); each face oriented against its own
    // mid-surface patch.
    const bevel = (outline, A, B, k, zf, tf) => {
        const v = [B[0] - A[0], B[1] - A[1]], L2 = v[0] * v[0] + v[1] * v[1] || 1;
        const near = X => { const u = Math.max(0, Math.min(1, ((X[0] - A[0]) * v[0] + (X[1] - A[1]) * v[1]) / L2)); return [A[0] + v[0] * u, A[1] + v[1] * u]; };
        const O = outline.map(X => [X[0], X[1], zf(X[0], X[1])]);
        const Im = outline.map(X => { const Q = near(X), x = Q[0] + (X[0] - Q[0]) * (1 - k), y = Q[1] + (X[1] - Q[1]) * (1 - k); return [x, y, zf(x, y)]; });
        const out = [], n = O.length;
        for (const sg of [1, -1]) {
            const I = Im.map(q => [q[0], q[1], q[2] + sg * tf(q[0], q[1])]);
            for (let i = 0; i < n; i++) { const j = (i + 1) % n; out.push(add([O[i], O[j], I[j], I[i]], 'hull', cen([O[i], O[j], Im[j], Im[i]]))); }
            out.push(add(I, 'hull', cen(Im)));
        }
        return out;
    };
    const B = 1.20, BZ = 1.14;   // bulk: centre body width and depth
    // Fuselage: hexagonal section lofted along x - slim radome and tandem cockpit, then
    // the wide flat centre body ("pancake") tapering into the beaver tail
    const ring = ([x, w, zt, zb]) => [[x,w,0],[x,0.5*w,zt],[x,-0.5*w,zt],[x,-w,0],[x,-0.5*w,zb],[x,0.5*w,zb]];
    const st = [[1.40,0.006,-0.004,-0.016],[1.24,0.048,0.032,-0.046],[1.05,0.092,0.060,-0.058],[0.85,0.120,0.080,-0.064],
                [0.60,0.140,0.084,-0.068],[0.35,0.152,0.082,-0.068],[0.00,0.150,0.078,-0.060],[-0.40,0.138,0.068,-0.050],
                [-0.72,0.096,0.046,-0.034]].map((s, i) => i >= 3 ? [s[0], s[1] * B, s[2] * BZ, s[3] * BZ] : s);
    for (let i = 0; i < st.length - 1; i++) {
        const a = ring(st[i]), b = ring(st[i + 1]), xm = (st[i][0] + st[i + 1][0]) / 2;
        for (let k = 0; k < 6; k++) { const k2 = (k + 1) % 6; add([a[k], a[k2], b[k2], b[k]], 'hull', [xm, 0, 0.01]); }
    }
    const bodyW = x => { for (let i = 0; i < st.length - 1; i++) if (x <= st[i][0] && x >= st[i + 1][0]) return st[i][1] + (st[i + 1][1] - st[i][1]) * (st[i][0] - x) / (st[i][0] - st[i + 1][0]); return st[st.length - 1][1]; };
    // Beaver tail: the flat paddle between the nozzles
    bevel([[-0.72,0.092*B],[-0.99,0.084*B],[-1.07,0.050*B],[-1.07,-0.050*B],[-0.99,-0.084*B],[-0.72,-0.092*B]], [-0.72, 0], [-1.07, 0], 0.5, () => 0.004, () => 0.010);
    // Tandem canopy
    const cF = [1.04,0,0.062*BZ], t1 = [0.88,0,0.190*BZ], t2 = [0.60,0,0.184*BZ], cR = [0.40,0,0.092*BZ];
    const cL = [0.74,0.078,0.108*BZ], cRt = [0.74,-0.078,0.108*BZ], cref = [0.74,0,0.07];
    [[cF,t1,cL],[cF,cRt,t1],[t1,t2,cL],[t1,cRt,t2],[t2,cR,cL],[t2,cRt,cR]].forEach(p => add(p, 'glass', cref));

    // Glove and outer panel outlines, side +1 (see the header). The glove runs from the
    // canopy to the wing root and stops there (2026-10-06, user): glove and panel read as one
    // arrow-shaped wing; the old aft wedge to the tail made each side a rhombus.
    const P = SHIP3D_PIVOT, RHO = 0.17, gz = 0.068 * BZ, pz = 0.060 * BZ;
    const GX = 0.62, gy0 = bodyW(GX) - 0.005;
    const gloveO = hull2([[GX, gy0],[0.02,0.33],[-0.36, bodyW(-0.36) - 0.01]].concat(disc(P, RHO + 0.012)));
    const panelO = hull2(disc(P, RHO).concat([[-0.275, 0.95], [-0.465, 0.94]]));
    const outB = (x, y) => Math.max(0, Math.min(1, (Math.hypot(x - P[0], Math.abs(y) - P[1]) - 0.1) / 0.6));
    F.plan = { glove: gloveO, panel: panelO };   // planform pieces, side +1 (test-collision.js)
    F.tip = [-0.370, 0.945, pz];                // wingtip strobe, spread
    for (const s of [-1, 1]) {
        const m = O => (s > 0 ? O : O.slice().reverse()).map(q => [q[0], s * q[1]]);
        // Nacelle: no box and no blunt face (user's call, 2026-09-22). The pod starts as a
        // slim fairing tucked against the fuselage side and swells outward and aft into the
        // engine, round all the way (c 0.586 ~ regular octagon); the intake is only a dark
        // sliver at its tip. Section = rectangle chamfered by c, pulled `inset` inboard.
        // 20 % fatter since 2026-10-04.
        const cy = s * SHIP_NOZZLE_Y, cz = -0.010;
        const sec = (x, hw, hh, c, inset, drop) => {
            hw *= 1.2; hh *= 1.2;
            const u = [[hw,-hh*(1-c)],[hw,hh*(1-c)],[hw*(1-c),hh],[-hw*(1-c),hh],[-hw,hh*(1-c)],[-hw,-hh*(1-c)],[-hw*(1-c),-hh],[hw*(1-c),-hh]];
            return u.map(([dy, dz]) => [x, cy - s * inset + dy, cz - (drop || 0) + dz]);
        };
        const nst = [[0.70,0.010,0.014,0.586,0.070,0.010],[0.62,0.030,0.044,0.586,0.050,0.016],[0.50,0.052,0.072,0.586,0.028,0.020],
                     [0.34,0.066,0.086,0.586,0.010,0.018],[0.00,0.078,0.086,0.586,0,0.008],
                     [-0.40,0.078,0.078,0.586,0,0],[-0.80,0.070,0.070,0.586,0,0],[SHIP_NOZZLE_X,0.058,0.058,0.586,0,0]];
        for (let i = 0; i < nst.length - 1; i++) {
            const a = sec(...nst[i]), b = sec(...nst[i + 1]), xm = (nst[i][0] + nst[i + 1][0]) / 2;
            for (let k = 0; k < 8; k++) { const k2 = (k + 1) % 8; add([a[k], a[k2], b[k2], b[k]], 'pod', [xm, cy - s * nst[i][4], cz - nst[i][5]]); }
        }
        add(sec(...nst[0]), 'dark', [0.9, cy, cz]);
        add(sec(...nst[nst.length - 1]), 'hot', [-0.5, cy, cz]);
        // Glove: shoulder-mounted on top of the nacelles, thicker than the panel it holds
        for (const f of bevel(m(gloveO), [GX - 0.20, s * gy0], [P[0], s * P[1]], 0.55, () => gz,
            (x, y) => 0.026 - 0.008 * Math.max(0, Math.min(1, (Math.abs(y) - 0.15) / 0.35)))) f.cover = s;
        // Outer panel: 20 deg leading edge spread, tip at 0.95 r so the brake (swung forward
        // past spread) still stays inside the circle; thins toward the tip.
        for (const f of bevel(m(panelO), [P[0], s * P[1]], [-0.37, s * 0.945], 0.55, () => pz, (x, y) => 0.016 - 0.010 * outB(x, y))) f.swing = s;
        // All-moving tailerons on the nacelle flanks, a little anhedral
        const tl = [[-0.60,0.25],[-0.92,0.60],[-1.05,0.60],[-1.00,0.25]].map(q => [q[0], s * q[1] * 1.04]);
        bevel(s > 0 ? tl : tl.slice().reverse(), [-0.80, s * 0.25], [-0.98, s * 0.60], 0.5, (x, y) => -0.010 - 0.030 * (Math.abs(y) - 0.25) / 0.35, () => 0.009);
        // Twin fins on the nacelles, canted 5 deg OUTWARD
        const zb = 0.068 * BZ, zt = 0.44, yb = s * 0.21 * 1.08, yt = s * 0.24 * 1.08;
        finBox([[-0.42,yb,zb,zb],[-0.90,yb,zb,zb],[-0.98,yt,zt,zb],[-0.80,yt,zt,zb]], zt - zb, -(yt - yb));
        // Ventral fins under the nacelles, canted outward
        const vb = -0.082 * BZ, vt = -0.19, vyb = s * 0.21, vyt = s * 0.25;
        finBox([[-0.56,vyb,vb,vb],[-0.86,vyb,vb,vb],[-0.89,vyt,vt,vb],[-0.72,vyt,vt,vb]], vt - vb, -(vyt - vyb));
    }
    return F;
}
function _buildShip3D(finScale, centerDeg) {
    const bodyK = 1 + (finScale - 1) * 0.35;
    const sz = (q, fin) => fin && q[3] !== undefined ? [q[0], q[1], q[3] * bodyK + (q[2] - q[3]) * finScale] : [q[0], q[1], q[2] * bodyK];
    const raw = _ship3dFaces();
    const faces = raw.map(f => ({ p: f.p.map(q => sz(q, f.fin)), ref: sz(f.ref, f.fin), kind: f.kind, swing: f.swing || 0, cover: f.cover || 0 }));
    // Centre the ink on the hitbox at the base roll: a z shift of dz moves the top edge
    // by -dz*cos and the bottom edge by +dz*cos.
    const ca = Math.cos(centerDeg * Math.PI / 180), sa = Math.sin(centerDeg * Math.PI / 180);
    let hi = -9, lo = 9;
    for (const f of faces) for (const q of f.p) { const u = q[2] * ca + q[1] * sa; hi = Math.max(hi, u); lo = Math.min(lo, u); }
    const dz = ca > 0.15 ? (hi + lo) / (2 * ca) : 0;
    for (const f of faces) {
        f.p = f.p.map(q => [q[0], q[1], q[2] - dz]); f.ref = [f.ref[0], f.ref[1], f.ref[2] - dz];
        // Newell normal, turned away from the part's own axis point
        let nx = 0, ny = 0, nz = 0;
        for (let i = 0; i < f.p.length; i++) {
            const a = f.p[i], b = f.p[(i + 1) % f.p.length];
            nx += (a[1] - b[1]) * (a[2] + b[2]); ny += (a[2] - b[2]) * (a[0] + b[0]); nz += (a[0] - b[0]) * (a[1] + b[1]);
        }
        const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
        const c = [0, 1, 2].map(k => f.p.reduce((s, q) => s + q[k], 0) / f.p.length);
        if (nx * (c[0] - f.ref[0]) + ny * (c[1] - f.ref[1]) + nz * (c[2] - f.ref[2]) < 0) { nx = -nx; ny = -ny; nz = -nz; }
        f.n = [nx, ny, nz];
    }
    // tip: the wingtip strobe point (side +1, spread); plan: the glove and panel outlines
    return { faces, dz, tip: [raw.tip[0], raw.tip[1], raw.tip[2] * bodyK - dz], plan: raw.plan };
}
// Pivot of the swinging outer wing panel (x, |y|): the F-14's glove box, well inboard,
// so almost the whole wing swings; the centre of the panel's root disc (_ship3dFaces).
const SHIP3D_PIVOT = [-0.16, 0.36];
const _SHIP3D = SHIP_VIEW_3D ? _buildShip3D(SHIP3D_FIN_SCALE, SHIP3D_ROLL_BASE) : null;
// Rotate a model point of the outer panel on side s about the pivot, in the wing plane.
function _swingPt(q, s, c, sn) {
    const dx = q[0] - SHIP3D_PIVOT[0], dy = q[1] - s * SHIP3D_PIVOT[1];
    return [SHIP3D_PIVOT[0] + dx * c - dy * sn, s * SHIP3D_PIVOT[1] + dx * sn + dy * c, q[2]];
}

// Screen-y of a nozzle in PR units (ns = -1 / +1), before pitch. Top view: +-SHIP_NOZZLE_Y.
function shipNozzleDY(ns) {
    if (!_SHIP3D) return ns * SHIP_NOZZLE_Y;
    const a = shipRollDeg() * Math.PI / 180;
    return -(ns * SHIP_NOZZLE_Y * Math.sin(a) - _SHIP3D.dz * Math.cos(a));
}

// Hull smoke wisps (systems.js emitHullSmoke): three soft, lumpy grey blobs, built once.
// Several overlapping radial fades per sprite so no puff has an edge or a round outline.
const _SMOKE_LUMPS = [
    [[0, 0, 0.62], [-0.28, -0.12, 0.44], [0.26, 0.10, 0.46], [0.04, -0.28, 0.36], [-0.12, 0.26, 0.34]],
    [[0.05, 0.02, 0.58], [-0.30, 0.14, 0.42], [0.30, -0.08, 0.40], [-0.06, -0.30, 0.32]],
    [[-0.04, 0, 0.55], [0.30, 0.18, 0.40], [-0.26, -0.20, 0.42], [0.18, -0.26, 0.30], [-0.30, 0.22, 0.28]],
];
const _smokeSprites = [];
function smokeSprite(v) {
    if (_smokeSprites[v]) return _smokeSprites[v];
    const S = 64, c = document.createElement('canvas');
    c.width = c.height = S;
    const g = c.getContext('2d');
    for (const [ox, oy, rr] of _SMOKE_LUMPS[v]) {
        const x = S / 2 + ox * S / 2, y = S / 2 + oy * S / 2, r = rr * S / 2;
        const gr = g.createRadialGradient(x, y, 0, x, y, r);
        gr.addColorStop(0, 'rgba(175,172,168,0.55)');
        gr.addColorStop(0.5, 'rgba(160,157,153,0.25)');
        gr.addColorStop(1, 'rgba(150,147,143,0)');
        g.fillStyle = gr;
        g.fillRect(0, 0, S, S);
    }
    return (_smokeSprites[v] = c);
}

// Hull damage (2026-09-21, user's idea): a scratched hull shows it. Each lost scratch adds
// marks on the fuselage, in PR units along the nose (x) and across the planform (y), kept
// inside |y| <= 0.15 so they never leave the hull at any roll. systems.js emitHullSmoke
// puffs its smoke from the same points. Draw-only, no rng().
const HULL_DAMAGE_MARKS = [
    [[[0.46,-0.06],[0.32,0.03],[0.20,-0.03],[0.05,0.05]], [[-0.34,0.10],[-0.48,0.02],[-0.62,0.09]]],
    [[[0.72,0.04],[0.60,-0.05],[0.50,0.02]], [[-0.12,-0.12],[-0.26,-0.04],[-0.42,-0.12],[-0.56,-0.05]]],
];
// Screen offset of a mark point in PR units, before pitch (the 3D roll squashes y).
function hullMarkPt(q) {
    if (!_SHIP3D) return [q[0], q[1]];
    const a = shipRollDeg() * Math.PI / 180;
    return [q[0], -(q[1] * Math.sin(a) - _SHIP3D.dz * Math.cos(a))];
}
function drawHullDamage(x, y, r, lost) {
    if (_SHIP3D && Math.abs(Math.sin(shipRollDeg() * Math.PI / 180)) < 0.3) return;   // edge-on mid barrel roll
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    if (lost >= 2) {
        // Scorch under the second set of marks: a soft dark smudge, no shadowBlur.
        const [sx, sy] = hullMarkPt([-0.20, 0]);
        const g = ctx.createRadialGradient(x + sx * r, y + sy * r, 0, x + sx * r, y + sy * r, r * 0.45);
        g.addColorStop(0, 'rgba(20,12,8,0.45)');
        g.addColorStop(1, 'rgba(20,12,8,0)');
        ctx.fillStyle = g;
        ctx.fillRect(x + sx * r - r * 0.45, y + sy * r - r * 0.45, r * 0.9, r * 0.9);
    }
    for (let lvl = 0; lvl < Math.min(lost, HULL_DAMAGE_MARKS.length); lvl++) {
        for (const m of HULL_DAMAGE_MARKS[lvl]) {
            const pts = m.map(hullMarkPt);
            // Dark gouge, then a lit lower lip so it reads as cut metal, not ink.
            for (const [col, w, off] of [['rgba(18,10,6,0.85)', 0.075, 0], ['rgba(255,210,170,0.55)', 0.025, 0.035]]) {
                ctx.beginPath();
                pts.forEach(([px, qy], i) => (i ? ctx.lineTo : ctx.moveTo).call(ctx, x + px * r, y + (qy + off) * r));
                ctx.strokeStyle = col; ctx.lineWidth = Math.max(1, r * w);
                ctx.stroke();
            }
            // A hot ember where the gouge starts, flickering.
            const [ex, ey] = pts[0];
            const f = 0.55 + 0.45 * Math.sin(gtime * 23 + lvl * 2.1 + ex * 7);
            ctx.beginPath();
            ctx.arc(x + ex * r, y + ey * r, Math.max(1, r * 0.06), 0, Math.PI * 2);
            ctx.fillStyle = `rgba(255,${150 + 60 * f | 0},60,${0.5 + 0.5 * f})`;
            ctx.fill();
        }
    }
}

// The flying ship: player, ghost and wreck. Hangar/hero/shop keep calling drawShip.
function drawFlightShip(x, y, r, color, sr, sg, sb, blur, fx, lv) {
    if (_SHIP3D) drawShip3D(x, y, r, color, sr, sg, sb, blur, fx, lv);
    else drawShip(x, y, r, color, sr, sg, sb, blur, fx, lv);
}

const _ship3dVis = [];
// Traces polygon P (screen space) grown outward by hw on every edge - the outline a fill plus
// a same-colour stroke of width 2*hw covers, in one fill. drawShip3D used to stroke each of
// its ~170 visible faces to hide the anti-alias seams between them; that doubled the draw
// calls and cost ~2 ms a frame on a PowerVR tablet (2026-12-03). The corner offset is a
// miter clamped at 2*hw, so a needle-sharp face cannot spike.
function _traceGrown(P, hw) {
    const n = P.length;
    let a2 = 0;
    for (let i = 0; i < n; i++) { const A = P[i], B = P[(i + 1) % n]; a2 += A[0] * B[1] - B[0] * A[1]; }
    const s = a2 >= 0 ? 1 : -1;
    for (let i = 0; i < n; i++) {
        const A = P[(i + n - 1) % n], B = P[i], C = P[(i + 1) % n];
        const ax = B[0] - A[0], ay = B[1] - A[1], bx = C[0] - B[0], by = C[1] - B[1];
        const la = Math.hypot(ax, ay) || 1, lb = Math.hypot(bx, by) || 1;
        const n1x = s * ay / la, n1y = -s * ax / la, n2x = s * by / lb, n2y = -s * bx / lb;
        let mx = n1x + n2x, my = n1y + n2y;
        const lm = Math.hypot(mx, my) || 1; mx /= lm; my /= lm;
        const d = hw / Math.max(mx * n1x + my * n1y, 0.5);
        if (i) ctx.lineTo(B[0] + mx * d, B[1] + my * d); else ctx.moveTo(B[0] + mx * d, B[1] + my * d);
    }
    ctx.closePath();
}
// Projects the visible faces of the 3D hull at the current roll, sweep and pitch into
// _ship3dVis, back to front: P in screen space, d the light term, depth for the sort.
// drawShip3D shades them; the frenzy contour (_frenzyContour) strokes their outline.
function _ship3dProject(x, y, r) {
    const M = _SHIP3D, a = shipRollDeg() * Math.PI / 180, cp = Math.cos(a), sp = Math.sin(a);
    const ct = Math.cos(shipPitch), st = Math.sin(shipPitch);
    const sw = shipSweep * SHIP3D_SWEEP_MAX * Math.PI / 180, swc = Math.cos(sw), sws = Math.sin(sw);
    const vis = _ship3dVis; vis.length = 0;
    for (const f of M.faces) {
        let p = f.p, n = f.n;
        if (f.swing && Math.abs(sw) > 0.001) {
            const sn = f.swing * sws;
            p = p.map(q => _swingPt(q, f.swing, swc, sn));
            n = [n[0] * swc - n[1] * sn, n[0] * sn + n[1] * swc, n[2]];
        }
        const nT = n[2] * sp - n[1] * cp;
        if (nT <= 0.002) continue;
        const nUp = n[2] * cp + n[1] * sp, su = nUp * ct - n[0] * st, sx = n[0] * ct + nUp * st;
        let depth = 0;
        for (const q of p) depth += q[2] * sp - q[1] * cp;
        const P = p.map(q => [x + q[0] * r, y - (q[2] * cp + q[1] * sp) * r]);
        vis.push({ f, p, P, kind: f.kind, d: 0.74 * su + 0.60 * nT + 0.12 * sx, depth: depth / p.length, swing: f.swing, cover: f.cover });
    }
    // The glove hides its panel's root (the panel is thinner and slides into it): a glove
    // face is drawn after every panel face on its side, whatever the depths say. Plain depth
    // order drew the near panel's root over the glove and the wing looked stuck on (2026-10-04).
    let swA = -9, swB = -9;
    for (const v of vis) if (v.swing) { if (v.swing > 0) swA = Math.max(swA, v.depth); else swB = Math.max(swB, v.depth); }
    for (const v of vis) if (v.cover) v.depth = Math.max(v.depth, (v.cover > 0 ? swA : swB) + 1e-3);
    vis.sort((p, q) => p.depth - q.depth);
    return vis;
}
function drawShip3D(x, y, r, color, sr, sg, sb, blur, fx, lv) {
    fx = fx === undefined ? true : fx;
    lv = lv || 0;   // paint kit (paint.js), falsy = FACTORY
    const M = _SHIP3D, a = shipRollDeg() * Math.PI / 180, cp = Math.cos(a), sp = Math.sin(a);
    // The caller rotated the canvas by shipPitch around (PX, py); light stays screen-up.
    // Same paint re-shading as the flat hull's _shipTones (paint.js _paintShade).
    const [base, kUp, kDn] = _paintShade(paintHullRgb(color, lv), lv);
    const light = lerpClr(_SHIP_WHITE, [sr, sg, sb], 0.15);
    // Glow behind the hull: a radial fill instead of shadowBlur (expensive on WKWebView)
    if (blur > 0) {
        const gr = ctx.createRadialGradient(x, y, 0, x, y, r * 1.5);
        gr.addColorStop(0, `rgba(${sr},${sg},${sb},${Math.min(0.32, blur / 60)})`);
        gr.addColorStop(1, `rgba(${sr},${sg},${sb},0)`);
        ctx.fillStyle = gr;
        ctx.beginPath(); ctx.arc(x, y, r * 1.5, 0, Math.PI * 2); ctx.fill();
    }
    // Swing wing (in _ship3dProject): the outer panels turn by s * sweep in the wing plane
    // (s = side), which folds each tip aft and inward; a negative sweep (blue-coin brake)
    // swings them forward past spread. Normals turn with them (top/bottom stay +-z).
    const vis = _ship3dProject(x, y, r);
    const trace = P => { ctx.moveTo(P[0][0], P[0][1]); for (let i = 1; i < P.length; i++) ctx.lineTo(P[i][0], P[i][1]); ctx.closePath(); };
    ctx.lineJoin = 'round';   // no stroke here any more, but later strokes inherit this state
    ctx.lineWidth = Math.max(r * 0.012, 0.6);
    const hw = ctx.lineWidth * 0.5;   // grown by half a hairline: hides the anti-alias seams between faces
    for (const v of vis) {
        const k0 = Math.max(-0.88, Math.min(0.62, (v.d - 0.50) * 1.35)), kind = v.kind;
        const k = k0 >= 0 ? k0 * kUp : k0 * kDn;
        let col;
        if (kind === 'glass') col = k >= 0 ? lerpClr([150,210,245], _SHIP_WHITE, k * 0.7) : lerpClr([150,210,245], [14,34,62], -k);
        else if (kind === 'dark') col = lerpClr(base, _SHIP_DARK, 0.72);
        else if (kind === 'hot') col = lerpClr([sr, sg, sb], [255,250,225], 0.55);
        else { const kk = Math.max(-0.92, Math.min(0.92, kind === 'pod' ? k - 0.06 : k)); col = kk >= 0 ? lerpClr(base, light, kk) : lerpClr(base, _SHIP_DARK, -kk); }
        v.col = rgb(col);
        ctx.beginPath(); _traceGrown(v.P, hw);
        ctx.fillStyle = v.col; ctx.fill();
    }

    // Paint layer (paint.js). Patterns and sheens are authored in planform coordinates (a band
    // across the span, one half of the hull, a sweeping highlight), and at roll `a` the top surface
    // projects to exactly that planform squashed by sin(a) - so the same code paints them
    // here under a scale, clipped to the 3D silhouette instead of shipPath. `hull` hands
    // _drawPaintOverlay the two things it cannot express that way: the facet seams and the
    // rim, both traced in screen space. Near edge-on (mid barrel roll) there is no top
    // surface to paint, so the pattern is skipped for those few frames.
    if (paintHasOverlay(lv) && Math.abs(sp) > 0.22) {
        ctx.save();
        ctx.beginPath();
        for (const v of vis) if (v.kind !== 'glass') trace(v.P);
        ctx.clip();
        const m = ctx.getTransform();
        const screen = fn => { ctx.save(); ctx.setTransform(m); fn(); ctx.restore(); };
        // The rim is not traced here: paint.js strokes the planform outline under the squash
        // (the F-14 model's parts share no edges, so its open edges run through the hull).
        const hull = {
            screen,
            // Facet seams (STEALTH): the big visible faces, charging nose to tail - the wave
            // index comes from where a face sits along x, not from a facet list. The 3D hull
            // has ~90 faces against the flat one's 7, so the small ones are skipped and the
            // pass runs at part alpha: stroking every one turns the matte finish into a lamp.
            eachFace(cb) {
                const amin = (r * 0.09) ** 2;
                ctx.globalAlpha = 0.5;
                for (const v of vis) {
                    if (v.kind === 'glass') continue;
                    let a2 = 0;
                    for (let i = 0; i < v.P.length; i++) {
                        const A = v.P[i], B = v.P[(i + 1) % v.P.length];
                        a2 += A[0] * B[1] - B[0] * A[1];
                    }
                    if (Math.abs(a2) * 0.5 < amin) continue;
                    cb(() => { ctx.beginPath(); trace(v.P); }, (1.4 - v.p[0][0]) * 2.2);
                }
                ctx.globalAlpha = 1;
            },
        };
        ctx.translate(0, y + M.dz * cp * r);
        ctx.scale(1, sp);
        ctx.translate(0, -y);
        _drawPaintOverlay(x, y, r, lv, color, sr, sg, sb, hull);
        ctx.restore();
        // The canopy sits on top of the paint, as it does on the flat hull.
        for (const v of vis) {
            if (v.kind !== 'glass') continue;
            ctx.beginPath(); _traceGrown(v.P, hw);
            ctx.fillStyle = v.col; ctx.fill();
        }
    }

    if (!fx) return;
    // Wingtip strobes, only on a tip that faces the camera. At rest a small HARD-edged dot
    // (a soft r*0.16 gradient at 10% alpha sat on top of a wing chord only ~0.3r wide and
    // read as the lower wing being out of focus, most visibly on the title-screen ship);
    // the soft halo is the flash's alone, so the blink still reads as a light.
    const flash = ((gtime * 0.85) % 1) < 0.07;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const s of [-1, 1]) {
        const [lx, ly, front] = _ship3dTip(s, x, y, r);
        if (!front) continue;
        if (flash) {
            const g = ctx.createRadialGradient(lx, ly, 0, lx, ly, r * 0.14);
            g.addColorStop(0,   'rgba(255,255,255,0.80)');
            g.addColorStop(0.3, `rgba(${sr},${sg},${sb},0.55)`);
            g.addColorStop(1,   `rgba(${sr},${sg},${sb},0)`);
            ctx.beginPath(); ctx.arc(lx, ly, r * 0.14, 0, Math.PI * 2); ctx.fillStyle = g; ctx.fill();
        }
        ctx.beginPath(); ctx.arc(lx, ly, Math.max(r * 0.04, 0.8), 0, Math.PI * 2);
        ctx.fillStyle = flash ? 'rgba(255,255,255,0.95)' : `rgba(${sr},${sg},${sb},0.45)`;
        ctx.fill();
    }
    ctx.restore();
}

// Screen position of wingtip s (-1 / 1) at the current roll and sweep, and whether it faces
// the camera: the strobes sit there, and so do two of the frenzy glints.
function _ship3dTip(s, x, y, r) {
    const a = shipRollDeg() * Math.PI / 180, cp = Math.cos(a), sp = Math.sin(a);
    const sw = shipSweep * SHIP3D_SWEEP_MAX * Math.PI / 180;
    const T = _SHIP3D.tip, tip = _swingPt([T[0], s * T[1], T[2]], s, Math.cos(sw), s * Math.sin(sw));
    const ty = tip[1], tz = tip[2];
    return [x + r * tip[0], y - (tz * cp + ty * sp) * r, tz * sp - ty * cp >= -0.05];
}

// How far the drawn 3D ship reaches from the hitbox centre, in r, at a roll and sweep:
// up/dn vertically (the axis the corridor is read on) and nose ahead. Pure, so
// test-collision.js can hold the drawn envelope against PR without a canvas.
function ship3dInk(M, rollDeg, sweep) {
    const a = rollDeg * Math.PI / 180, cp = Math.cos(a), sp = Math.sin(a);
    const sw = sweep * SHIP3D_SWEEP_MAX * Math.PI / 180, swc = Math.cos(sw), sws = Math.sin(sw);
    let up = -9, dn = 9, nose = 0;
    for (const f of M.faces) {
        for (let q of f.p) {
            if (f.swing && Math.abs(sw) > 0.001) q = _swingPt(q, f.swing, swc, f.swing * sws);
            const u = q[2] * cp + q[1] * sp;
            if (u > up) up = u;
            if (u < dn) dn = u;
            if (q[0] > nose) nose = q[0];
        }
    }
    return { up, dn: -dn, nose };
}

// Thrust plume: teardrop with a white core and three shock diamonds, its mid colour
// taken from the skin glow. Normal thrust used to be the same orange as the ON FIRE
// afterburner; tinting it leaves orange-red to ON FIRE alone.
function drawThrustPlume(x, y, r, sr, sg, sb) {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const tr = (sr + 90) >> 1, tg = (sg + 40) >> 1, tb = (sb + 230) >> 1;
    for (const ns of [-1, 1]) {
        const nx = x + SHIP_NOZZLE_X * r, ny = y + r * shipNozzleDY(ns);
        const pulse = 0.84 + 0.16 * Math.sin(gtime * 23 + ns);
        const L = r * 5.0 * pulse, w = r * 0.15;
        const drop = (len, wd) => {
            ctx.beginPath();
            ctx.moveTo(nx, ny - wd);
            ctx.bezierCurveTo(nx - len*0.22, ny - wd*1.3, nx - len*0.6, ny - wd*0.55, nx - len, ny);
            ctx.bezierCurveTo(nx - len*0.6, ny + wd*0.55, nx - len*0.22, ny + wd*1.3, nx, ny + wd);
            ctx.closePath();
        };
        drop(L, w);
        let g = ctx.createLinearGradient(nx, ny, nx - L, ny);
        g.addColorStop(0,    'rgba(255,245,215,0.85)');
        g.addColorStop(0.12, `rgba(${sr},${sg},${sb},0.75)`);
        g.addColorStop(0.45, `rgba(${sr},${sg},${sb},0.32)`);
        g.addColorStop(0.8,  `rgba(${tr},${tg},${tb},0.10)`);
        g.addColorStop(1,    `rgba(${tr},${tg},${tb},0)`);
        ctx.fillStyle = g;
        ctx.fill();
        drop(L * 0.5, w * 0.42);
        g = ctx.createLinearGradient(nx, ny, nx - L*0.5, ny);
        g.addColorStop(0,    'rgba(255,255,255,0.95)');
        g.addColorStop(0.45, 'rgba(255,240,190,0.55)');
        g.addColorStop(1,    'rgba(255,220,150,0)');
        ctx.fillStyle = g;
        ctx.fill();
        for (let k = 1; k <= 3; k++) {
            const a = (0.62 / k) * (0.72 + 0.28 * Math.sin(gtime * 38 + k * 2 + ns));
            ctx.beginPath();
            ctx.ellipse(nx - L*(0.10 + 0.115*k), ny, w*0.62, w*0.34, 0, 0, Math.PI*2);
            ctx.fillStyle = `rgba(255,255,236,${a})`;
            ctx.fill();
        }
        const b = ctx.createRadialGradient(nx, ny, 0, nx, ny, r*0.5);
        b.addColorStop(0,    'rgba(255,255,245,0.9)');
        b.addColorStop(0.35, `rgba(${sr},${sg},${sb},0.35)`);
        b.addColorStop(1,    `rgba(${sr},${sg},${sb},0)`);
        ctx.beginPath();
        ctx.arc(nx, ny, r*0.5, 0, Math.PI*2);
        ctx.fillStyle = b;
        ctx.fill();
    }
    ctx.restore();
}

// Warp streak count for drawWorld's full-tunnel speed lines during a warp.
const WARP_STREAKS = 26;

// One half of the warp portal's hoop band (drawWorld's portal block). `front`
// false = the far (left) arc, drawn behind the ship at reduced alpha; true = the
// near (right) arc plus the chase light, drawn over it. Three stacked strokes
// (wide soft violet, violet body, near-white core) stand in for shadowBlur, and
// the white core is what keeps the hoop legible on the violet Ianthe rock. Once
// flown through, the hoop widens as usedFade runs out instead of just dimming.
function _portalBand(p, sx, alpha, front) {
    const flare = p.used ? 1 - p.usedFade : 0;
    const s  = 1 + flare * 0.6;
    const ry = Math.max(p.r, PR * 1.6) * s;   // = update.js portalHitTol
    const rx = p.r * PORTAL_RX_FRAC * s;
    const a0 = front ? -Math.PI * 0.5 : Math.PI * 0.5;
    const a1 = a0 + Math.PI;
    const a  = alpha * (front ? 1 : 0.55);
    ctx.save();
    ctx.translate(sx, p.y);
    ctx.lineCap = 'round';
    const band = (w, clr) => {
        ctx.beginPath();
        ctx.ellipse(0, 0, rx, ry, 0, a0, a1);
        ctx.strokeStyle = clr;
        ctx.lineWidth   = w;
        ctx.stroke();
    };
    band(Math.max(6, p.r * 0.25),   `rgba(140,115,255,${0.16 * a})`);
    band(Math.max(2.5, p.r * 0.08), `rgba(150,120,255,${0.85 * a})`);
    band(Math.max(1.2, p.r * 0.025), `rgba(255,244,226,${0.95 * a})`);
    if (front) {
        // Chase light: three bright dashes running over the near arc, top to
        // bottom, so the hoop reads as live energy rather than a static frame.
        ctx.lineWidth = Math.max(2.5, p.r * 0.07);
        for (let k = 0; k < 3; k++) {
            const ph  = (gtime * 0.9 + k / 3) % 1;
            const ang = -Math.PI * 0.5 + ph * Math.PI;
            ctx.beginPath();
            ctx.ellipse(0, 0, rx, ry, 0, ang - 0.10, ang + 0.10);
            ctx.strokeStyle = `rgba(255,244,226,${a * (0.9 - 0.5 * Math.abs(ph - 0.5))})`;
            ctx.stroke();
        }
    }
    ctx.restore();
}

// ── Draw ──────────────────────────────────────────────────────────────

let _lastBgStr = '';

// Sector motif 'dark' (world.js SECTOR_MOTIFS, variety concept A, an experiment): the cave goes
// dark but for a pool of light carried by the ship. Drawn over the void, the wall fill, the
// crystals and the wall rims, UNDER mines, cannons, shots, rocks, coins and the ship - so every
// free hazard reads at full strength and the rims and crystals keep at least 1 - MOTIF_DARK_ALPHA
// of their light at the far edge. Under the rims it was invisible: from S4 the void is near
// black already (depth light), so only dimming the rims reads as darkness (2026-10-08 shots).
// The pool sits a little ahead of the ship (hazards come from the right). Eases in and out over MOTIF_DARK_EASE seconds of game time around the
// sector boundary the ship crosses. Draw-only: no gameplay value moves, same on every device.
// Unproven on a device: if it reads as unfair, take 'dark' out of SECTOR_MOTIFS (its weight).
// 2026-10-10 the user asked for darker and picked "C Laterne" from six rendered steps
// (https://claude.ai/artifact/N6KQdyFiVXoMWz8A12BoyS): a smaller pool, a darker edge. The two
// darker steps lost the crystals half a screen ahead of the ship - reaction time the bench's
// pilot cannot measure, since it does not see the dark.
const MOTIF_DARK_ALPHA = 0.90;   // darkness at the screen's far edge
const MOTIF_DARK_MID   = 0.65;   // ... at MOTIF_DARK_MID_AT of the way out, as a share of it
const MOTIF_DARK_MID_AT = 0.35;
const MOTIF_DARK_R_IN  = 0.06;   // pool radii, in screen widths
const MOTIF_DARK_R_OUT = 0.48;
const MOTIF_DARK_EASE  = 0.6;
// Soft layers: big, smooth, translucent gradients over much of the screen (the cave-mouth
// light, the motif dark, the Zeitblase and frenzy washes). A low-RAM Android WebView rasters
// the canvas on the CPU, where such a gradient is evaluated per device pixel: the mouth light
// alone cost ~45 ms a frame on a Redmi A5 (native app, frozen scene A/B, 2026-12-02). Here the
// gradient is painted once into a canvas at 1/ds of the device raster and stretched over the
// same rect WITHOUT filtering, which costs about as little as not drawing it (a filtered
// stretch saved only a third). Neighbouring blocks of these slow gradients differ by well
// under one 8-bit level, so the blocks do not show. The layer is baked at full strength and
// drawn with globalAlpha = the live strength, so only a geometry change repaints it.
// paint(g, w, h) draws in the rect's own coordinates (0..w, 0..h); key must name everything
// it depends on.
const _softLayers = {};
function _softLayer(slot, key, x, y, w, h, ds, alpha, paint) {
    if (alpha <= 0) return;
    const rs = _RASTER_SCALE;
    const cw = Math.max(1, Math.ceil(w * rs / ds)), ch = Math.max(1, Math.ceil(h * rs / ds));
    const e = _softLayers[slot] || (_softLayers[slot] = { cv: document.createElement('canvas'), key: null });
    const k = `${key}|${cw}x${ch}|${w}x${h}`;
    if (e.key !== k) {
        e.key = k;
        const c = e.cv;
        if (c.width !== cw || c.height !== ch) { c.width = cw; c.height = ch; }
        const g = c.getContext('2d');
        g.setTransform(1, 0, 0, 1, 0, 0);
        g.clearRect(0, 0, cw, ch);
        g.setTransform(cw / w, 0, 0, ch / h, 0, 0);
        paint(g, w, h);
    }
    ctx.save();
    ctx.globalAlpha *= Math.min(1, alpha);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(e.cv, x, y, w, h);
    ctx.restore();
}

// Baked draws: one canvas operation with a shadowBlur (a glow, a drop shadow), drawn once
// into an offscreen canvas in device pixels - same transform, same sub-pixel phase, same
// alpha, so it composites to the same pixels - and from then on copied 1:1. On a Mali GPU
// (Redmi A5, native app, 2026-12-03) each blurred panel, button, ring and hero-ship fill
// on the title cost ~17-22 ms a frame; the copy costs nothing. key must name every input
// of fn except the transform and globalAlpha (added here); x0..x1, y0..y1 bound what fn
// draws in user units, padDev the blur and offset in device px (canvas shadows ignore
// the transform). blitAlpha scales the finished picture (a pulse that would otherwise
// rebake every frame); 1 = exact. Anything but a plain scale + translate, or a
// non-default composite, draws live.
const _bakedOps = new Map();
function _bakedDraw(key, x0, y0, x1, y1, padDev, fn, blitAlpha = 1) {
    const m = ctx.getTransform();
    if (m.b !== 0 || m.c !== 0 || m.a <= 0 || m.d <= 0 || ctx.globalCompositeOperation !== 'source-over') {
        ctx.save(); ctx.globalAlpha *= blitAlpha; fn(ctx); ctx.restore(); return;
    }
    const dx0 = Math.floor(m.a * x0 + m.e - padDev), dy0 = Math.floor(m.d * y0 + m.f - padDev);
    const dx1 = Math.ceil(m.a * x1 + m.e + padDev),  dy1 = Math.ceil(m.d * y1 + m.f + padDev);
    const k = `${key}|${m.a},${m.d},${m.e},${m.f}|${ctx.globalAlpha}|${dx0},${dy0},${dx1},${dy1}`;
    let e = _bakedOps.get(k);
    if (!e) {
        if (_bakedOps.size >= 48) _bakedOps.clear();
        const c = document.createElement('canvas');
        c.width = Math.max(1, dx1 - dx0); c.height = Math.max(1, dy1 - dy0);
        const g = c.getContext('2d');
        g.setTransform(m.a, 0, 0, m.d, m.e - dx0, m.f - dy0);
        g.globalAlpha = ctx.globalAlpha;
        fn(g);
        e = { cv: c, x: dx0, y: dy0 };
        _bakedOps.set(k, e);
    }
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = Math.min(1, blitAlpha);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(e.cv, e.x, e.y);
    ctx.restore();
}

// Glow stamps: the shadow of a moving shape whose outline never changes (a boulder's rim),
// rendered once without the shape itself (drawn off-canvas, its shadow offset back in) and
// stamped at the nearest device pixel every frame; the crisp outline stays live on top.
// A 12 px blur moved by half a device pixel does not show. fn(g) draws the shape, with its
// shadow settings, relative to (ox, oy); bx0..by1 bound it, padDev the blur in device px.
// The stamp is baked at full strength and drawn at globalAlpha * blitAlpha (a shadow scales
// linearly with alpha), so a fade or a crossfade never re-bakes it.
// The boulder rim's blur was ~11 ms a frame on a Mali (Redmi A5, native app, 2026-12-03).
const _glowStamps = new Map();
// The title's U: its glow is baked at logoPulse = LOGO_GLOW_MIN + k * LOGO_GLOW_STEP,
// k < LOGO_GLOW_LEVELS (the pulse's whole range, drawTitleScreen), crossfaded in between.
const LOGO_GLOW_MIN = 10, LOGO_GLOW_STEP = 4, LOGO_GLOW_LEVELS = 8;
function _glowStamp(key, ox, oy, bx0, by0, bx1, by1, padDev, fn, blitAlpha = 1) {
    const m = ctx.getTransform();
    if (m.b !== 0 || m.c !== 0 || m.a <= 0 || m.d <= 0) {   // a rotated frame: draw it live
        ctx.save(); ctx.translate(ox, oy); fn(ctx); ctx.restore(); return;
    }
    const k = `${key}|${m.a},${m.d}`;
    let e = _glowStamps.get(k);
    if (!e) {
        if (_glowStamps.size >= 32) _glowStamps.clear();
        const w = Math.ceil(m.a * (bx1 - bx0) + padDev * 2), h = Math.ceil(m.d * (by1 - by0) + padDev * 2);
        const c = document.createElement('canvas');
        c.width = Math.max(1, w); c.height = Math.max(1, h);
        const g = c.getContext('2d');
        const off = w + 1000;   // device px: the shape lands off the canvas, its shadow on it
        g.setTransform(m.a, 0, 0, m.d, padDev - m.a * bx0 - off, padDev - m.d * by0);
        fn(g);
        g.shadowOffsetX = 0;
        e = { cv: c, dx: -m.a * bx0 + padDev, dy: -m.d * by0 + padDev, off };
        _glowStamps.set(k, e);
    }
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha *= blitAlpha;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(e.cv, Math.round(m.a * ox + m.e - e.dx), Math.round(m.d * oy + m.f - e.dy));
    ctx.restore();
}

// Live glows: the shadow of a draw that changes every frame (a sweeping arc, a growing ring)
// is rendered in a small offscreen layer, shadow only (the shape lands off the layer, its
// shadow offset back in), and copied 1:1 onto the game canvas; the shape itself is then drawn
// live without blur, so its edges stay the game canvas's own. On a tiling GPU (Mali, PowerVR)
// a shadowBlur on the game canvas costs a mid-frame render pass of its own, 10-20 ms on a
// Redmi A5; the same blur in a small layer measured as free (native app, 2026-12-03).
// fn(g, glow) draws in the caller's coordinates inside x0..x1, y0..y1 (padDev device px of
// blur around that), setting its shadow only when glow is true; slot picks a reusable layer.
// All of fn's shadows go under all of its shapes. A rotated frame draws it live instead.
const _liveGlowLayers = [];
function _liveGlow(slot, x0, y0, x1, y1, padDev, fn) {
    const m = ctx.getTransform();
    if (m.b !== 0 || m.c !== 0 || m.a <= 0 || m.d <= 0 || ctx.globalCompositeOperation !== 'source-over') {
        ctx.save(); fn(ctx, true); ctx.restore(); return;
    }
    const dx = Math.floor(m.a * x0 + m.e - padDev), dy = Math.floor(m.d * y0 + m.f - padDev);
    const w = Math.ceil(m.a * x1 + m.e + padDev) - dx, h = Math.ceil(m.d * y1 + m.f + padDev) - dy;
    if (w <= 0 || h <= 0) return;
    let L = _liveGlowLayers[slot];
    if (!L || L.cv.width < w || L.cv.height < h) {
        const cv = document.createElement('canvas');
        cv.width = Math.max(w, L ? L.cv.width : 0); cv.height = Math.max(h, L ? L.cv.height : 0);
        L = _liveGlowLayers[slot] = { cv, g: cv.getContext('2d', { willReadFrequently: true }) };
    }
    const g = L.g, off = L.cv.width + 1000;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, w, h);
    g.setTransform(m.a, 0, 0, m.d, m.e - dx - off, m.f - dy);
    g.globalAlpha = ctx.globalAlpha;
    g.save(); g.shadowOffsetX = off; fn(g, true); g.restore();
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(L.cv, 0, 0, w, h, dx, dy, w, h);
    ctx.restore();
    ctx.save(); fn(ctx, false); ctx.restore();
}

// The glow of a stroked circle of radius r round (cx, cy) as a glow stamp: the stroke's shadow
// only, baked at full strength and drawn at alpha (the live stroke on top is the caller's).
// In a frame _glowStamp cannot stamp it draws shadow and stroke live at that alpha instead.
function _ringGlowStamp(key, cx, cy, r, lw, ink, glow, blur, alpha) {
    _glowStamp(`${key}|${r}|${lw}|${ink}|${glow}|${blur}`, cx, cy, -r - lw, -r - lw, r + lw, r + lw, blur * 2, (g) => {
        const live = g === ctx;
        g.beginPath();
        g.arc(0, 0, r, 0, Math.PI * 2);
        g.strokeStyle = ink; g.lineWidth = lw;
        g.shadowColor = glow; g.shadowBlur = blur; g.shadowOffsetX = live ? 0 : g.canvas.width + 1000;
        if (live) { g.save(); g.globalAlpha *= alpha; g.stroke(); g.restore(); } else g.stroke();
        g.shadowBlur = 0; g.shadowOffsetX = 0;
    }, alpha);
}

// ON FIRE afterburner cone (drawWorld): a triangle from the nozzle (nx, ny) back to
// nx - cLen, filled with a hot gradient over a 20 px orange shadow. Live it was the costliest
// draw of an ON FIRE run: a Redmi A5 ran at 30 fps instead of 60 from the moment a run beat
// the day's best (native app, 2026-12-03). _fireConeStamp bakes it once per pulse level
// (FIRE_CONE_LEVELS across the pulse's whole 0.7..1 range) and device scale, shadow included,
// nozzle at (ox, oy) device px; one sprite serves both nozzles. A cone's shadow lies
// under its own fill only, so blitting cone by cone composites exactly as drawing them did.
const FIRE_CONE_LEVELS = 24, FIRE_CONE_PULSE_MIN = 0.7;
function _fireConePath(g, nx, ny, cLen) {
    const cW = PR * 0.30;
    g.beginPath();
    g.moveTo(nx,        ny - cW);
    g.lineTo(nx - cLen, ny);
    g.lineTo(nx,        ny + cW);
    g.closePath();
    const lg = g.createLinearGradient(nx, ny, nx - cLen, ny);
    lg.addColorStop(0,    'rgba(255,255,220,0.95)');
    lg.addColorStop(0.15, 'rgba(255,150,30,0.85)');
    lg.addColorStop(0.5,  'rgba(255,60,10,0.45)');
    lg.addColorStop(1,    'rgba(255,20,0,0)');
    g.fillStyle   = lg;
    g.shadowColor = 'rgba(255,120,20,0.9)';
    g.shadowBlur  = 20;
    g.fill();
    g.shadowBlur  = 0;
}
const _fireConeStamps = new Map();
function _fireConeStamp(pulse, sc) {
    const q = Math.round(Math.max(0, Math.min(1, (pulse - FIRE_CONE_PULSE_MIN) / (1 - FIRE_CONE_PULSE_MIN))) * (FIRE_CONE_LEVELS - 1));
    const k = q + '|' + sc;
    let e = _fireConeStamps.get(k);
    if (!e) {
        if (_fireConeStamps.size >= FIRE_CONE_LEVELS * 2) _fireConeStamps.clear();
        const cLen = PR * 8.0 * (FIRE_CONE_PULSE_MIN + (1 - FIRE_CONE_PULSE_MIN) * q / (FIRE_CONE_LEVELS - 1));
        const pad = 20 * 1.6 + 2;   // blur 20 = sigma 10 device px; ~3 sigma
        const ox = Math.ceil(cLen * sc + pad), oy = Math.ceil(PR * 0.30 * sc + pad);
        const c = document.createElement('canvas');
        c.width = ox + Math.ceil(pad); c.height = oy * 2;
        const g = c.getContext('2d');
        g.setTransform(sc, 0, 0, sc, ox, oy);
        _fireConePath(g, 0, 0, cLen);
        e = { cv: c, ox, oy };
        _fireConeStamps.set(k, e);
    }
    return e;
}

// On-fire embers' glow (draw.js thrust particles, update.js `fire`): the shadow of a disc of
// radius rDev device px in hsl(h, 100%, 60%) with shadowBlur 10, baked once per hue step and
// radius step and drawn at the ember's alpha. Shadow only: the disc is drawn off the canvas
// and its shadow offset back in (the _glowStamp trick).
const EMBER_HUE_STEP = 2, EMBER_R_STEP = 0.25;
const _emberGlows = new Map();
function _emberGlow(h, rDev) {
    const hq = Math.round(h / EMBER_HUE_STEP) * EMBER_HUE_STEP;
    const rq = Math.max(1, Math.round(rDev / EMBER_R_STEP)) * EMBER_R_STEP;
    const k = hq + '|' + rq;
    let e = _emberGlows.get(k);
    if (!e) {
        if (_emberGlows.size >= 256) _emberGlows.clear();
        const half = Math.ceil(rq + 10 * 1.6) + 2;   // blur 10 = sigma 5 device px; ~3 sigma
        const c = document.createElement('canvas');
        c.width = c.height = half * 2;
        const g = c.getContext('2d');
        const off = c.width + 1000;
        g.shadowColor = `hsl(${hq},100%,60%)`;
        g.shadowBlur = 10;
        g.shadowOffsetX = off;
        g.beginPath(); g.arc(half - off, half, rq, 0, Math.PI * 2); g.fill();
        e = { cv: c, half };
        _emberGlows.set(k, e);
    }
    return e;
}

let _motifDarkVis = 0, _motifDarkT = 0;
function drawMotifDark() {
    const live = (phase === 'play' || phase === 'dead') && approachLeft <= 0;
    const want = live && sectorMotifAt(scrollX + PX).id === 'dark' ? 1 : 0;
    const dt = Math.min(Math.max(gtime - _motifDarkT, 0), 0.1);
    _motifDarkT = gtime;
    if (!live) { _motifDarkVis = 0; return; }
    _motifDarkVis = want > _motifDarkVis ? Math.min(want, _motifDarkVis + dt / MOTIF_DARK_EASE)
                                         : Math.max(want, _motifDarkVis - dt / MOTIF_DARK_EASE);
    if (_motifDarkVis <= 0.003) return;
    const e = _motifDarkVis * _motifDarkVis * (3 - 2 * _motifDarkVis);
    const cx = PX + W * 0.12, cy = py;
    // A soft layer (_softLayer) centred on the ship, tall enough to cover the screen from any
    // height, so following the ship moves it instead of repainting it; e rides globalAlpha.
    const ph = H + 60;
    _softLayer('motifDark', `${cx}`, -20, cy - ph, W + 40, ph * 2, 2, e, (g) => {
        const lx = cx + 20;
        const gr = g.createRadialGradient(lx, ph, W * MOTIF_DARK_R_IN, lx, ph, W * MOTIF_DARK_R_OUT);
        gr.addColorStop(0,    'rgba(0,0,0,0)');
        gr.addColorStop(MOTIF_DARK_MID_AT, `rgba(0,0,0,${MOTIF_DARK_ALPHA * MOTIF_DARK_MID})`);
        gr.addColorStop(1,    `rgba(0,0,0,${MOTIF_DARK_ALPHA})`);
        g.fillStyle = gr;
        g.fillRect(0, 0, W + 40, ph * 2);
    });
}

// Shield bubbles (drawWorld), one baked sprite per charge, drawn scaled by the pulse. Stroked
// live with shadowBlur, each ring made the GPU render its blur mask off-screen in the middle of
// a full frame: on a Redmi A5 (Mali, native app, 2026-12-02) one shield took a frozen scene
// from 33 to 67 ms. A sprite is a plain textured quad. The look is the same: the bubble fill,
// then the rim with its glow, both at the pulse's rest size; shadowBlur ignores the
// transform, so 10 here is the same 10 device px it was on the main canvas.
const _shieldSprites = [];
function _shieldBubbleSprite(i) {
    const r = PR * (2.0 + i * 0.7), rs = _RASTER_SCALE;
    const old = _shieldSprites[i];
    if (old && old.r === r && old.rs === rs) return old;
    const side = Math.ceil((r + 2 + 24 / rs) * 2 * rs);   // rim + glow, with room to spare
    const half = side / (2 * rs);
    const c = document.createElement('canvas');
    c.width = c.height = side;
    const g = c.getContext('2d');
    g.setTransform(rs, 0, 0, rs, half * rs, half * rs);
    g.beginPath();
    g.arc(0, 0, r, 0, Math.PI * 2);
    const grad = g.createRadialGradient(0, 0, r * 0.3, 0, 0, r);
    grad.addColorStop(0,    'rgba(200,110,255,0.04)');
    grad.addColorStop(0.75, 'rgba(190,80,255,0.09)');
    grad.addColorStop(1,    'rgba(185,60,255,0.28)');
    g.fillStyle = grad;
    g.fill();
    g.strokeStyle = `rgba(215,160,255,${Math.max(0.55 - i * 0.12, 0.22)})`;
    g.lineWidth   = 1.6;
    g.shadowColor = 'rgba(180,50,255,0.75)';
    g.shadowBlur  = 10;
    g.stroke();
    return (_shieldSprites[i] = { cv: c, r: r, rs: rs, half: half });
}

function drawWorld() {
    const ox = shake > 0 ? (Math.random()-0.5)*shake : 0;
    const oy = shake > 0 ? (Math.random()-0.5)*shake : 0;
    ctx.save();
    ctx.translate(ox, oy);

    const theme = getTheme();
    const dayRock = theme.wallBase;   // the day's own rock, before the drift/warp tints below
    // Approach (approach.js): the cave is drawn shifted right by the camera offset and clipped
    // to its own side of the screen; the city and the mountain fill the rest, further down.
    const _apx = approachCamX();
    if (_apx > 0) {
        ctx.save();
        const _clipL = _apx - APPROACH_LIP - APPROACH_BLEND;   // the cave's own void shows through the mouth
        ctx.beginPath(); ctx.rect(_clipL, -40, W + 80 - _clipL, H + 80); ctx.clip();
        ctx.translate(_apx, 0);
    }
    // Deep-run palette drift: nudge the wall / stalactite GLOW toward a cooler
    // deep tint the further in you get - "it looks different down here" fights
    // monotony even when the mechanics hold steady. Subtle, capped, and only the
    // accent glows move; the base rock colour and the daily identity are untouched.
    if (_deepVarietyOn && _prog2 > 1) {
        const d = Math.min((_prog2 - 1) * 0.10, 0.30);
        theme.wallBase = lerpClr(theme.wallBase, [92, 122, 208], d);
        theme.stalEdge = lerpClr(theme.stalEdge, [110, 140, 220], d * 0.8);
    }
    // Warp portal ("Sog", constants.js "Warp portal" doc): every hazard fades to a
    // ghostly, near-transparent version of itself for the same duration update.js
    // skips their collision - "phased out", not just invisible-but-still-solid.
    // The wall/stalactite glow drifts violet too, same technique as the deep-run
    // palette drift just above, triggered by a player state instead of a depth
    // threshold.
    const warpFade = warpTime > 0 ? 0.22 : 1.0;
    if (warpTime > 0) {
        theme.wallBase = lerpClr(theme.wallBase, [140, 95, 255], 0.34);
        theme.stalEdge = lerpClr(theme.stalEdge, [160, 115, 255], 0.30);
    }
    // Depth light (constants.js DEPTH_LIGHT_* doc). The title screen sits at the mouth.
    const depth = depthLightAt(phase === 'title' ? 0 : scrollX);
    const bgStr = rgb(lerpClr(theme.bg, dayRock, depth.lift));
    // backgroundColor, not the background shorthand: the shorthand resets
    // background-image too, which would blank out the web build's letterbox
    // starfield (tunl.html's body.web-bg) on every theme change. The lift only moves
    // during a sector step, so this still writes a few dozen times per run, not per frame.
    // Web-only exception (2026-09-14, on request): don't touch body at all here. The
    // letterbox is meant to read as a fixed black-with-stars page background, not a
    // day-tinted one - writing even the colour (image already left alone, per the
    // comment above) was overriding tunl.html's `body.web-bg{background-color:#000}`
    // with the lifted/day-rock colour the moment the title screen's own depth light
    // initialised, so the "pure black" fix never actually showed live. Apps are
    // unaffected (their letterbox, on tablets that get one, keeps following the lift).
    if (!isWeb() && bgStr !== _lastBgStr) { document.body.style.backgroundColor = bgStr; _lastBgStr = bgStr; }
    ctx.fillStyle = bgStr;
    ctx.fillRect(-20 - _apx, -20, W+40 + _apx, H+40);   // _apx: reaches back into the approach's mouth
    if (depth.mouth > 0.004) {
        // Behind the ship, off the left edge: hazards arrive from the right, and that side
        // stays dark. One gradient fill, no shadowBlur.
        // A soft layer (_softLayer): baked at full strength, depth.mouth rides globalAlpha;
        // the radius is held to whole px so the fade repaints it every few frames, not each.
        const mx = W * DEPTH_MOUTH_X, my = H * 0.5;
        const mc = lerpClr(DEPTH_MOUTH_WARM, dayRock, DEPTH_MOUTH_TINT);
        // Over the approach it needs to reach back only to the clip at the mouth (above), so
        // the camera's slide does not repaint it every frame.
        const x0 = -20 - Math.min(_apx, APPROACH_LIP + APPROACH_BLEND), lw = W + 20 - x0;
        const mr = Math.round(depth.mouthR - mx);
        _softLayer('mouth', `${x0},${mr},${rgb(mc)}`, x0, -20, lw, H+40, 4, depth.mouth, (g) => {
            const mg = g.createRadialGradient(mx - x0, my + 20, 0, mx - x0, my + 20, mr);
            for (const [o, a] of DEPTH_MOUTH_STOPS) mg.addColorStop(o, rgb(mc, a));
            g.fillStyle = mg;
            g.fillRect(0, 0, lw, H+40);
        });
    }

    // Wall arrays. topArr/botArr get a small cosmetic jag added on top of the
    // real boundsAt() curve (_wallJagged, below) so the rendered edge reads as
    // broken rock instead of a smooth mathematical wave -- collision uses
    // boundsAt()/boundsBase() directly (update.js/systems.js), never these
    // arrays, so the jag is purely visual.
    const topArr = [], botArr = [], xs = [];
    for (let sx = -RSTEP; sx <= W + RSTEP*2; sx += RSTEP) {
        const wx = scrollX + sx;
        const b = boundsAt(wx);
        xs.push(sx);
        // Clamped to WALL_EDGE_SLIVER (constants.js doc): an off-screen corridor edge
        // rests on the screen edge, where it is still lethal, in the same look.
        topArr.push(Math.max(WALL_EDGE_SLIVER,
            b.top + _wallJagged(wx, 0)));
        botArr.push(Math.min(H - WALL_EDGE_SLIVER,
            b.bot + _wallJagged(wx, 5000)));
    }
    const n = xs.length;

    // Precompute corridor edge extents for gradient anchors
    let topMax = topArr[0], botMin = botArr[0];
    for (let i = 1; i < n; i++) {
        if (topArr[i] > topMax) topMax = topArr[i];
        if (botArr[i] < botMin) botMin = botArr[i];
    }
    const edgeClrInner = lerpClr(theme.wall, theme.wallBase, 0.28);

    // Stalactite bodies - drawn BEFORE walls so the wall fill masks the base seam
    for (const s of stalactites) {
        const sx = s.wx - scrollX;
        if (sx < -70 || sx > W+70) continue;
        if (s.fade <= 0) continue;
        // Falling stalactite: translate the whole (wall-attached) draw down by the
        // drop offset, and cap the "base" at the rock's own top instead of the
        // off-screen canvas edge so it reads as a loose chunk, not a giant spike.
        const fallY = (s.falls && s.detached) ? stalFallY(s) : 0;
        // Loose (flagged, not yet dropped): shake it left/right, building as it
        // nears the detach point, so the player can spot which spikes will fall.
        // Cosmetic only -> time-indexed jitter is fine here.
        let wobX = 0;
        if (s.falls && !s.detached) {
            const range = W - PX - FALL_LEAD;
            const wobT  = range > 0 ? Math.max(0, Math.min(1, 1 - (sx - PX - FALL_LEAD) / range)) : 1;
            wobX = Math.sin(gtime * 27 + s.wx * 0.05) * lerp(0.7, 3.6, wobT);
        }
        // Crystal cluster (constants.js CRYSTAL_* doc). Flip CRYSTAL_STALS to
        // false and the smooth 1.0 cone below runs again, unchanged.
        if (CRYSTAL_STALS) {
            if (s.fade < 1.0 || warpFade < 1.0) ctx.globalAlpha = s.fade * warpFade;
            drawCrystalSpike(s, sx, wobX, fallY, theme);
            if (s.fade < 1.0 || warpFade < 1.0) ctx.globalAlpha = 1.0;
            continue;
        }
        if (fallY || wobX) { ctx.save(); ctx.translate(wobX, fallY); }
        if (s.fade < 1.0 || warpFade < 1.0) ctx.globalAlpha = s.fade * warpFade;
        const b = boundsAt(s.wx), hw = s.width / 2;
        const len = s.length;
        const dir = s.isTop ? 1 : -1;
        const hw_base = hw;
        const bLwall = s.isTop ? boundsAt(s.wx - hw_base).top : boundsAt(s.wx - hw_base).bot;
        const bRwall = s.isTop ? boundsAt(s.wx + hw_base).top : boundsAt(s.wx + hw_base).bot;
        const tipY = s.isTop ? b.top + len : b.bot - len;
        const canvasBase = fallY ? Math.min(bLwall, bRwall) - 3
                         : s.isTop ? -10 : H + 10;
        const gradY0 = s.isTop ? Math.min(bLwall, bRwall) : Math.max(bLwall, bRwall);

        // Gradient: dark at root, warmer mid-body, bright at tip
        const stalMidClr = lerpClr(theme.stal, theme.stalEdge, 0.18);
        const stalTipClr = lerpClr(theme.stal, theme.stalEdge, 0.58);
        let stalGrd;
        if (s.isTop) {
            stalGrd = ctx.createLinearGradient(sx, gradY0, sx, tipY);
            stalGrd.addColorStop(0,    rgb(theme.stal));
            stalGrd.addColorStop(0.50, rgb(stalMidClr));
            stalGrd.addColorStop(1,    rgb(stalTipClr));
        } else {
            stalGrd = ctx.createLinearGradient(sx, tipY, sx, gradY0);
            stalGrd.addColorStop(0,    rgb(stalTipClr));
            stalGrd.addColorStop(0.50, rgb(stalMidClr));
            stalGrd.addColorStop(1,    rgb(theme.stal));
        }

        // Jagged silhouette, shared by the fill and the edge-glow stroke below
        // so they can't drift apart (see _stalOutline's doc comment).
        const outline = _stalOutline(sx, hw, hw_base, len, dir, tipY, bLwall, bRwall, s.wx);
        const traceStal = () => {
            ctx.moveTo(sx - hw_base, canvasBase);
            ctx.lineTo(sx + hw_base, canvasBase);
            for (const p of outline) ctx.lineTo(p.x, p.y);
            ctx.lineTo(sx - hw_base, canvasBase);
            ctx.closePath();
        };

        // Base fill
        ctx.beginPath(); traceStal();
        ctx.fillStyle = stalGrd;
        ctx.fill();

        // Same stone-speckle texture as the walls -- reads as the same rock,
        // not a differently-treated obstacle.
        ctx.save();
        ctx.beginPath(); traceStal();
        ctx.clip();
        _paintStonePattern(scrollX);
        ctx.restore();

        // Inner glow: clip to shape, paint radial spot for mineral depth/luminescence
        ctx.save();
        ctx.beginPath(); traceStal();
        ctx.clip();
        const igCY = gradY0 + dir * len * 0.40;
        const igGrd = ctx.createRadialGradient(sx - hw*0.10, igCY, 0, sx, gradY0 + dir*len*0.12, hw * 1.15);
        igGrd.addColorStop(0,   rgb(lerpClr(theme.stalEdge, [255,255,255], 0.25), 0.30));
        igGrd.addColorStop(0.5, rgb(theme.stalEdge, 0.07));
        igGrd.addColorStop(1,   'rgba(0,0,0,0)');
        ctx.fillStyle = igGrd;
        const gy0 = Math.min(canvasBase, tipY) - 5, gy1 = Math.max(canvasBase, tipY) + 5;
        ctx.fillRect(sx - hw*1.3, gy0, hw*2.6, gy1 - gy0);
        ctx.restore();

        // Edge glow with soft shadow halo - same outline array, reversed
        // (base_L -> tip -> base_R instead of base_R -> tip -> base_L)
        ctx.shadowBlur  = 11;
        ctx.shadowColor = rgb(theme.stalEdge, 0.48);
        ctx.beginPath();
        const rev = outline.slice().reverse();
        ctx.moveTo(rev[0].x, rev[0].y);
        for (let i = 1; i < rev.length; i++) ctx.lineTo(rev[i].x, rev[i].y);
        ctx.strokeStyle = rgb(theme.stalEdge, 0.78);
        ctx.lineWidth   = 1.5;
        ctx.lineCap = 'butt';
        ctx.stroke();
        ctx.shadowBlur = 0;
        ctx.lineCap = 'round';

        // Specular streak: bright reflection line left of center
        const hlA   = gradY0 + dir * len * 0.07;
        const hlB   = gradY0 + dir * len * 0.76;
        const hlClr = lerpClr(theme.stalEdge, [255,255,255], 0.38);
        const hlGrd = ctx.createLinearGradient(sx, hlA, sx, hlB);
        hlGrd.addColorStop(0,    rgb(hlClr, 0));
        hlGrd.addColorStop(0.18, rgb(hlClr, 0.50));
        hlGrd.addColorStop(0.60, rgb(hlClr, 0.25));
        hlGrd.addColorStop(1,    rgb(hlClr, 0));
        ctx.beginPath();
        ctx.moveTo(sx - hw * 0.07, hlA);
        ctx.lineTo(sx - hw * 0.04, hlB);
        ctx.strokeStyle = hlGrd;
        ctx.lineWidth = 2.5;
        ctx.stroke();

        if (s.fade < 1.0 || warpFade < 1.0) ctx.globalAlpha = 1.0;
        if (fallY || wobX) ctx.restore();
    }

    // Top wall - dark at canvas top, accent-tinted at corridor edge
    const traceTopWall = () => {
        ctx.beginPath();
        ctx.moveTo(xs[0], -2);
        for (let i = 0; i < n; i++) ctx.lineTo(xs[i], topArr[i]);
        ctx.lineTo(xs[n-1], -2);
        ctx.closePath();
    };
    // Bottom wall - accent-tinted at corridor edge, dark at canvas bottom
    const traceBotWall = () => {
        ctx.beginPath();
        ctx.moveTo(xs[0], H+2);
        for (let i = 0; i < n; i++) ctx.lineTo(xs[i], botArr[i]);
        ctx.lineTo(xs[n-1], H+2);
        ctx.closePath();
    };
    // Both walls at one opacity. (A function from when the safe opening zone painted a
    // translucent soft-wall pass too; walls are lethal from the tunnel entry since 2026-09-19.)
    const paintWalls = (alpha) => {
        ctx.save();
        ctx.globalAlpha = alpha;
        traceTopWall();
        const topGrd = ctx.createLinearGradient(0, -2, 0, topMax);
        topGrd.addColorStop(0,    rgb(theme.wall));
        topGrd.addColorStop(0.72, rgb(theme.wall));
        topGrd.addColorStop(1,    rgb(edgeClrInner));
        ctx.fillStyle = topGrd;
        ctx.fill();
        ctx.save();
        traceTopWall();
        ctx.clip();
        _paintStonePattern(scrollX, 0.5 * alpha, [xs[0], -2, xs[n-1], topMax]);
        ctx.restore();

        traceBotWall();
        const botGrd = ctx.createLinearGradient(0, botMin, 0, H+2);
        botGrd.addColorStop(0,    rgb(edgeClrInner));
        botGrd.addColorStop(0.28, rgb(theme.wall));
        botGrd.addColorStop(1,    rgb(theme.wall));
        ctx.fillStyle = botGrd;
        ctx.fill();
        ctx.save();
        traceBotWall();
        ctx.clip();
        _paintStonePattern(scrollX, 0.5 * alpha, [xs[0], botMin, xs[n-1], H + 2]);
        ctx.restore();
        ctx.restore();
    };
    paintWalls(1);

    // Bullets
    drawBullets();

    // Wall edge glow - shifts from theme base -> cyan when bonus is active
    const bonusT  = Math.min(gapBonusVisual / gapBonusMax(), 1);
    const wb      = theme.wallBase;
    const edgeR   = Math.round(lerp(wb[0],  40, bonusT));
    const edgeG   = Math.round(lerp(wb[1], 210, bonusT));
    const edgeB   = Math.round(lerp(wb[2], 255, bonusT));
    const edgeClr = `rgba(${edgeR},${edgeG},${edgeB},0.55)`;

    // Precompute which columns sit under a stalactite. Same test as before
    // (Math.abs(wx - s.wx) <= s.width/2 - RSTEP), just walked once per
    // stalactite over its own span instead of once per column over the full
    // stalactite list -- avoids an O(columns x stalactites) scan every frame.
    const topBlocked = new Uint8Array(n);
    const botBlocked = new Uint8Array(n);
    for (const s of stalactites) {
        const half = s.width / 2 - RSTEP;
        if (half < 0) continue;
        const loI = Math.max(0, Math.ceil((s.wx - half - scrollX - xs[0]) / RSTEP));
        const hiI = Math.min(n - 1, Math.floor((s.wx + half - scrollX - xs[0]) / RSTEP));
        if (loI > hiI) continue;
        const arr = s.isTop ? topBlocked : botBlocked;
        for (let i = loI; i <= hiI; i++) arr[i] = 1;
    }

    const strokeEdges = (style, width) => {
        ctx.strokeStyle = style; ctx.lineWidth = width;
        for (const [arr, blocked] of [[topArr, topBlocked], [botArr, botBlocked]]) {
            let brk = true;
            ctx.beginPath();
            for (let i = 0; i < n; i++) {
                if (blocked[i]) { brk = true; continue; }
                if (brk) { ctx.moveTo(xs[i], arr[i]); brk = false; }
                else      ctx.lineTo(xs[i], arr[i]);
            }
            ctx.stroke();
        }
    };
    strokeEdges(edgeClr, 2);
    drawMotifDark();

    // Death markers - rings etched into the wall at each death spot. y is resolved
    // live from the current corridor so the ring swings with the wave and stays stuck
    // to the wall edge as gapBonus widens/narrows it (see deathMarkers in state.js).
    for (const m of deathMarkers) {
        const sx = m.wx - scrollX;
        if (sx < -80 || sx > W + 80) continue;
        const mb = boundsAt(m.wx);
        const my = m.side === 'mid' ? (mb.top + mb.bot) / 2
                 : m.side === 'top' ? mb.top : mb.bot;
        const mr = PR * 1.55;
        // Glow stamped (_ringGlowStamp), ring live: a beginner's markers bunch up in the
        // first sectors, each a blurred stroke (Redmi A5, native app, 2026-12-03).
        _ringGlowStamp('deathMarker', sx, my, mr, 1.8, 'rgba(255,55,55,0.48)', 'rgba(255,30,30,0.55)', 6, 1);
        ctx.beginPath();
        ctx.arc(sx, my, mr, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(255,55,55,0.48)';
        ctx.lineWidth   = 1.8;
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(sx, my, 1.8, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(255,80,80,0.50)';
        ctx.fill();
    }

    // Best-run marker - gold ring showing where the all-time best ended
    if (bestMarker) {
        const sx = bestMarker.wx - scrollX;
        if (sx >= -80 && sx <= W + 80) {
            const bmb = boundsAt(bestMarker.wx);
            const by  = bestMarker.side === 'mid' ? (bmb.top + bmb.bot) / 2
                      : bestMarker.side === 'top' ? bmb.top : bmb.bot;
            const pulse = 0.7 + 0.3 * Math.sin(gtime * 3.5);
            const mr    = PR * 1.9;
            // Glow stamped (_ringGlowStamp) at pulse * pulse, as the live shadow took the pulse
            // from its colour and the stroke; the ring stays live. ~12 ms a frame on a Redmi A5
            // while the marker was on screen (native app, 2026-12-03).
            _ringGlowStamp('bestMarker', sx, by, mr, 2.2, 'rgba(255,215,0,0.75)', 'rgba(255,190,0,0.85)', 10, pulse * pulse);
            ctx.beginPath();
            ctx.arc(sx, by, mr, 0, Math.PI * 2);
            ctx.strokeStyle = `rgba(255,215,0,${0.75 * pulse})`;
            ctx.lineWidth   = 2.2;
            ctx.stroke();
            // Star center
            ctx.beginPath();
            ctx.arc(sx, by, 2.4, 0, Math.PI * 2);
            ctx.fillStyle = `rgba(255,230,80,${0.90 * pulse})`;
            ctx.fill();
        }
    }

    // Warp speed streaks: white horizontal lines sweeping the whole tunnel while a
    // warp is live, alpha riding warpScrollFactor() so they swell with the surge and
    // thin out over the recovery glide. Purely cosmetic and stateless - positions
    // come from scrollX plus a per-streak hash (_rockHash), re-rolled each time a
    // streak wraps, so no rng() draw and no per-frame array to maintain.
    if (warpTime > 0 && warpMult > 1) {
        const wa = Math.max(0, Math.min(1, (warpScrollFactor() - 1) / (warpMult - 1)));
        if (wa > 0.02) {
            ctx.fillStyle = `rgba(228,222,255,${0.35 * wa})`;
            const lw = Math.max(1, H * 0.0028);
            for (let i = 0; i < WARP_STREAKS; i++) {
                const len  = W * (0.045 + 0.08 * (0.5 + 0.5 * _rockHash(i * 3.1 + 0.7)));
                const span = W + len;
                const u    = scrollX * 2.5 + (0.5 + 0.5 * _rockHash(i * 5.3 + 1.9)) * span;
                const lap  = Math.floor(u / span);
                const x    = W - (u - lap * span);
                const y    = H * (0.09 + 0.82 * (0.5 + 0.5 * _rockHash(i * 7.7 + lap * 13.1)));
                ctx.fillRect(x, y, len, lw);
            }
        }
    }

    // Warp portal - reward set-piece (constants.js "Warp portal" doc), never a
    // hazard. A tall hoop seen in slight perspective (design pass 2026-09-13,
    // "Reif"; replaced the flat counter-rotating ovals, which read as a disc you
    // fly OVER). Split into two passes so the ship visibly threads it: this pass
    // draws the glow, the flow lines through the aperture and the far half of the
    // band BEHIND the ship; drawPortalFront() draws the near half after the player.
    // The band's height is the hit window itself (update.js portalHitTol), so the
    // picture and the collision agree - the old oval was drawn at half that height.
    // No shadowBlur: wide soft strokes instead, same rule as drawShip.
    for (const p of portals) {
        const sx = p.wx - scrollX;
        if (sx < -p.r * 2 || sx > W + p.r * 2) continue;
        if (p.used && p.usedFade <= 0) continue;
        const pAlpha = p.used ? p.usedFade : 1;
        ctx.save();
        ctx.globalAlpha = pAlpha;
        ctx.translate(sx, p.y);
        const glowR = p.r * 1.3;
        const pgrd = ctx.createRadialGradient(0, 0, 0, 0, 0, glowR);
        pgrd.addColorStop(0, 'rgba(140,115,255,0.20)');
        pgrd.addColorStop(1, 'rgba(140,115,255,0)');
        ctx.beginPath();
        ctx.ellipse(0, 0, p.r * 0.9, glowR, 0, 0, Math.PI * 2);
        ctx.fillStyle = pgrd;
        ctx.fill();
        // Flow lines pulled through the opening in flight direction, pinched toward
        // the centre as they pass the band - the "Sog" in motion.
        ctx.lineWidth = Math.max(1, p.r * 0.022);
        for (let k = 0; k < 9; k++) {
            const yy  = (k / 8 - 0.5) * p.r * 1.5;
            const ph  = (gtime * 1.4 + k * 0.37) % 1;
            const x0  = -p.r * 1.6 + ph * p.r * 2.6;
            const len = p.r * 0.5 * (1 - Math.abs(yy) / (p.r * 0.9));
            const pinch = x => 0.35 + 0.65 * Math.min(1, Math.abs(x) / p.r);
            ctx.beginPath();
            ctx.moveTo(x0, yy * pinch(x0));
            ctx.lineTo(x0 + len, yy * pinch(x0 + len));
            ctx.strokeStyle = `rgba(198,180,240,${0.35 * Math.sin(ph * Math.PI)})`;
            ctx.stroke();
        }
        ctx.restore();
        _portalBand(p, sx, pAlpha, false);
    }

    // Boulders - rock islands, same stone treatment as the walls/stalactites. The path
    // is the exact polygon systems.js boulderHit collides against.
    const islandPath = (bo, sx) => {
        ctx.beginPath();
        for (let i = 0; i <= BOULDER_PROF_N; i++) ctx.lineTo(sx + BOULDER_U[i] * bo.hl, bo.y - bo.up[i]);
        for (let i = BOULDER_PROF_N - 1; i > 0; i--) ctx.lineTo(sx + BOULDER_U[i] * bo.hl, bo.y + bo.dn[i]);
        ctx.closePath();
    };
    for (const bo of boulders) {
        const sx = bo.wx - scrollX;
        if (sx < -bo.hl - 30 || sx > W + bo.hl + 30) continue;
        ctx.save();
        ctx.globalAlpha = warpFade;   // ghosted while phased through (constants.js "Warp portal" doc)
        // Lit from above like the ship: light top face, dark underside.
        const bgrd = ctx.createLinearGradient(0, bo.y - bo.upMax, 0, bo.y + bo.dnMax);
        bgrd.addColorStop(0,    rgb(lerpClr(theme.stal, theme.stalEdge, 0.35)));
        bgrd.addColorStop(0.55, rgb(theme.stal));
        bgrd.addColorStop(1,    rgb(lerpClr(theme.stal, [0, 0, 0], 0.4)));
        ctx.save();
        islandPath(bo, sx);
        ctx.fillStyle = bgrd;
        ctx.fill();
        ctx.clip();
        _paintStonePattern(scrollX, 0.5, [sx - bo.hl - 2, bo.y - bo.upMax - 2, sx + bo.hl + 2, bo.y + bo.dnMax + 2]);
        ctx.restore();
        // Rim glow as a glow stamp (_glowStamp), the crisp rim live on top of it.
        const rimClr = rgb(theme.stalEdge, 0.7), glowClr = rgb(theme.stalEdge, 0.5);
        _glowStamp(`boulder|${bo.wx}|${rimClr}|${glowClr}`, sx, bo.y, -bo.hl - 2, -bo.upMax - 2, bo.hl + 2, bo.dnMax + 2, 12 * 2, (g) => {
            const sh = g === ctx ? 0 : g.canvas.width + 1000;
            g.beginPath();
            for (let i = 0; i <= BOULDER_PROF_N; i++) g.lineTo(BOULDER_U[i] * bo.hl, -bo.up[i]);
            for (let i = BOULDER_PROF_N - 1; i > 0; i--) g.lineTo(BOULDER_U[i] * bo.hl, bo.dn[i]);
            g.closePath();
            g.lineJoin    = 'round';
            g.shadowColor = glowClr;
            g.shadowBlur  = 12;
            g.shadowOffsetX = sh;
            g.strokeStyle = rimClr;
            g.lineWidth   = 2;
            g.stroke();
            g.shadowBlur = 0; g.shadowOffsetX = 0;
        });
        islandPath(bo, sx);
        ctx.lineJoin    = 'round';
        ctx.strokeStyle = rimClr;
        ctx.lineWidth   = 2;
        ctx.stroke();
        // Faint highlight along the upper face
        ctx.beginPath();
        for (let i = 2; i <= BOULDER_PROF_N - 2; i++) ctx.lineTo(sx + BOULDER_U[i] * bo.hl, bo.y - bo.up[i] + 2.5);
        ctx.strokeStyle = 'rgba(255,255,255,0.14)';
        ctx.lineWidth   = 1.5;
        ctx.stroke();
        // Laser burn (systems.js updateLaser, constants.js LASER_BURN_SEC): from the first
        // touch the rock glows ruby, spreading from a white-hot spot where the beam caught
        // it, until it bursts.
        if (bo.burn !== undefined) {
            const heat = Math.min(1, bo.burn / LASER_BURN_SEC);
            ctx.globalCompositeOperation = 'lighter';
            islandPath(bo, sx);
            ctx.fillStyle = coinTone('laser', 0, Math.round((0.25 + 0.45 * heat) * 10) / 10);
            ctx.fill();
            ctx.save(); islandPath(bo, sx); ctx.clip();
            const hx = bo.burnWx - scrollX, R = bo.r * (0.8 + 2.2 * heat);
            const rg = ctx.createRadialGradient(hx, bo.burnY, 0, hx, bo.burnY, R);
            rg.addColorStop(0, 'rgba(255,245,230,0.9)');
            rg.addColorStop(0.35, coinTone('laser', 0.25, 0.7));
            rg.addColorStop(1, coinTone('laser', 0, 0));
            ctx.fillStyle = rg; ctx.fillRect(hx - R, bo.burnY - R, R * 2, R * 2);
            ctx.restore();
            ctx.globalCompositeOperation = 'source-over';
        }
        ctx.restore();
    }

    // Mines
    for (const m of mines) {
        const sx = m.wx - scrollX;
        if (sx < -60 || sx > W + 60) continue;
        ctx.save();
        ctx.globalAlpha = warpFade;   // ghosted while phased through (constants.js "Warp portal" doc)
        const my = m.baseY + m.bobAmp * Math.sin(gtime * 1.8 + m.phase);
        const pulse = 0.85 + 0.15 * Math.sin(gtime * 4.5 + m.phase);

        // Outer danger glow
        const mgrd = ctx.createRadialGradient(sx, my, 0, sx, my, MINE_R * 2.8 * pulse);
        mgrd.addColorStop(0,   'rgba(255,40,20,0.22)');
        mgrd.addColorStop(0.5, 'rgba(255,20,10,0.08)');
        mgrd.addColorStop(1,   'transparent');
        ctx.beginPath();
        ctx.arc(sx, my, MINE_R * 2.8 * pulse, 0, Math.PI * 2);
        ctx.fillStyle = mgrd;
        ctx.fill();

        // Spikes (8 directions) - all share one style, so drawn as a single
        // multi-segment path + one stroke() instead of 8 separate strokes
        ctx.strokeStyle = 'rgba(200,60,40,0.80)';
        ctx.lineWidth   = 1.4;
        ctx.beginPath();
        for (let i = 0; i < 8; i++) {
            const a = (i / 8) * Math.PI * 2;
            ctx.moveTo(sx + Math.cos(a) * MINE_R * 0.85, my + Math.sin(a) * MINE_R * 0.85);
            ctx.lineTo(sx + Math.cos(a) * (MINE_R * 1.65), my + Math.sin(a) * (MINE_R * 1.65));
        }
        ctx.stroke();

        // Body
        ctx.beginPath();
        ctx.arc(sx, my, MINE_R, 0, Math.PI * 2);
        ctx.fillStyle   = '#1a0808';
        ctx.shadowColor = `rgba(255,50,20,${0.70 + 0.25 * pulse})`;
        ctx.shadowBlur  = 14;
        ctx.fill();
        ctx.shadowBlur  = 0;
        ctx.strokeStyle = 'rgba(200,60,40,0.70)';
        ctx.lineWidth   = 1.5;
        ctx.stroke();

        // Hot core highlight
        const core = ctx.createRadialGradient(sx - MINE_R*0.22, my - MINE_R*0.22, 0, sx, my, MINE_R * 0.65);
        core.addColorStop(0,   `rgba(255,160,80,${0.55 * pulse})`);
        core.addColorStop(1,   'transparent');
        ctx.beginPath();
        ctx.arc(sx, my, MINE_R, 0, Math.PI * 2);
        ctx.fillStyle = core;
        ctx.fill();
        ctx.restore();
    }

    // Cannons - military artillery bolted to the wall: gunmetal carriage + barrel,
    // dimmed once spent (fired) so a glance tells whether one still has its shot
    // coming. Fires the exact same projectile sprite as the player's own bullets
    // (drawProjectile, systems.js) so its shots read as literal enemy fire.
    for (const c of cannons) {
        const sx = c.wx - scrollX;
        if (sx < -60 || sx > W + 60) continue;
        const b     = boundsAt(c.wx);
        const wallY = c.isTop ? b.top : b.bot;
        const dir   = c.isTop ? 1 : -1;
        const barrelLen = CANNON_R * CANNON_BARREL_LEN, barrelW = CANNON_R * 0.60;
        ctx.save();
        ctx.globalAlpha = (c.fired ? 0.45 : 1.0) * warpFade;   // ghosted while phased through
        ctx.translate(sx, wallY);

        // Barrel, aimed along the shell's WORLD velocity - the tunnel frame the gun is
        // bolted into, so muzzle, shell nose and exit line share one axis (systems.js
        // updateCannonShots explains why the screen velocity looked broadside). The real
        // vector is stored on the cannon when it fires; before that, aim at the mid-span
        // shot it is about to take (rngCannon() only swings the span a little).
        const spanNom = (b.bot - b.top) * 0.725 * dir;
        const vxNom   = scrollSpd() - CANNON_FIRE_LEAD / CANNON_SHOT_TRAVEL;
        const vyNom   = spanNom / CANNON_SHOT_TRAVEL;
        const lenNom  = Math.hypot(vxNom, vyNom);
        const aimUX = c.aimUX !== undefined ? c.aimUX : vxNom / lenNom;
        const aimUY = c.aimUY !== undefined ? c.aimUY : vyNom / lenNom;
        // The barrel is drawn along local +y scaled by dir, so rotate by the angle that
        // maps (0, dir) onto the aim vector.
        ctx.save();
        ctx.rotate(Math.atan2(-aimUX * dir, aimUY * dir));
        const barrelGrd = ctx.createLinearGradient(-barrelW/2, 0, barrelW/2, 0);
        barrelGrd.addColorStop(0,   '#18181a');
        barrelGrd.addColorStop(0.5, '#5c5c62');
        barrelGrd.addColorStop(1,   '#18181a');
        ctx.fillStyle = barrelGrd;
        ctx.fillRect(-barrelW/2, 0, barrelW, dir * barrelLen);
        // Muzzle brake at the tip
        ctx.fillStyle = '#0d0d0f';
        ctx.fillRect(-barrelW*0.72, dir*barrelLen*0.84, barrelW*1.44, dir*barrelLen*0.16);
        // Hazard stripe partway down the barrel
        ctx.fillStyle = 'rgba(255,140,0,0.85)';
        ctx.fillRect(-barrelW/2, dir*barrelLen*0.52, barrelW, dir*barrelLen*0.09);
        ctx.restore();

        // Base carriage bolted flush to the wall
        ctx.beginPath();
        ctx.moveTo(-CANNON_R*1.1, 0);
        ctx.lineTo(CANNON_R*1.1, 0);
        ctx.lineTo(CANNON_R*0.72, dir*CANNON_R*0.85);
        ctx.lineTo(-CANNON_R*0.72, dir*CANNON_R*0.85);
        ctx.closePath();
        const baseGrd = ctx.createLinearGradient(0, 0, 0, dir*CANNON_R*0.85);
        baseGrd.addColorStop(0, '#4a4a50');
        baseGrd.addColorStop(1, '#1a1a1c');
        ctx.fillStyle   = baseGrd;
        ctx.shadowColor = 'rgba(255,140,0,0.35)';
        ctx.shadowBlur  = 6;
        ctx.fill();
        ctx.shadowBlur  = 0;
        ctx.strokeStyle = 'rgba(255,160,40,0.45)';
        ctx.lineWidth   = 1.2;
        ctx.stroke();

        // Turret pivot housing
        ctx.beginPath();
        ctx.arc(0, 0, CANNON_R * 0.44, 0, Math.PI * 2);
        ctx.fillStyle   = '#333338';
        ctx.fill();
        ctx.strokeStyle = 'rgba(255,150,40,0.5)';
        ctx.lineWidth   = 1;
        ctx.stroke();

        ctx.restore();
    }

    // Cannon shots - fired diagonal projectiles, same sprite as the player's bullets
    for (const s of cannonShots) {
        const sx = s.wx - scrollX;
        if (sx < -20 || sx > W + 20) continue;
        ctx.save();
        ctx.globalAlpha = warpFade;   // ghosted while phased through
        // World velocity, same frame as the barrel (see the cannon block above).
        drawProjectile(sx, s.y, Math.atan2(s.vy, s.vx));
        ctx.restore();
    }

    // Ambient motes - subtle dust drifting through the tunnel
    const [mr, mg, mb] = theme.wallBase;
    for (const p of ambParts) {
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(${mr},${mg},${mb},${p.a})`;
        ctx.fill();
    }

    // The dashed in-tunnel "PB" line that used to live here was removed 2026-09-01: it
    // was drawn at bestSX (the previous best run's death *distance*) and its flash was
    // timed to the ship reaching that x position, but pbPassed (update.js) now fires on
    // score overtaking `best`, not on distance -- a coin-heavy run can cross that score
    // threshold before physically reaching bestSX, which left the line's flash
    // desynced from the line itself. The all-time-record beat now reads the same way
    // onFire's daily-best beat always has: notif + sfx + gold ring pop only, no line
    // (see the "PB-crossing pop" block below). bestMarker (above) still shows the old
    // best run's exact death spot as a passive ring -- that's a historical fact, not an
    // event trigger, so it's unaffected.

    // Coins (regular + chicane guaranteed)
    for (const arr of [coins, chicaneCoins]) for (const coin of arr) {
        if (coin.collected || coin.fade <= 0) continue;
        const sx = coin.wx - scrollX;
        if (sx < -50 || sx > W+50) continue;

        ctx.globalAlpha = coin.fade;

        drawCoin(sx, coin.y, coin.type, coin.wx);
        ctx.globalAlpha = 1;
    }
    drawRepairKits();

    if (_apx > 0) {
        ctx.restore();
        drawApproachScene(theme, dayRock);
    }

    // Proximity danger flash - not over the approach's city (approach.js), where there is
    // no cave wall to warn about. Also off while a warp or hit-grace window is live: update.js only clamps the ship
    // against the wall then, so a red wash would warn about a wall that cannot kill.
    // Measured against the LETHAL edge, which is the screen edge wherever the corridor
    // runs off-canvas (constants.js WALL_EDGE_SLIVER doc), not the invisible boundsAt().
    if (phase === 'play' && approachLeft <= 0 && warpTime <= 0 && invulnT <= 0 && wallGraceT <= 0) {
        const b       = boundsAt(scrollX + PX);
        const minDist = Math.min(py - PR - Math.max(b.top, 0), Math.min(b.bot, H) - (py + PR));
        const safe    = (_halfGap + gapBonusVisual) * 0.35;
        const danger  = Math.max(0, 1 - minDist / safe);
        if (danger > 0) {
            ctx.fillStyle = `rgba(255,20,20,${danger*0.22})`;
            ctx.fillRect(-20,-20,W+40,H+40);
        }
    }
    // Laser beam (systems.js updateLaser), under the ship, over rock and coins.
    if (phase === 'play' && laserTime > 0) drawLaserBeam();

    // Thruster particle trail (drawn before player so it appears behind). On-fire embers
    // (update.js, tagged `fire`) get a shadowBlur glow the plain thrust burst doesn't --
    // they're meant to read as flame, not just colored exhaust, so they need actual light
    // spilling onto the dark tunnel around them, not just a saturated fill.
    // The glow comes from a baked sprite (_emberGlow), drawn at the alpha the live shadow
    // had; the ember itself stays a live fill. Thirty-odd blurred embers a frame cost a Redmi
    // A5 ~1 ms of every ON FIRE frame (native app, 2026-12-03; the cones below cost far more).
    const mEm = ctx.getTransform(), emSprite = mEm.b === 0 && mEm.c === 0 && mEm.a > 0 && mEm.a === mEm.d;
    for (const p of thrustParts) {
        const a = Math.max(p.life, 0);
        const blue = p.h > 150;
        const rr = Math.max(p.r * p.life, 0.4);
        if (p.fire) {
            if (emSprite) {
                // A shadow's alpha is the shape's times the shadow colour's: a * a.
                const e = _emberGlow(p.h, rr * mEm.a);
                ctx.save();
                ctx.setTransform(1, 0, 0, 1, 0, 0);
                ctx.globalAlpha *= a * a;
                ctx.imageSmoothingEnabled = false;
                ctx.drawImage(e.cv, Math.round(mEm.a * p.x + mEm.e) - e.half, Math.round(mEm.d * p.y + mEm.f) - e.half);
                ctx.restore();
            } else {
                ctx.shadowColor = `hsla(${p.h},100%,60%,${a})`;
                ctx.shadowBlur  = 10;
            }
        }
        ctx.beginPath();
        ctx.arc(p.x, p.y, rr, 0, Math.PI * 2);
        ctx.fillStyle = `hsla(${p.h},100%,${blue ? 68 : 84}%,${a})`;
        ctx.fill();
        if (p.fire) ctx.shadowBlur = 0;
    }

    // Speed lines - horizontal streaks driven by vertical velocity OR scroll speed
    if (phase === 'play') {
        // 300 floor is quoted at _H_REF like the physics constants (constants.js), so
        // the streaks start at the same relative vy on every screen, not the same absolute.
        const vyFloor   = 300 * _FEEL_SCALE;
        const vyFrac    = Math.max(0, (Math.abs(vy) - vyFloor) / (MAX_VY - vyFloor));
        const actualSpd = scrollSpd() * slowScrollFactor() * warpScrollFactor();
        const normSpd   = actualSpd * 600 / W;
        const spdFrac   = Math.max(0, (normSpd - 380) / (560 - 380));
        const speedFrac = Math.max(vyFrac, spdFrac);
        if (speedFrac > 0.05) {
            const sk = SKINS[activeSkin] || SKINS[0];
            const [sr, sg, sb] = sk.shadow;
            const maxLen = W * 0.20 * speedFrac;
            for (let i = 0; i < 6; i++) {
                const yOff     = (i - 2.5) * PR * 0.85;
                const distFrac = Math.abs(yOff) / (PR * 2.5);
                const len      = maxLen * (1 - distFrac * 0.45);
                const alpha    = speedFrac * (0.40 - distFrac * 0.28);
                if (alpha < 0.02 || len < 1) continue;
                ctx.beginPath();
                ctx.moveTo(PX - PR * 1.1, py + yOff);
                ctx.lineTo(PX - PR * 1.1 - len, py + yOff);
                ctx.strokeStyle = `rgba(${sr},${sg},${sb},${alpha})`;
                ctx.lineWidth   = Math.max(0.5, 1.8 - distFrac * 1.1);
                ctx.lineCap     = 'round';
                ctx.stroke();
            }
            ctx.lineCap = 'butt';
        }
    }

    // Frenzy star (constants.js FRENZY_WASH_* doc): the ship's light washes in from the LEFT
    // edge only, pulsing in 16ths of the track - light behind the ship, never ahead, where
    // the hazards come from. Under the trail and the ship, like the Zeitblase's wash.
    if (phase === 'play' && frenzyTime > 0) {
        const [fr, fg, fb] = (SKINS[activeSkin] || SKINS[0]).shadow;
        const a = FRENZY_WASH_ALPHA * (0.75 + 0.25 * Math.sin(gtime * FRENZY_TREM_HZ * Math.PI * 2)) * _frenzyFlicker()
                * Math.min(1, (gtime - frenzyStartT) / 0.15);
        const washW = W * FRENZY_WASH_FRAC;
        // A soft layer (_softLayer): baked at full strength, the pulse rides globalAlpha.
        _softLayer('frenzyWash', `${fr},${fg},${fb}`, 0, 0, washW, H, 2, a, (g) => {
            const wg = g.createLinearGradient(0, 0, washW, 0);
            wg.addColorStop(0, `rgba(${fr},${fg},${fb},1)`);
            wg.addColorStop(0.35, `rgba(${fr},${fg},${fb},0.4)`);
            wg.addColorStop(1, `rgba(${fr},${fg},${fb},0)`);
            g.fillStyle = wg;
            g.fillRect(0, 0, washW, H);
        });
    }

    // Blue-coin "Zeitblase" (constants.js SLOW_FX doc): a cool wash behind the ship, thin
    // time ripples around it, and a one-shot double ring on pickup. Drawn under the trail
    // and the ship. All of it rides slowFxVis, so it fades with the glide back to full speed.
    if (phase === 'play' && (slowFxVis > 0.02 || slowFxPulseT >= 0)) {
        const [fr, fg, fb] = SLOW_FX_RGB;
        if (slowFxVis > 0.02) {
            const washW = W * SLOW_WASH_FRAC;
            // A soft layer (_softLayer): baked at full strength, slowFxVis rides globalAlpha.
            _softLayer('slowWash', '', 0, 0, washW, H, 4, SLOW_WASH_ALPHA * slowFxVis, (g) => {
                const wg = g.createLinearGradient(0, 0, washW, 0);
                wg.addColorStop(0, `rgba(${fr},${fg},${fb},1)`);
                wg.addColorStop(1, `rgba(${fr},${fg},${fb},0)`);
                g.fillStyle = wg;
                g.fillRect(0, 0, washW, H);
            });
            ctx.lineWidth = Math.max(1, PR * 0.08);
            for (let k = 0; k < SLOW_RIPPLES; k++) {
                const u = (slowFxRipPh + k / SLOW_RIPPLES) % 1;
                const a = slowFxVis * 0.30 * (1 - u) * (1 - u) * Math.min(1, u * 6);
                if (a < 0.01) continue;
                ctx.beginPath();
                ctx.arc(PX, py, PR * lerp(SLOW_RIPPLE_R0, SLOW_RIPPLE_R1, u), 0, Math.PI * 2);
                ctx.strokeStyle = `rgba(${fr},${fg},${fb},${a})`;
                ctx.stroke();
            }
        }
        if (slowFxPulseT >= 0) {
            const pu = slowFxPulseT / SLOW_PULSE_SEC;
            for (let j = 0; j < 2; j++) {
                const uj = pu - j * 0.18;
                if (uj <= 0) continue;
                const eo = 1 - (1 - uj) * (1 - uj);   // ease-out: fast start, settles wide
                ctx.beginPath();
                ctx.arc(PX, py, PR * lerp(1.2, 15, eo), 0, Math.PI * 2);
                ctx.strokeStyle = `rgba(${fr},${fg},${fb},${0.55 * Math.pow(1 - uj, 1.5)})`;
                ctx.lineWidth = Math.max(1, PR * lerp(0.22, 0.06, uj));
                ctx.stroke();
            }
        }
    }

    // Player trail - fire-tinted once this run's live score has overtaken today's daily
    // best (onFire, state.js/update.js). Distinct from the physics-driven speed lines
    // above: those say "you're moving fast", this says "you're beating today" -- a
    // score-based state that only changes at run boundaries, not frame to frame. Bigger
    // and more opaque too, so the same recolor reads at a glance rather than needing the
    // player to compare it against the skin-tinted version from memory.
    {
        const sk = SKINS[activeSkin] || SKINS[0];
        // A star (constants.js FRENZY_* doc) turns the trail into a white-hot comet in the
        // ship's own light; it outranks ON FIRE while it lasts. It starts at the nozzles and
        // each puff is a soft gradient: full-size hard discs ending on the hull read as a
        // ball around the ship (user, 2026-09-28).
        const fzTrail = frenzyTime > 0 && phase === 'play';
        const [sr, sg, sb] = fzTrail ? sk.shadow.map(c => Math.round((c + 255 * 2) / 3))
                           : onFire ? [255, 110, 20] : sk.shadow;
        const sizeMul = onFire ? 0.85 : 0.65, alphaMul = onFire ? 0.40 : 0.26;
        if (fzTrail) {
            ctx.save();
            ctx.globalCompositeOperation = 'lighter';
            for (let i = 0; i < trailY.length; i++) {
                const frac = i / trailY.length, x = PX + PR * SHIP_NOZZLE_X - (trailY.length-1-i)*6;
                const r = PR * (0.25 + 0.4 * frac);
                const g = ctx.createRadialGradient(x, trailY[i], 0, x, trailY[i], r);
                g.addColorStop(0, `rgba(${sr},${sg},${sb},${frac*0.32})`); g.addColorStop(1, `rgba(${sr},${sg},${sb},0)`);
                ctx.fillStyle = g;
                ctx.beginPath(); ctx.arc(x, trailY[i], r, 0, Math.PI*2); ctx.fill();
            }
            ctx.restore();
        } else {
            if (onFire) {
                ctx.shadowColor = 'rgba(255,130,30,0.9)';
                ctx.shadowBlur  = 14;
            }
            for (let i = 0; i < trailY.length; i++) {
                const frac = i / trailY.length, off = (trailY.length-1-i)*5;
                ctx.beginPath();
                ctx.arc(PX-off, trailY[i], PR*frac*sizeMul, 0, Math.PI*2);
                ctx.fillStyle = `rgba(${sr},${sg},${sb},${frac*alphaMul})`;
                ctx.fill();
            }
            if (onFire) ctx.shadowBlur = 0;
        }
    }

    // On-fire ignition pop - one quick expanding ring at the instant onFire flips true
    // (onFireFlash, set alongside onFire in update.js). Decays fast and independently of
    // onFire itself, which stays true for the rest of the run and keeps recoloring the
    // trail above -- this is just the single punchy beat at the moment of catching fire,
    // same relationship milestoneFlash has to the milestone banner it accompanies.
    if (onFireFlash > 0 && phase === 'play') {
        const ofa   = onFireFlash;
        const ringR = PR * (1.6 + (1 - ofa) * 9);
        // Its blur is drawn in an offscreen layer (_liveGlow): live it was ~15 ms a frame on
        // a Redmi A5 for the third of a second the ring grows (native app, 2026-12-03).
        const rb = ringR + PR * 0.35 * ofa;
        _liveGlow(1, PX - rb, py - rb, PX + rb, py + rb, 20 * 1.6 + 2, (g, glow) => {
            g.beginPath();
            g.arc(PX, py, ringR, 0, Math.PI * 2);
            g.strokeStyle = `rgba(255,140,30,${ofa * 0.8})`;
            g.lineWidth   = Math.max(1, PR * 0.35 * ofa);
            if (glow) { g.shadowColor = 'rgba(255,130,30,0.9)'; g.shadowBlur = 20 * ofa; }
            g.stroke();
        });
    }

    // New-record pop - one quick gold expanding ring the frame live score passes the
    // all-time best (pbFlash, set alongside pbPassed in update.js). Same shape as the
    // on-fire pop above, gold instead of orange, so "new record" and "on fire" read as
    // related beats without being the same colour.
    if (pbFlash > 0 && phase === 'play') {
        const pfa   = pbFlash;
        const ringR = PR * (1.6 + (1 - pfa) * 9);
        // Its blur is drawn in an offscreen layer (_liveGlow): live it was ~15 ms a frame on
        // a Redmi A5 for the third of a second the ring grows (native app, 2026-12-03).
        const rb = ringR + PR * 0.35 * pfa;
        _liveGlow(3, PX - rb, py - rb, PX + rb, py + rb, 20 * 1.6 + 2, (g, glow) => {
            g.beginPath();
            g.arc(PX, py, ringR, 0, Math.PI * 2);
            g.strokeStyle = `rgba(255,210,50,${pfa * 0.85})`;
            g.lineWidth   = Math.max(1, PR * 0.35 * pfa);
            if (glow) { g.shadowColor = 'rgba(255,200,40,0.9)'; g.shadowBlur = 20 * pfa; }
            g.stroke();
        });
    }

    // Shield bubble (one nested translucent bubble per charge)
    if (shieldCount > 0 && phase === 'play') {
        const sp = 1 + 0.10 * Math.sin(gtime * 6);
        let rOuter = PR * 2.0;
        for (let i = 0; i < shieldCount; i++) {
            const spr = _shieldBubbleSprite(i);
            const h = spr.half * sp;
            rOuter = spr.r * sp;
            ctx.drawImage(spr.cv, PX - h, py - h, h * 2, h * 2);
        }
        // glossy highlight on the outermost bubble
        ctx.beginPath();
        ctx.arc(PX - rOuter * 0.32, py - rOuter * 0.32, rOuter * 0.22, 0, Math.PI*2);
        ctx.fillStyle = 'rgba(255,255,255,0.22)';
        ctx.fill();
    }

    // Magnet ring
    // Its glow is a glow stamp per half device pixel of radius (_glowStamp), drawn at the
    // ring's alpha; the ring stays live. The live blurred stroke was ~25 ms a frame on a
    // Redmi A5 for as long as a magnet lasted (native app, 2026-12-03).
    if (magnetTime > 0 && phase === 'play') {
        const sp = 1 + 0.20 * Math.sin(gtime * 11);
        const r = PR * (3.2 + 0.35 * sp), ka = Math.min(magnetTime / 1.5, 1.0);
        const sc = ctx.getTransform().a, rq = Math.round(r * sc * 2) / (sc * 2);
        _ringGlowStamp('magnet', PX, py, rq, 2.0, 'rgba(80,255,130,0.75)', 'rgba(60,255,110,0.85)', 12, ka);
        ctx.beginPath();
        ctx.arc(PX, py, r, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(80,255,130,${ka * 0.75})`;
        ctx.lineWidth   = 2.0;
        ctx.stroke();
    }

    // Ghost of today's best run (update.js). Drawn before the Player block below, not
    // inside it: that block applies a rotate() pivoted on the *player's* position for
    // shipPitch, so a ghost drawn inside it would swing around the live ship every time
    // the player pitched. It carries its own pitch, derived from the recorded track's
    // slope. Deliberately a flat desaturated blue rather than the active skin's colour --
    // it has to read as "not you" at a glance, and re-tinting it per skin would make it
    // look like a second live ship.
    //
    // Late join (GHOST_LATE_JOIN_GAP, constants.js): the ship itself only renders once
    // the player has closed to within that many points of the ghost's score, so it
    // doesn't pop in the instant a run starts, arbitrarily far behind.
    const _ghostGap = ghostScore - score;
    if (phase === 'play' && ghostY !== null && ghostY !== undefined && _ghostGap <= GHOST_LATE_JOIN_GAP) {
        ctx.save();
        ctx.globalAlpha = 0.17;
        ctx.translate(PX, ghostY);
        ctx.rotate(ghostPitch);
        ctx.translate(-PX, -ghostY);
        drawFlightShip(PX, ghostY, PR, '#8fb4ec', 120, 165, 235, 8, false);
        ctx.restore();
    }

    // Frenzy star (constants.js FRENZY_* doc): no round aura - the contour light and glints
    // in the ship block carry the look (a disc of light read as a ball, user 2026-09-28).
    // One ring pops at the start. Additive strokes, no shadowBlur.
    {
        const u = (gtime - frenzyStartT) / 0.45;
        if (u >= 0 && u < 1 && phase === 'play') {
            const [fr, fg, fb] = (SKINS[activeSkin] || SKINS[0]).shadow;
            const ringR = PR * (1.6 + u * 10), a = (1 - u);
            ctx.save();
            ctx.beginPath(); ctx.arc(PX, py, ringR, 0, Math.PI * 2);
            ctx.strokeStyle = `rgba(${fr},${fg},${fb},${a * 0.45})`; ctx.lineWidth = Math.max(1, PR * 0.7 * a); ctx.stroke();
            ctx.strokeStyle = `rgba(255,255,255,${a * 0.9})`; ctx.lineWidth = Math.max(1, PR * 0.22 * a); ctx.stroke();
            ctx.restore();
        }
    }

    // Player. On death the ship keeps rendering (in red, below) for the whole
    // DEATH_REPLAY_SEC freeze frame rather than the old flat 0.18s, so the crash is
    // actually on screen long enough to read before the panel fades in over it.
    if (phase !== 'dead' || deadT < DEATH_REPLAY_SEC) {
        const sk = SKINS[activeSkin] || SKINS[0];
        const [sr, sg, sb] = sk.shadow;
        const pitchAngle = shipPitch;
        const mLevel = ctx.getTransform();   // the unpitched frame (the invuln ring's glow stamp)
        ctx.save();
        ctx.translate(PX, py);
        ctx.rotate(pitchAngle);
        ctx.translate(-PX, -py);

        if ((thrusting() || startRamp < 1) && (phase === 'play' || phase === 'title')) {
            drawThrustPlume(PX, py, PR, sr, sg, sb);
        }

        // On-fire afterburner: bigger than the ordinary thrust cone above and, unlike
        // it, not gated on `holding` -- it has to read during BOTH hold and release
        // (releasing is half the control scheme), so it can't flicker on and off with
        // input the way the ordinary cone does. Same nozzle geometry and cone-gradient
        // technique (so it reads as "the ship's exhaust", not a floating shape), but
        // longer, wider, and pure hot orange-red rather than fading to blue-purple, so
        // the two stay visually distinct on the frames both are burning at once.
        // Both cones come from one baked sprite (_fireConeStamp) drawn in the pitched frame;
        // the live path below is the fallback for a skewed frame or a faded/blended pass.
        if (onFire && phase === 'play') {
            const pulse = 0.85 + 0.15 * Math.sin(gtime * 9);
            const m = ctx.getTransform(), sc = Math.hypot(m.a, m.b);
            const stamp = Math.abs(Math.hypot(m.c, m.d) - sc) < 1e-6 && m.a * m.d - m.b * m.c > 0
                       && ctx.globalAlpha === 1 && ctx.globalCompositeOperation === 'source-over';
            for (const ns of [-1, 1]) {
                const nx = PX + PR * SHIP_NOZZLE_X, ny = py + PR * shipNozzleDY(ns);
                if (stamp) {
                    const e = _fireConeStamp(pulse, sc);
                    ctx.drawImage(e.cv, nx - e.ox / sc, ny - e.oy / sc, e.cv.width / sc, e.cv.height / sc);
                    continue;
                }
                _fireConePath(ctx, nx, ny, PR * 8.0 * pulse);
            }
        }

        // Grace-window flicker (constants.js HIT_INVULN_SEC doc): classic i-frame
        // blink so "why did that stalactite not kill me" reads as a visible, timed
        // state rather than a bug -- plus a soft ring, since alpha flicker alone can
        // be easy to miss against the ship's own thrust cone glow.
        let invulnAlpha = 1;
        if (invulnT > 0 && phase === 'play') {
            invulnAlpha = Math.floor(invulnT * 10) % 2 === 0 ? 1 : 0.35;
            const ringA = 0.4 + 0.3 * Math.sin(gtime * 14);
            // A circle round the pivot ignores the pitch, so its glow is stamped in the
            // unpitched frame (_glowStamp needs an axis-aligned one), at ringA * ringA: the
            // live shadow took ringA from its colour and ringA again from the stroke. ~17 ms
            // a frame on a Redmi A5 live, after every hit and warp (native app, 2026-12-03).
            ctx.save();
            ctx.setTransform(mLevel);
            _ringGlowStamp('invuln', PX, py, PR * 1.8, 2, 'rgb(120,220,255)', 'rgba(120,220,255,0.8)', 10, ringA * ringA);
            ctx.restore();
            ctx.beginPath();
            ctx.arc(PX, py, PR * 1.8, 0, Math.PI * 2);
            ctx.strokeStyle = `rgba(120,220,255,${ringA})`;
            ctx.lineWidth   = 2;
            ctx.stroke();
        }

        // CONCEPT A: the in-scene ship at PX (this same idle render used to sit
        // hidden behind the always-on missions list at this exact spot) stays
        // visible on the title screen too -- direct feedback that the tunnel
        // read as lifeless/ship-less without it once that list was removed.
        // It reads as a distinct thing from the big hero render in
        // drawTitleScreen() (dim, in the tunnel, part of the "world"; the hero
        // is a bright foreground portrait), not a confusing duplicate.
        const fzOn = frenzyTime > 0 && phase === 'play';
        const fzA = fzOn ? _frenzyFlicker() : 0;
        const fzLite = fzOn ? sk.shadow.map(c => Math.round(c + (255 - c) * 0.35)) : null;
        if (fzOn) _frenzyContour(PX, py, PR, fzLite, fzA, invulnAlpha >= 1);   // a blinking hull shows the inner edges
        ctx.globalAlpha = invulnAlpha;
        // During a star the ship's own round glow (blur) steps aside for the contour light.
        drawFlightShip(PX, py, PR, phase === 'dead' ? '#ff4040' : sk.color, sr, sg, sb, fzOn ? 0 : 20, phase !== 'dead', phase === 'dead' ? 0 : paintOf(activeSkin));
        if (phase === 'play' && hullScratches < HULL_SCRATCHES) drawHullDamage(PX, py, PR, HULL_SCRATCHES - hullScratches);
        if (fzOn) {
            // The hull takes a little of its own light (the faces drawFlightShip just
            // projected, paint stays readable), then the glints pop over it.
            if (_SHIP3D) {
                ctx.globalCompositeOperation = 'lighter';
                ctx.globalAlpha = 0.12 * fzA;
                ctx.beginPath();
                for (const v of _ship3dVis) { const P = v.P; ctx.moveTo(P[0][0], P[0][1]); for (let i = 1; i < P.length; i++) ctx.lineTo(P[i][0], P[i][1]); ctx.closePath(); }
                ctx.fillStyle = `rgb(${fzLite[0]},${fzLite[1]},${fzLite[2]})`; ctx.fill();
                ctx.globalCompositeOperation = 'source-over';
            }
            _frenzyGlints(PX, py, PR, sk.shadow, sk.shadow.map(c => Math.round((c + 255 * 2) / 3)), fzA);
        }
        ctx.globalAlpha = 1;
        ctx.restore();
    }

    // Near half of every warp portal, over the ship (see the portal block above).
    for (const p of portals) {
        const sx = p.wx - scrollX;
        if (sx < -p.r * 2 || sx > W + p.r * 2) continue;
        if (p.used && p.usedFade <= 0) continue;
        _portalBand(p, sx, p.used ? p.usedFade : 1, true);
    }

    // Star smashes (constants.js FRENZY_IMPACT_SEC): a white flash where it broke, in the
    // ship's light at the rim, over the ship. Additive, no shadowBlur.
    if (frenzyImpacts.length) {
        const [fr, fg, fb] = (SKINS[activeSkin] || SKINS[0]).shadow;
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        for (let i = frenzyImpacts.length - 1; i >= 0; i--) {
            const f = frenzyImpacts[i], u = (gtime - f.t) / FRENZY_IMPACT_SEC;
            if (u >= 1 || u < 0) { frenzyImpacts.splice(i, 1); continue; }
            const R = PR * (1.2 + u * 3.5), a = 1 - u;
            const g = ctx.createRadialGradient(f.x, f.y, 0, f.x, f.y, R);
            g.addColorStop(0, `rgba(255,255,255,${0.9 * a})`);
            g.addColorStop(0.45, `rgba(${fr},${fg},${fb},${0.5 * a})`);
            g.addColorStop(1, `rgba(${fr},${fg},${fb},0)`);
            ctx.fillStyle = g;
            ctx.beginPath(); ctx.arc(f.x, f.y, R, 0, Math.PI * 2); ctx.fill();
        }
        ctx.restore();
    }

    // Idle-hold hint: the player pressed nothing at all after launch (see
    // hasHeldThisRun/idleHoldTimer, state.js + update.js). Gravity is withheld until
    // their first press, so they aren't in danger yet, but they still don't know what
    // to do -- fades in above the parked ship after IDLE_HINT_DELAY and vanishes for
    // good the instant they press. Reuses T.tap (the title screen's "TAP TO FLY")
    // rather than a new string -- same instruction, just relocated to where the ship
    // actually is instead of a fixed title-screen line (see Onboarding in CLAUDE.md
    // for why a *static* title-screen hint was tried and reverted; this one only ever
    // appears when it's actually needed, and is gone by the player's first touch).
    // The tap tutor's circle (approach.js) replaces the words while it shows, except while the
    // city waits for a first press: then both show.
    drawTapTutor();
    let tapWordsA = 0;
    if (phase === 'play' && !hasHeldThisRun && (!(tutorOn && tutorA > 0) || tutorWaiting())) {
        const IDLE_HINT_DELAY = 1.0, IDLE_HINT_FADE = 0.4;
        tapWordsA = Math.max(0, Math.min(1, (idleHoldTimer - IDLE_HINT_DELAY) / IDLE_HINT_FADE));
    }
    // A long press in the tutor zone brings the words back too (approach.js tutorHoldHintA).
    if (phase === 'play') tapWordsA = Math.max(tapWordsA, tutorHoldHintA);
    if (tapWordsA > 0) {
        const ia = tapWordsA;
        const pulse = 0.80 + 0.20 * Math.sin(gtime * 6);
        // Above the ship; when a holder is pinned under the top edge, below the tap circle
        // (approach.js drawTapTutor: centred py + 2.8 PR, outer ring ~1.8 PR).
        const wy = py - PR * 3.4 < FS * 0.04 ? py + PR * 6.2 : py - PR * 3.4;
        ctx.save();
        // Left-aligned from measured width: WebKit dropped textAlign 'center' for Devanagari.
        ctx.textAlign    = 'left';
        ctx.textBaseline = 'middle';
        ctx.font         = `bold ${FS*0.026}px ${FONT_UI}`;
        ctx.shadowColor  = `rgba(140,190,255,${ia * 0.85 * pulse})`;
        ctx.shadowBlur   = 16;
        ctx.fillStyle    = `rgba(220,235,255,${ia * pulse})`;
        ctx.fillText(T.tap, Math.max(FS * 0.01, PX - ctx.measureText(T.tap).width / 2), wy);
        ctx.shadowBlur   = 0;
        ctx.restore();
    }

    // Per-skin effects (draw)
    if (phase === 'play') {
        // PEARL (0): tiny shimmer dots near nose while holding
        if (activeSkin === 0 && thrusting()) {
            for (let i = 0; i < 2; i++) {
                const a = Math.max(0, Math.sin(gtime * 9.1 + i * 2.8)) * 0.5;
                if (a < 0.06) continue;
                const sx = PX + PR * (0.7 + Math.sin(gtime * 1.9 + i) * 0.4);
                const sy = py + (i === 0 ? -1 : 1) * PR * 0.5 * Math.sin(gtime * 2.5 + i);
                ctx.beginPath(); ctx.arc(sx, sy, 1.0, 0, Math.PI*2);
                ctx.fillStyle   = `rgba(220,235,255,${a})`;
                ctx.shadowColor = `rgba(200,220,255,${a})`;
                ctx.shadowBlur  = 4;
                ctx.fill();
                ctx.shadowBlur  = 0;
            }
        }
        for (const f of skinFx) {
            const a = Math.max(f.life, 0);
            if (f.t === 0) {
                // AMBER: small golden ember
                ctx.beginPath();
                ctx.arc(f.x, f.y, Math.max(f.r * f.life, 0.3), 0, Math.PI*2);
                ctx.fillStyle   = `rgba(255,${Math.floor(130 + 90*f.life)},15,${a * 0.8})`;
                ctx.shadowColor = `rgba(255,150,10,${a * 0.5})`;
                ctx.shadowBlur  = 4;
                ctx.fill();
                ctx.shadowBlur  = 0;
            } else if (f.t === 1) {
                // CRIMSON: small expanding ring
                ctx.beginPath();
                ctx.arc(f.x, f.y, f.r, 0, Math.PI*2);
                ctx.strokeStyle = `rgba(255,25,55,${a * 0.75})`;
                ctx.lineWidth   = 1.8 * a;
                ctx.shadowColor = `rgba(255,0,40,${a * 0.5})`;
                ctx.shadowBlur  = 6;
                ctx.stroke();
                ctx.shadowBlur  = 0;
            } else if (f.t === 2) {
                // ELECTRIC: short crackle bolt near ship surface
                const bx0 = PX + PR * (f.s0 > 0.5 ? 1.0 : -0.3) + (f.s0 - 0.5) * PR * 0.6;
                const by0 = py  + (f.s1 - 0.5) * PR * 1.2;
                const ang  = f.s2 * Math.PI * 2;
                const len  = PR * (0.8 + f.s3 * 1.2);
                const bx1  = bx0 + Math.cos(ang) * len;
                const by1  = by0 + Math.sin(ang) * len;
                const mx   = (bx0+bx1)*0.5 + (f.s1-0.5)*PR*0.7;
                const my2  = (by0+by1)*0.5 + (f.s2-0.5)*PR*0.7;
                ctx.lineCap = 'round'; ctx.lineJoin = 'round';
                ctx.beginPath(); ctx.moveTo(bx0,by0); ctx.lineTo(mx,my2); ctx.lineTo(bx1,by1);
                ctx.strokeStyle = `rgba(160,240,255,${a*0.35})`;
                ctx.lineWidth   = 2.5;
                ctx.shadowColor = `rgba(100,210,255,${a*0.6})`;
                ctx.shadowBlur  = 6;
                ctx.stroke();
                ctx.strokeStyle = `rgba(220,250,255,${a*0.85})`;
                ctx.lineWidth   = 1.0;
                ctx.shadowBlur  = 0;
                ctx.stroke();
                ctx.lineCap = 'butt';
            } else if (f.t === 3) {
                // TOXIC: small drip blob
                ctx.beginPath();
                ctx.arc(f.x, f.y, Math.max(f.r, 0.3), 0, Math.PI*2);
                ctx.fillStyle   = `rgba(100,255,30,${a * 0.75})`;
                ctx.shadowColor = `rgba(80,255,20,${a * 0.5})`;
                ctx.shadowBlur  = 6;
                ctx.fill();
                ctx.shadowBlur  = 0;
            } else if (f.t === 4) {
                // VOID: dark mote drawn inward toward the ship, fading as it arrives
                const mx = PX + Math.cos(f.ang) * f.dist;
                const my = py + Math.sin(f.ang) * f.dist;
                ctx.beginPath();
                ctx.arc(mx, my, 1.3, 0, Math.PI*2);
                ctx.fillStyle   = `rgba(180,90,255,${a * 0.8})`;
                ctx.shadowColor = `rgba(180,90,255,${a * 0.6})`;
                ctx.shadowBlur  = 5;
                ctx.fill();
                ctx.shadowBlur  = 0;
            } else if (f.t === 5) {
                // NOVA: brief radial starburst of short white rays
                const rays = 6;
                for (let i = 0; i < rays; i++) {
                    const ang = (i / rays) * Math.PI * 2 + f.seed * Math.PI * 2;
                    const r0  = PR * (1.1 + (1 - f.life) * 2.2);
                    const r1  = r0 + PR * 1.1 * f.life;
                    ctx.beginPath();
                    ctx.moveTo(PX + Math.cos(ang)*r0, py + Math.sin(ang)*r0);
                    ctx.lineTo(PX + Math.cos(ang)*r1, py + Math.sin(ang)*r1);
                    ctx.strokeStyle = `rgba(255,255,255,${a * 0.7})`;
                    ctx.lineWidth   = 1.4;
                    ctx.shadowColor = `rgba(255,255,255,${a * 0.5})`;
                    ctx.shadowBlur  = 5;
                    ctx.stroke();
                }
                ctx.shadowBlur  = 0;
            } else if (f.t === 6) {
                // SOLARIS: bright solar spark streaming from the nose
                ctx.beginPath();
                ctx.arc(f.x, f.y, Math.max(f.r * f.life, 0.3), 0, Math.PI*2);
                ctx.fillStyle   = `rgba(255,${Math.floor(170 + 85*f.life)},30,${a * 0.85})`;
                ctx.shadowColor = `rgba(255,140,0,${a * 0.75})`;
                ctx.shadowBlur  = 7;
                ctx.fill();
                ctx.shadowBlur  = 0;
            }
        }
    }

    // Particles
    for (const p of parts) {
        const a = Math.max(p.life, 0);
        if (p.smoke) {
            // Hull smoke (systems.js emitHullSmoke): a soft, lumpy wisp that swells, turns
            // and smears back as it fades. Hard-edged circles read as rings (user, 2026-09-21).
            const age = 1 - a / p.life0, sz = p.r * (1 + age * 3) * 2;
            ctx.save();
            ctx.globalAlpha = p.smoke * (1 - age);
            ctx.translate(p.x, p.y);
            ctx.rotate(p.rot);
            ctx.scale(1 + age * 0.8, 1 - age * 0.25);
            ctx.drawImage(smokeSprite(p.v), -sz / 2, -sz / 2, sz, sz);
            ctx.restore();
            continue;
        }
        if (p.rock) {
            // Boulder chunk (systems.js burstBoulder): an irregular stone in the island's own
            // colour, glowing laser-hot at first and cooling to rock as it flies.
            const r = Math.max(p.r * (0.55 + 0.45 * a / p.life0), 0.6), heat = Math.min(1, a / p.life0);
            ctx.save();
            ctx.globalAlpha = Math.min(1, a * 2.2);
            ctx.translate(p.x, p.y); ctx.rotate(p.rot);
            ctx.beginPath();
            for (let k = 0; k < 5; k++) {
                const ang = k * Math.PI * 0.4, rr = r * (0.7 + 0.3 * ((k * 7 + p.v * 3) % 5) / 4);
                k ? ctx.lineTo(Math.cos(ang) * rr, Math.sin(ang) * rr) : ctx.moveTo(rr, 0);
            }
            ctx.closePath();
            ctx.fillStyle = rgb(lerpClr(theme.stal, COIN_BASE_CLR.laser, heat * heat * 0.8));
            ctx.fill();
            ctx.restore();
            continue;
        }
        if (p.long) {
            // Crystal shard: a tumbling sliver, not a dot (systems.js
            // burstCrystalShards). Three points, no stroke - at this size a rim
            // would be most of the pixels.
            const r = Math.max(p.r * p.life, 0.4), L = r * p.long;
            const c = Math.cos(p.rot), sn = Math.sin(p.rot);
            ctx.beginPath();
            ctx.moveTo(p.x + c*L, p.y + sn*L);
            ctx.lineTo(p.x - sn*r*0.8 - c*r, p.y + c*r*0.8 - sn*r);
            ctx.lineTo(p.x + sn*r*0.8 - c*r, p.y - c*r*0.8 - sn*r);
            ctx.closePath();
            ctx.fillStyle = `hsla(${p.h},85%,${72 + 10*p.life}%,${a})`;
            ctx.fill();
            continue;
        }
        ctx.beginPath();
        ctx.arc(p.x, p.y, Math.max(p.r*p.life,0.4), 0, Math.PI*2);
        ctx.fillStyle = `hsla(${p.h},90%,65%,${a})`;
        ctx.fill();
    }

    // Run scenes: grab the frame here, before notifs and the shield/death flashes paint
    // over it (constants.js SCENE_* doc).
    captureRunScenes();

    // Floating notifications
    ctx.textAlign = 'center';
    for (const n of notifs) {
        const [nr, ng, nb] = n.color || [255,220,55];
        const a = Math.max(n.life, 0);
        ctx.font        = `bold ${FS*0.038}px ${FONT_UI}`;
        ctx.fillStyle   = `rgba(${nr},${ng},${nb},${a})`;
        ctx.shadowColor = `rgba(${nr},${ng},${nb},${a*0.8})`;
        ctx.shadowBlur  = 8;
        ctx.fillText(n.text, n.x, n.y);
        ctx.shadowBlur  = 0;
    }

    // Shield break flash (white)
    if (shieldFlash > 0) {
        ctx.fillStyle = `rgba(255,255,255,${shieldFlash * 0.50})`;
        ctx.fillRect(-20,-20,W+40,H+40);
    }

    // Death flash
    if (flashA > 0) {
        ctx.fillStyle = `rgba(255,20,20,${flashA*0.45})`;
        ctx.fillRect(-20,-20,W+40,H+40);
    }

    ctx.restore();
}

// Laser beam (constants.js LASER_* doc): from the nose to laserEndX (systems.js laserTrace)
// at the ship's height. Additive layers, never shadowBlur (the expensive call on WKWebView):
// a soft ruby halo, the ruby beam, a white core, and a flare where it strikes. It flickers
// in its last LASER_WARN_SEC so the end is seen coming (systems.js laserFlicker).
function drawLaserBeam() {
    const x0 = PX + PR * 1.4, x1 = Math.max(x0, laserEndX), y = py, hw = LASER_HALF_W;
    const fade = laserFlicker();
    const wob = (1 + 0.12 * Math.sin(gtime * 57) + 0.06 * Math.sin(gtime * 23)) * (fade < 0.5 ? 0.7 : 1);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = fade;
    const halo = hw * 5 * wob;
    const hg = ctx.createLinearGradient(0, y - halo, 0, y + halo);
    hg.addColorStop(0, coinTone('laser', 0, 0)); hg.addColorStop(0.5, coinTone('laser', 0, 0.45)); hg.addColorStop(1, coinTone('laser', 0, 0));
    ctx.fillStyle = hg; ctx.fillRect(x0, y - halo, x1 - x0, halo * 2);
    ctx.fillStyle = coinTone('laser', 0.15, 0.9); ctx.fillRect(x0, y - hw * wob, x1 - x0, hw * 2 * wob);
    ctx.fillStyle = 'rgba(255,248,240,0.95)'; ctx.fillRect(x0, y - hw * 0.4, x1 - x0, hw * 0.8);
    // Muzzle and strike flares.
    for (const [fx, fr] of [[x0, hw * 3], [x1, hw * 5 * wob]]) {
        const rg = ctx.createRadialGradient(fx, y, 0, fx, y, fr);
        rg.addColorStop(0, 'rgba(255,250,245,0.95)'); rg.addColorStop(0.4, coinTone('laser', 0.2, 0.6)); rg.addColorStop(1, coinTone('laser', 0, 0));
        ctx.fillStyle = rg; ctx.beginPath(); ctx.arc(fx, y, fr, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
}

// HUD instrument scratch state (draw-only): where the score sits this frame, for the coin
// sparks to aim at, and the last combo value seen, for the chip's pop-in.
const _hudScoreAnchor = { x: 0, y: 0 };
let _hudLastCombo = 0, _hudComboPopT = -1;

// ── Energy console (bottom HUD, constants.js HUD_LANE_* doc) ──────────────────
// The bottom HUD as one instrument (2026-09-26): hull plates left, power-up lanes centre,
// magazine right (swapped 2026-09-28), straight on the rock (a dark plate behind it was tried and removed
// the same day). Replaced three flat 4px bars on fixed rows, a row of dots and a
// row of diamonds, each drawn on its own.
// - Lanes are capsules whose height follows FS, with the coin's own object as the icon
//   (COIN_OBJECTS, the same drawing as the coin): before, colour alone told three
//   identical bars apart. Active lanes stack from the bottom with no empty rows.
// - A timed lane divides by the window it was last topped up to (slowTimeMax,
//   magnetTimeMax). The magnet bar divided by 3.0 while a second coin stacks to 5.0
//   (NOVA 11.0), so it sat pinned full for up to 2s (NOVA 8s).
// - Gold grows from the centre outward, as the corridor does, between the gold coin's
//   two chevrons.
// - Capacity shows: spent rounds (up to bulletAmmoCap()) and a lost plate stay as outlines.
// - Glow is additive gradients, never shadowBlur (the expensive call on WKWebView).
// - Varying alpha goes through globalAlpha so coinTone()'s string cache stays bounded.
const _HUD_LANES = ['gold', 'blue', 'green', 'laser'];
let _hudLaneY = { gold: 0, blue: 1, green: 2, laser: 3 }, _hudLaneA = { gold: 0, blue: 0, green: 0, laser: 0 }, _hudLaneT = -1;
let _hudFzA = 0;   // the star meter's fade (_hudFrenzy)

function _hudGeo() {
    const x0 = W * 0.29, pitch = Math.max(13, FS * 0.024);
    const lh = Math.max(5, FS * 0.0095), iconS = Math.max(5.5, FS * 0.0105);
    const iconX = x0 - Math.max(12, FS * 0.021);
    // The star meter (_hudFrenzy) hugs the left edge; the hull row (_hudHull) sits centred
    // between its right edge and the lane icons' left edge, so the two gaps read equal.
    const fzX = SAFE_L + Math.max(10, W * 0.017), fzW = lh * 1.3;
    const hullR = _hudHullRowW(), hullIconR = iconS * 1.25;
    const hullX = (fzX + fzW / 2 + iconX - iconS + hullIconR - hullR) / 2;
    return {
        x0, x1: W * 0.71, pitch, baseY: H * 0.955, lh, iconS, iconX, fzX, fzW, hullX,
        rightX: W - SAFE_R - W * 0.045,
    };
}

// Hull row geometry (_hudHull): plate size and pitch, the gap after the icon, and the row's
// reach from the icon's centre to the last plate's far edge.
function _hudHullDims() {
    const pw = Math.max(14, FS * 0.025), ph = Math.max(11.5, FS * 0.020);
    return { pw, ph, p: pw * 1.35, gap: Math.max(19, FS * 0.033) };
}
function _hudHullRowW() {
    const d = _hudHullDims();
    return d.gap + Math.max(0, HULL_SCRATCHES - 1) * d.p + d.pw;
}

// { on, ratio 0..1, remain s, max s (0: no notches), held }
function _hudLaneState(k) {
    if (k === 'frenzy') {
        // The star meter (constants.js FRENZY_* doc): fills toward the next star's cost and
        // pulses once past FRENZY_READY_FRAC; a star in progress drains it with one notch per
        // second; a star waiting for a warp's end is held full and dimmed like a banked slow.
        if (frenzyTime > 0) return { on: true, held: false, ready: false, remain: frenzyTime, max: FRENZY_SEC, ratio: frenzyTime / FRENZY_SEC };
        const ratio = frenzyPending ? 1 : Math.min(1, frenzyMeter / Math.max(1, frenzyCost));
        return { on: frenzyMeter > 0 || frenzyPending, held: frenzyPending, ready: !frenzyPending && ratio >= FRENZY_READY_FRAC,
                 remain: Infinity, max: 0, ratio };
    }
    if (k === 'gold') {
        return { on: gapBonusVisual > 0, ratio: Math.min(1, gapBonusVisual / gapBonusMax()), remain: Infinity, max: 0, held: false };
    }
    if (k === 'blue') {
        // A slow banked during a warp (state.js slowPending) is HELD FULL and dimmed: it is
        // not running down yet, so a draining lane would lie, and no lane would read as the
        // pickup having been swallowed.
        const held = slowTime <= 0 && slowPending > 0;
        return { on: slowTime > 0 || held, held, remain: held ? Infinity : slowTime, max: held ? 0 : slowTimeMax,
                 ratio: held ? 1 : Math.min(1, slowTime / (slowTimeMax > 0 ? slowTimeMax : 4.0)) };
    }
    if (k === 'laser') {
        return { on: laserTime > 0, held: false, remain: laserTime, max: laserTimeMax,
                 ratio: Math.min(1, laserTime / (laserTimeMax > 0 ? laserTimeMax : LASER_SEC)) };
    }
    return { on: magnetTime > 0, held: false, remain: magnetTime, max: magnetTimeMax,
             ratio: Math.min(1, magnetTime / (magnetTimeMax > 0 ? magnetTimeMax : 3.0)) };
}

function _hudCapsule(x, y, w, h) {
    ctx.beginPath();
    ctx.roundRect(x, y - h / 2, Math.max(0, w), h, h / 2);
}

function _hudLanes(G) {
    const tw = G.x1 - G.x0;
    for (const k of _HUD_LANES) {
        const a = _hudLaneA[k];
        if (a < 0.02) continue;
        const s = _hudLaneState(k);
        const y = G.baseY - _hudLaneY[k] * G.pitch;
        const warn = s.remain < HUD_LANE_WARN_SEC ? 0.55 + 0.45 * Math.sin(gtime * 18) : 1;   // combo chip's rate
        const dim  = s.held ? 0.45 + 0.2 * Math.sin(gtime * 6) : s.ready ? 0.75 + 0.25 * Math.sin(gtime * 8) : 1;
        const corridor = k === 'gold';
        const tk = k;
        const fw  = tw * (s.on ? s.ratio : 0);
        const fx0 = corridor ? (G.x0 + G.x1 - fw) / 2 : G.x0;
        ctx.save();
        ctx.globalAlpha = a;
        _hudCapsule(G.x0, y, tw, G.lh);
        ctx.fillStyle = coinTone(tk, 0, 0.10); ctx.fill();
        ctx.strokeStyle = coinTone(tk, 0, 0.30); ctx.lineWidth = 1; ctx.stroke();
        if (fw > 0.5) {
            ctx.globalAlpha = a * warn * dim;
            const gr = ctx.createLinearGradient(0, y - G.lh / 2, 0, y + G.lh / 2);
            gr.addColorStop(0, coinTone(tk, 0.55)); gr.addColorStop(0.45, coinTone(tk, 0)); gr.addColorStop(1, coinTone(tk, -0.3));
            _hudCapsule(fx0, y, fw, G.lh);
            ctx.fillStyle = gr; ctx.fill();
            // One notch per second of the window.
            if (s.max > 0) {
                ctx.fillStyle = 'rgba(0,0,0,0.38)';
                for (let sec = 1; sec < s.max; sec++) {
                    const nx = G.x0 + tw * (sec / s.max);
                    if (nx < fx0 + fw - 2) ctx.fillRect(Math.round(nx), y - G.lh / 2 + 1, 1, G.lh - 2);
                }
            }
            ctx.globalCompositeOperation = 'lighter';
            const R = G.lh * 2.4;
            for (const ex of corridor ? [fx0, fx0 + fw] : [fx0 + fw]) {
                const rg = ctx.createRadialGradient(ex, y, 0, ex, y, R);
                rg.addColorStop(0, coinTone(tk, 0.6, 0.55)); rg.addColorStop(1, coinTone(tk, 0, 0));
                ctx.fillStyle = rg;
                ctx.beginPath(); ctx.arc(ex, y, R, 0, Math.PI * 2); ctx.fill();
            }
            // A top-up's new segment flashes (the whole corridor for gold, which eases open).
            const fx = hudLaneFx[k];
            if (fx && gtime - fx.t < HUD_LANE_FLASH_SEC) {
                const r0 = corridor ? 0 : Math.min(fx.from, s.ratio);
                ctx.globalAlpha = a * 0.85 * (1 - (gtime - fx.t) / HUD_LANE_FLASH_SEC);
                _hudCapsule(corridor ? fx0 : G.x0 + tw * r0, y, corridor ? fw : tw * (s.ratio - r0), G.lh);
                ctx.fillStyle = '#ffffff'; ctx.fill();
            }
            ctx.globalCompositeOperation = 'source-over';
        }
        // The gold coin's chevrons, pushing the corridor open.
        if (corridor && fw > 1) {
            const cx = (G.x0 + G.x1) / 2, cs = G.lh * 1.05;
            ctx.globalAlpha = a;
            ctx.strokeStyle = coinTone('gold', 0.3, 0.9); ctx.lineWidth = Math.max(1.3, G.lh * 0.32);
            ctx.lineCap = 'round'; ctx.lineJoin = 'round';
            for (const d of [-1, 1]) {
                const ex = cx + d * (fw / 2 + cs * 1.3);
                ctx.beginPath(); ctx.moveTo(ex - d * cs * 0.7, y - cs); ctx.lineTo(ex, y); ctx.lineTo(ex - d * cs * 0.7, y + cs); ctx.stroke();
            }
            ctx.lineCap = 'butt'; ctx.lineJoin = 'miter';
        }
        ctx.globalAlpha = a * (warn < 1 ? 0.6 + 0.4 * warn : 1) * dim;
        ctx.translate(G.iconX, y);
        if (corridor) ctx.scale(0.85, 0.85);
        COIN_OBJECTS[k](G.iconS, gtime, 0);
        ctx.restore();
    }
}

// The star meter (constants.js FRENZY_* doc) stands apart from the power-up lanes: a
// vertical bar at the bottom-left edge, left of the hull plates, filling upward, the star
// icon on top (user's call 2026-09-27, "klar abgetrennt"). Same material as a lane: the
// ship's own light, one notch per second while a star drains it, the lane pulse once past
// FRENZY_READY_FRAC, held full and dimmed while a star waits for a warp's end.
function _hudFrenzy(G, dt) {
    const s = _hudLaneState('frenzy');
    _hudFzA += ((s.on ? 1 : 0) - _hudFzA) * Math.min(1, dt * 12);
    if (_hudFzA < 0.02) return;
    const tk = _fzToneKey();
    const w = G.fzW, h = Math.max(56, H * 0.2);
    const x = G.fzX, yBot = G.baseY + G.lh / 2, yTop = yBot - h;
    const warn = s.remain < HUD_LANE_WARN_SEC ? 0.55 + 0.45 * Math.sin(gtime * 18) : 1;
    const dim = s.held ? 0.45 + 0.2 * Math.sin(gtime * 6) : s.ready ? 0.75 + 0.25 * Math.sin(gtime * 8) : 1;
    const bar = (y0, hh) => { ctx.beginPath(); ctx.roundRect(x - w / 2, y0, w, Math.max(0, hh), w / 2); };
    ctx.save();
    ctx.globalAlpha = _hudFzA;
    bar(yTop, h);
    ctx.fillStyle = coinTone(tk, 0, 0.10); ctx.fill();
    ctx.strokeStyle = coinTone(tk, 0, 0.30); ctx.lineWidth = 1; ctx.stroke();
    const fh = h * (s.on ? s.ratio : 0), fy = yBot - fh;
    if (fh > 0.5) {
        ctx.globalAlpha = _hudFzA * warn * dim;
        const gr = ctx.createLinearGradient(x - w / 2, 0, x + w / 2, 0);
        gr.addColorStop(0, coinTone(tk, 0.55)); gr.addColorStop(0.45, coinTone(tk, 0)); gr.addColorStop(1, coinTone(tk, -0.3));
        bar(fy, fh); ctx.fillStyle = gr; ctx.fill();
        if (s.max > 0) {   // one notch per second of the star
            ctx.fillStyle = 'rgba(0,0,0,0.38)';
            for (let sec = 1; sec < s.max; sec++) {
                const ny = yBot - h * (sec / s.max);
                if (ny > fy + 2) ctx.fillRect(x - w / 2 + 1, Math.round(ny), w - 2, 1);
            }
        }
        ctx.globalCompositeOperation = 'lighter';
        const R = w * 1.9, rg = ctx.createRadialGradient(x, fy, 0, x, fy, R);
        rg.addColorStop(0, coinTone(tk, 0.6, 0.55)); rg.addColorStop(1, coinTone(tk, 0, 0));
        ctx.fillStyle = rg; ctx.beginPath(); ctx.arc(x, fy, R, 0, Math.PI * 2); ctx.fill();
        const fx = hudLaneFx.frenzy;   // a top-up's new segment flashes
        if (fx && gtime - fx.t < HUD_LANE_FLASH_SEC) {
            const r0 = Math.min(fx.from, s.ratio);
            ctx.globalAlpha = _hudFzA * 0.85 * (1 - (gtime - fx.t) / HUD_LANE_FLASH_SEC);
            bar(yBot - h * s.ratio, h * (s.ratio - r0)); ctx.fillStyle = '#ffffff'; ctx.fill();
        }
        ctx.globalCompositeOperation = 'source-over';
    }
    // One field per coin still to collect (HUD legibility concept C, 2026-10-11), so the bar
    // reads as "fill it" without a word; never more than 8 - from a cost of 16 a field is
    // 2 coins. Dark across the fill, the rim's tone across the empty part. A running star
    // keeps its per-second notches instead.
    if (s.max === 0) {
        const per = Math.max(1, Math.ceil(frenzyCost / 8)), segs = Math.ceil(frenzyCost / per);
        ctx.globalAlpha = _hudFzA;
        for (let i = 1; i < segs; i++) {
            const ny = Math.round(yBot - h * (i * per / frenzyCost));
            ctx.fillStyle = ny > fy + 1 ? 'rgba(0,0,0,0.55)' : coinTone(tk, 0, 0.35);
            ctx.fillRect(x - w / 2, ny - 1, w, 2);
        }
    }
    ctx.globalAlpha = _hudFzA * (warn < 1 ? 0.6 + 0.4 * warn : 1) * dim;
    ctx.translate(x, yTop - G.iconS * 1.6);
    COIN_OBJECTS.frenzy(G.iconS * 1.1, gtime, 0);
    ctx.restore();
}

// Magazine geometry (_hudMagazine), shared with the tags that must keep clear of it.
function _hudMagDims(G) {
    const rw = Math.max(3.75, FS * 0.0069), rh = Math.max(11.5, FS * 0.020), p = Math.max(6.9, FS * 0.013);
    const x0 = G.rightX - Math.max(19, FS * 0.033) - rw / 2;
    return { rw, rh, p, x0, left: x0 - (bulletAmmoCap() - 1) * p - rw / 2 };
}

function _hudMagazine(G) {
    const lastShot = hudAmmoEjects.length ? hudAmmoEjects[hudAmmoEjects.length - 1].t : -9;
    // An emptied magazine stays a moment, so the last round is seen leaving.
    const a = bulletAmmo > 0 ? 1 : Math.max(0, 1 - (gtime - lastShot) / 0.8);
    if (a <= 0) return;
    const y = G.baseY, cap = bulletAmmoCap();
    // Same scale as the hull row it mirrors (_hudHull): icon, element height and icon gap.
    // Right edge since 2026-09-28 (swapped with the hull row to give the star meter room
    // on the left): the icon stays outermost, the rounds run inward from it.
    const { rw, rh, p, x0 } = _hudMagDims(G), tip = rh * 0.32;
    const fx = hudLaneFx.orange, flashK = fx ? 1 - (gtime - fx.t) / HUD_LANE_FLASH_SEC : 0;
    const round = (x, yy) => {
        ctx.beginPath();
        ctx.moveTo(x - rw / 2, yy + rh / 2); ctx.lineTo(x - rw / 2, yy - rh / 2 + tip);
        ctx.quadraticCurveTo(x - rw / 2, yy - rh / 2, x, yy - rh / 2);
        ctx.quadraticCurveTo(x + rw / 2, yy - rh / 2, x + rw / 2, yy - rh / 2 + tip);
        ctx.lineTo(x + rw / 2, yy + rh / 2); ctx.closePath();
    };
    ctx.save();
    ctx.globalAlpha = a;
    ctx.save(); ctx.translate(G.rightX, y); COIN_OBJECTS.orange(G.iconS * 1.25, gtime, 0); ctx.restore();
    ctx.lineWidth = 1;
    for (let i = 0; i < cap; i++) {
        const x = x0 - i * p;
        round(x, y);
        if (i < bulletAmmo) {
            ctx.fillStyle = coinTone('orange', 0.1); ctx.fill();
            ctx.fillStyle = coinTone('orange', 0.55); ctx.fillRect(x - rw / 2, y - rh / 2 + tip, rw * 0.35, rh / 2 + rh * 0.3 - tip);
            ctx.fillStyle = coinTone('orange', -0.5); ctx.fillRect(x - rw / 2, y + rh * 0.3, rw, rh * 0.2);
            if (flashK > 0 && i >= fx.from) {
                ctx.globalCompositeOperation = 'lighter';
                ctx.globalAlpha = a * 0.8 * flashK;
                round(x, y); ctx.fillStyle = '#ffffff'; ctx.fill();
                ctx.globalCompositeOperation = 'source-over';
                ctx.globalAlpha = a;
            }
        } else {
            ctx.strokeStyle = coinTone('orange', 0, 0.35); ctx.stroke();
        }
    }
    // Spent rounds flip up and out of the magazine.
    for (const e of hudAmmoEjects) {
        const k = (gtime - e.t) / 0.5;
        if (k < 0 || k >= 1) continue;
        ctx.save();
        ctx.globalAlpha = a * (1 - k);
        ctx.translate(x0 - e.i * p + k * FS * 0.03, y - k * FS * 0.05 + k * k * FS * 0.04);
        ctx.rotate(k * 2.4);
        ctx.fillStyle = coinTone('orange', 0.3);
        ctx.fillRect(-rw / 2, -rh / 2, rw, rh * 0.7);
        ctx.restore();
    }
    ctx.restore();
}

// One armour plate's outline (half-width w, half-height h): a hexagon with chamfered ends.
function _hudPlatePath(cx, y, w, h) {
    const ch = w * 0.35;
    ctx.beginPath();
    ctx.moveTo(cx - w + ch, y - h); ctx.lineTo(cx + w - ch, y - h); ctx.lineTo(cx + w, y);
    ctx.lineTo(cx + w - ch, y + h); ctx.lineTo(cx - w + ch, y + h); ctx.lineTo(cx - w, y);
    ctx.closePath();
}

function _hudHull(G) {
    const hitAge = gtime - hudHullHitT;
    const shake = hitAge < 0.3 ? Math.sin(gtime * 90) * FS * 0.004 * (1 - hitAge / 0.3) : 0;
    const y = G.baseY, ix = G.hullX + shake;
    // A notch larger than the lane icons (on request), and the magazine matches it: the two
    // side rows are the console's frame. Left edge since 2026-09-28, mirrored from the right:
    // icon outermost, lost plates next to it.
    const { pw, ph, p, gap } = _hudHullDims();
    // No plate left: the next wall ends the run, so the empty row pulses red; one left: that
    // plate's rim is red (HUD legibility concept B, 2026-10-11).
    const none = hullScratches <= 0, last = hullScratches === 1 && HULL_SCRATCHES > 1;
    const pulse = 0.5 + 0.5 * Math.sin(gtime * 8);
    ctx.save();
    ctx.save(); ctx.translate(ix, y); COIN_OBJECTS.repair(G.iconS * 1.25, gtime, 0); ctx.restore();
    ctx.lineWidth = 1;
    for (let i = 0; i < HULL_SCRATCHES; i++) {
        const cx = ix + gap + (HULL_SCRATCHES - 1 - i) * p + pw / 2;
        // A repair kit that refilled the row (systems.js updateRepairKits) swells its plate.
        const swell = i === hullScratches - 1 ? 1 + 0.35 * Math.min(1, hullRepairFlash / 0.8) : 1;
        const w = pw * swell / 2, h = ph * swell / 2, ch = w * 0.35;
        _hudPlatePath(cx, y, w, h);
        if (i < hullScratches) {
            const gr = ctx.createLinearGradient(0, y - h, 0, y + h);
            gr.addColorStop(0, coinTone('repair', 0.5)); gr.addColorStop(0.5, coinTone('repair', 0.05)); gr.addColorStop(1, coinTone('repair', -0.35));
            ctx.fillStyle = gr; ctx.fill();
            // The last plate standing gets a red rim (HUD legibility concept B, 2026-10-11).
            if (last) { ctx.strokeStyle = `rgba(255,110,110,${0.7 + 0.3 * Math.sin(gtime * 6)})`; ctx.lineWidth = 1.6; }
            else ctx.strokeStyle = coinTone('repair', 0.6, 0.9);
            ctx.stroke();
            ctx.lineWidth = 1;
            // A bevel highlight along the top edge: an armour plate. The dark slot across the
            // middle it replaced read as a minus button.
            ctx.fillStyle = coinTone('repair', 0.8, 0.7);
            ctx.fillRect(cx - w + ch * 1.4, y - h * 0.62, (w - ch * 1.4) * 2, Math.max(1, h * 0.14));
        } else {
            ctx.setLineDash([2, 2]);
            ctx.strokeStyle = none ? `rgba(255,90,90,${0.55 + 0.4 * pulse})` : coinTone('repair', 0, 0.45); ctx.stroke();
            ctx.setLineDash([]);
            ctx.strokeStyle = none ? `rgba(255,90,90,${0.45 + 0.35 * pulse})` : coinTone('repair', -0.2, 0.5);
            ctx.beginPath();
            ctx.moveTo(cx - w * 0.3, y - h * 0.8); ctx.lineTo(cx + w * 0.05, y - h * 0.05);
            ctx.lineTo(cx - w * 0.1, y + h * 0.2); ctx.lineTo(cx + w * 0.3, y + h * 0.8);
            ctx.stroke();
            // The plate just lost breaks into three shards.
            if (i === hullScratches && hitAge < 0.7) {
                const k = hitAge / 0.7;
                ctx.fillStyle = coinTone('repair', 0.2);
                for (let j = -1; j <= 1; j++) {
                    ctx.save();
                    ctx.globalAlpha = 1 - k;
                    ctx.translate(cx + j * w * 0.7 + j * k * FS * 0.02, y + k * k * FS * 0.06);
                    ctx.rotate(k * j * 3);
                    ctx.beginPath(); ctx.moveTo(0, -h * 0.6); ctx.lineTo(w * 0.45, h * 0.4); ctx.lineTo(-w * 0.4, h * 0.3); ctx.closePath();
                    ctx.fill();
                    ctx.restore();
                }
            }
        }
    }
    ctx.restore();
}

// A power-up's second spark, from the pickup to its lane (the score spark's arc and trail).
function _hudLaneSparks(G) {
    if (!hudLaneSparks.length) return;
    const dotR = Math.max(2.5, FS * 0.009);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const s of hudLaneSparks) {
        const ax = s.k === 'orange' ? G.rightX : s.k === 'repair' ? G.hullX : G.iconX;
        const ay = s.k === 'orange' || s.k === 'repair' ? G.baseY : G.baseY - (_hudLaneY[s.k] || 0) * G.pitch;
        const cx1 = (s.x + ax) / 2, cy1 = Math.min(s.y, ay) - H * 0.12;
        const k = Math.min(1, s.t / HUD_SPARK_SEC), col = HUD_SPARK_COLOR[s.k];
        for (let i = 0; i < 5; i++) {
            const e = Math.max(0, k - i * 0.07), ee = e * e, u = 1 - ee;
            ctx.fillStyle = rgb(col, 0.9 - i * 0.17);
            ctx.beginPath();
            ctx.arc(u * u * s.x + 2 * u * ee * cx1 + ee * ee * ax, u * u * s.y + 2 * u * ee * cy1 + ee * ee * ay, dotR * (1 - i * 0.14), 0, Math.PI * 2);
            ctx.fill();
        }
    }
    ctx.restore();
}

function drawEnergyConsole() {
    const G = _hudGeo();
    // Lane stacking eases on gtime: active lanes slide down to the lowest free row.
    const dt = _hudLaneT < 0 ? 1 : Math.max(0, Math.min(0.1, gtime - _hudLaneT));
    _hudLaneT = gtime;
    let row = 0;
    for (const k of _HUD_LANES) {
        const on = _hudLaneState(k).on;
        if (on) {
            if (_hudLaneA[k] < 0.02) _hudLaneY[k] = row;   // appears in place, never slides in
            _hudLaneY[k] += (row - _hudLaneY[k]) * Math.min(1, dt * 10);
            row++;
        }
        _hudLaneA[k] += ((on ? 1 : 0) - _hudLaneA[k]) * Math.min(1, dt * 12);
    }
    _hudLanes(G);
    _hudFrenzy(G, dt);
    _hudMagazine(G);
    if (HULL_SCRATCHES > 0) _hudHull(G);
    _hudLaneSparks(G);
    _hudTagsDraw(G);
}

// First-contact tags (constants.js HUD_TAG_* doc): a word beside its element in the
// element's colour, fading in and out, shrunk to the room the element leaves. A dark
// outline instead of shadowBlur (the console never uses it); laid out left-aligned from
// measured width (WebKit dropped textAlign for Devanagari) on the alphabetic baseline from
// measured ink (visuals.md: WebKit places 'middle' differently).
function _hudTagsDraw(G) {
    let any = false;
    for (const k in hudTags) if (!hudTags[k].done) { any = true; break; }
    if (!any) return;
    const fa = FS * 0.019, fb = FS * 0.015, gap = FS * 0.016;
    const fit = (text, f, bold, maxW) => {
        ctx.font = `${bold ? 'bold ' : ''}${f}px ${FONT_UI}`;
        ctx.letterSpacing = bold ? trackPx(f * 0.08) : '0px';
        const w0 = ctx.measureText(text).width;
        if (maxW > 0 && w0 > maxW) {
            f *= maxW / w0;
            ctx.font = `${bold ? 'bold ' : ''}${f}px ${FONT_UI}`;
            ctx.letterSpacing = bold ? trackPx(f * 0.08) : '0px';
        }
        const m = ctx.measureText(text);
        return { w: m.width, asc: m.actualBoundingBoxAscent || f * 0.72 };
    };
    const put = (text, x, base) => {
        ctx.strokeText(text, x, base);
        ctx.fillText(text, x, base);
    };
    ctx.save();
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = 'rgba(0,0,0,0.65)';
    for (const k in hudTags) {
        const tg = hudTags[k];
        if (tg.done) continue;
        const age = gtime - tg.t;
        if (age < 0) continue;
        if (age > HUD_TAG_SEC) { tg.done = true; continue; }   // kept, so the run never tags it twice
        let x, y, maxW, clr, vis = 1, right = false, text = tg.a, lift = false;
        if (k === 'frenzy') {
            vis = _hudFzA;
            const yTop = G.baseY + G.lh / 2 - Math.max(56, H * 0.2);
            x = G.fzX + G.fzW / 2 + gap; y = yTop - G.iconS * 1.6;
            maxW = G.x1 - x;
            clr = coinTone(_fzToneKey(), 0.35);
        } else if (k === 'hull' || k === 'hull0') {
            // The hull's count is read live (a scrape inside the tag's life changes it), and
            // the last-wall warning takes the spot over.
            if (k === 'hull') {
                if (hudTags.hull0 && !hudTags.hull0.done && gtime >= hudTags.hull0.t) continue;
                text = `${T.hull} · ${T.hudLeft.replace('{n}', Math.max(0, hullScratches))}`;
            }
            x = G.hullX - G.iconS * 1.25; y = G.baseY - FS * 0.040;
            maxW = G.iconX - G.iconS * 1.6 - x;
            clr = k === 'hull0' ? 'rgb(255,110,110)' : coinTone('repair', 0.3);
        } else if (k === 'orange') {
            vis = bulletAmmo > 0 ? 1 : 0;
            x = G.rightX + G.iconS * 1.25; y = G.baseY - FS * 0.040; right = true;
            maxW = x - G.x1 - gap;
            clr = coinTone('orange', 0.3);
        } else {   // a power-up lane: right of its capsule, clear of the magazine on the bottom row
            vis = _hudLaneA[k] || 0;
            x = G.x1 + gap; y = G.baseY - (_hudLaneY[k] || 0) * G.pitch;
            maxW = ((_hudLaneY[k] || 0) < 0.5 && bulletAmmo > 0 ? _hudMagDims(G).left - gap : G.rightX) - x;
            lift = true;
            clr = coinTone(k, 0.3);
        }
        const a = Math.min(1, age / 0.18) * Math.min(1, (HUD_TAG_SEC - age) / 0.5) * vis;
        if (a < 0.02 || maxW <= 0) continue;
        ctx.globalAlpha = a;
        ctx.fillStyle = clr;
        let A = fit(text, fa, true, maxW);
        // Squeezed beside the magazine on the bottom row: above the whole lane stack instead,
        // clear of the other lanes' tags and of the magazine's own.
        if (lift && A.w < (fit(text, fa, true, 0).w) * 0.8) {
            let top = 0;
            for (const l of _HUD_LANES) if (_hudLaneA[l] > 0.02) top = Math.max(top, _hudLaneY[l]);
            y = G.baseY - (top + 1) * G.pitch;
            maxW = G.rightX - G.iconS * 7 - x;
            A = fit(text, fa, true, maxW);
        }
        ctx.lineWidth = Math.max(2, fa * 0.22);
        const baseA = y + A.asc / 2;
        put(text, right ? x - A.w : x, baseA);
        if (tg.b) {
            const B = fit(tg.b, fb, false, maxW);
            ctx.globalAlpha = a * 0.85;
            put(tg.b, right ? x - B.w : x, baseA + B.asc + fb * 0.55);
        }
    }
    ctx.letterSpacing = '0px';
    ctx.restore();
}

// ── YOUR INSTRUMENTS (HUD legibility concept E, 2026-10-11) ──────────────────
// The energy console explained element by element, each next to a small copy of how the
// console draws it. Opened from HOW IT WORKS's title-row link (_hiwHudRect) and from the
// death screen's "?" chip while the best is below TUTOR_BEST_MAX (_hudInfoChipRect); a tap
// outside closes it (input.js). Two columns - what keeps you alive, then the timed
// power-ups - content-sized and shrunk in steps until it clears the screen, like HOW IT
// WORKS. Words reuse the legend's captions (T.hiwCoins, T.hiwFrenzy) where they exist.
function drawHudInfo() {
    drawMenuBackdrop();
    const fzKey = _fzToneKey();
    const rows = [
        { k: 'frenzy', tk: fzKey,    head: T.hudStarMeter,          body: T.hiwFrenzy },
        { k: 'hull',   tk: 'repair', head: T.hull,                  body: T.hudHullBody },
        { k: 'gold',   tk: 'gold',   head: upperT(T.hiwCoins[0]),  body: T.hudGoldBody },
        { k: 'blue',   tk: 'blue',   head: upperT(T.hiwCoins[1]),  body: T.hudTimeLeft },
        { k: 'green',  tk: 'green',  head: upperT(T.hiwCoins[4]),  body: T.hudTimeLeft },
        { k: 'laser',  tk: 'laser',  head: upperT(T.hiwCoins[6]),  body: T.hudTimeLeft },
        { k: 'orange', tk: 'orange', head: upperT(T.hiwCoins[3]),  body: T.hudAmmoBody },
    ];
    const cols = [[0, 1, 2], [3, 4, 5, 6]];
    const panW = Math.min(W * 0.88, 800);
    let scale = 1, L;
    for (let iter = 0; iter < 14; iter++) {
        const k = scale;
        const fs = FS * 0.0165 * k, headFs = fs * 0.92, lh = fs * 1.3;
        const padX = FS * 0.034 * k, padTop = FS * 0.030 * k, titleH = FS * 0.040 * k, gap = FS * 0.018 * k;
        const colGap = FS * 0.040 * k, colW = (panW - padX * 2 - colGap) / 2;
        const gW = FS * 0.090 * k, textW = colW - gW - FS * 0.014 * k;
        ctx.font = `${fs}px ${FONT_UI}`;
        const lines = rows.map(r => _wrapLines(r.body, textW));
        const rowH = rows.map((r, i) => headFs * 1.35 + lines[i].length * lh);
        const colH = cols.map(c => c.reduce((sum, i) => sum + rowH[i], 0) + gap * (c.length - 1));
        const panH = padTop + titleH + gap * 1.4 + Math.max(...colH) + padTop;
        L = { fs, headFs, lh, padX, padTop, titleH, gap, colGap, colW, gW, textW, lines, rowH, panH, k };
        if (panH <= H * 0.92 || scale <= 0.6) break;
        scale *= 0.94;
    }
    const { fs, headFs, lh, padX, padTop, titleH, gap, colGap, colW, gW, textW, lines, rowH, panH, k } = L;
    const panX = W / 2 - panW / 2, panY = H / 2 - panH / 2;
    _hudInfoPanelRect = { x: panX, y: panY, w: panW, h: panH };
    drawMenuPanel(panX, panY, panW, panH, 14);

    ctx.save();
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    // Title, centred by measured width (WebKit dropped textAlign 'center' for Devanagari).
    let tf = titleH;
    ctx.font = `bold ${tf}px ${FONT_UI}`;
    let tw = ctx.measureText(T.hudInfoTitle).width;
    if (tw > panW - padX * 2) { tf *= (panW - padX * 2) / tw; ctx.font = `bold ${tf}px ${FONT_UI}`; tw = ctx.measureText(T.hudInfoTitle).width; }
    ctx.fillStyle = 'rgba(255,225,110,0.95)';
    ctx.fillText(T.hudInfoTitle, W / 2 - tw / 2, panY + padTop + titleH * 0.5);

    const iconS = FS * 0.015 * k, bar = Math.max(4, FS * 0.008 * k);
    // A small copy of the element as the console draws it, in a gW-wide box at (x, yc).
    const gauge = (r, x, yc) => {
        const ix = x + iconS * 1.1, g0 = x + iconS * 2.6, g1 = x + gW - iconS * 0.4;
        ctx.save(); ctx.translate(ix, yc); COIN_OBJECTS[r.k === 'hull' ? 'repair' : r.k](iconS, gtime, 0); ctx.restore();
        if (r.k === 'frenzy') {   // the meter, standing, 5 of 8 fields
            const bw = bar * 1.3, bh = Math.min(rowHMax * 0.8, iconS * 4), bx = g0 + bw / 2, yb = yc + bh / 2;
            ctx.beginPath(); ctx.roundRect(bx - bw / 2, yb - bh, bw, bh, bw / 2);
            ctx.fillStyle = coinTone(r.tk, 0, 0.10); ctx.fill();
            ctx.strokeStyle = coinTone(r.tk, 0, 0.30); ctx.lineWidth = 1; ctx.stroke();
            ctx.beginPath(); ctx.roundRect(bx - bw / 2, yb - bh * 5 / 8, bw, bh * 5 / 8, bw / 2);
            ctx.fillStyle = coinTone(r.tk, 0.2); ctx.fill();
            for (let i = 1; i < 8; i++) {
                const ny = Math.round(yb - bh * i / 8);
                ctx.fillStyle = i < 5 ? 'rgba(0,0,0,0.55)' : coinTone(r.tk, 0, 0.35);
                ctx.fillRect(bx - bw / 2, ny - 0.5, bw, 1);
            }
        } else if (r.k === 'hull') {   // two plates, as many as HULL_SCRATCHES gives
            const pw = Math.max(9, FS * 0.018 * k), ph = pw * 0.8;
            for (let i = 0; i < Math.max(1, HULL_SCRATCHES); i++) {
                const cx = g0 + pw / 2 + i * pw * 1.3, w = pw / 2, h = ph / 2, ch = w * 0.35;
                _hudPlatePath(cx, yc, w, h);
                ctx.fillStyle = coinTone('repair', 0.05); ctx.fill();
                ctx.strokeStyle = coinTone('repair', 0.6, 0.9); ctx.lineWidth = 1; ctx.stroke();
                ctx.fillStyle = coinTone('repair', 0.8, 0.7);
                ctx.fillRect(cx - w + ch * 1.4, yc - h * 0.62, (w - ch * 1.4) * 2, Math.max(1, h * 0.14));
            }
        } else if (r.k === 'orange') {   // a short magazine, three rounds left
            const rw = Math.max(3, FS * 0.0055 * k), rh = rw * 2.8, p = rw * 1.8;
            for (let i = 0; i < 5; i++) {
                const rx = g0 + i * p;
                ctx.beginPath(); ctx.roundRect(rx, yc - rh / 2, rw, rh, [rw / 2, rw / 2, 0, 0]);
                if (i >= 2) { ctx.fillStyle = coinTone('orange', 0.1); ctx.fill(); }
                else { ctx.strokeStyle = coinTone('orange', 0, 0.35); ctx.lineWidth = 1; ctx.stroke(); }
            }
        } else {   // a lane: gold opens from the centre, the timed ones run down from the right
            const tw2 = g1 - g0, fw = tw2 * 0.6, fx = r.k === 'gold' ? g0 + (tw2 - fw) / 2 : g0;
            _hudCapsule(g0, yc, tw2, bar);
            ctx.fillStyle = coinTone(r.tk, 0, 0.10); ctx.fill();
            ctx.strokeStyle = coinTone(r.tk, 0, 0.30); ctx.lineWidth = 1; ctx.stroke();
            _hudCapsule(fx, yc, fw, bar);
            ctx.fillStyle = coinTone(r.tk, 0.1); ctx.fill();
        }
    };
    const rowHMax = Math.max(...rowH);
    let y0 = panY + padTop + titleH + gap * 1.4;
    cols.forEach((c, ci) => {
        const x = panX + padX + ci * (colW + colGap);
        let y = y0;
        for (const i of c) {
            const r = rows[i], tx = x + gW + FS * 0.014 * k;
            gauge(r, x, y + rowH[i] / 2);
            // Head in the element's colour, shrunk to the text column like the legend's labels.
            let hf = headFs;
            ctx.font = `bold ${hf}px ${FONT_UI}`;
            ctx.letterSpacing = trackPx(hf * 0.1);
            const hw = ctx.measureText(r.head).width;
            if (hw > textW) { hf *= textW / hw; ctx.font = `bold ${hf}px ${FONT_UI}`; ctx.letterSpacing = trackPx(hf * 0.1); }
            ctx.fillStyle = coinTone(r.tk, 0.35, 0.95);
            ctx.fillText(r.head, tx, y + headFs * 0.6);
            ctx.letterSpacing = '0px';
            ctx.font = `${fs}px ${FONT_UI}`;
            ctx.fillStyle = 'rgba(220,225,245,0.88)';
            lines[i].forEach((ln, j) => ctx.fillText(ln, tx, y + headFs * 1.35 + lh * (j + 0.5)));
            y += rowH[i] + gap;
        }
    });
    ctx.restore();
}


function drawHUD() {
    const theme = getTheme();
    // Approach (approach.js): no score yet - the run starts counting in the cave.
    if (phase !== 'title' && approachLeft > 0) { drawApproachBanner(theme); drawWorldIntro(theme, 0); return; }

    // ── HUD ───────────────────────────────────────────────────────────
    ctx.textAlign    = 'center';
    ctx.textBaseline = 'top';

    // Score / BEST / next-skin-nudge cascade top to bottom off `hudY`, each line's Y
    // derived from the actual rendered size of the one above it, not independent fixed
    // H-fractions. Those used to be tuned by eye against one reference device (956x440pt)
    // -- fine for that exact aspect ratio, but UI_H only floors font *size* at a 600px
    // reference, not vertical *position*, so a shorter-but-similarly-wide screen (e.g.
    // iPhone 12 mini, 812x375pt) got the same big score digits with proportionally less
    // real H to fit the fixed-fraction gaps in, and the lines nearly touched again. A
    // cascade clears the line above it by construction on any aspect ratio, and also
    // means adding a new line here later can't silently collide with one that already
    // seemed to have a safe fixed offset.
    // 0.085 -> 0.072 with the switch to JetBrains Mono (fonts.js): its figures are ~28%
    // taller than Courier's at the same font size, so this keeps the live score's on-screen
    // digit height (and the slice of ceiling it covers) about where it was.
    const scoreFsz = FS * 0.072;
    // Top of the score's INK (not of an em box, see below). 0.03 was a 'top'-baseline
    // value that included the font's internal leading; as an ink edge it put the digits
    // on the cave's frame line.
    let hudY = H * 0.05;

    // Score and BEST are placed on the ALPHABETIC baseline from measured ink, never on
    // textBaseline 'top'. 'top' is the em-box top, and WebKit and Chromium disagree about
    // where that is for fonts with a tall em box like Chakra Petch / JetBrains Mono
    // (fonts.js): on an iPhone 12 mini the score's ink started ~15pt lower than in Chrome,
    // pushing BEST down into the world intro banner (reported 2026-09-16). The alphabetic
    // baseline and actualBoundingBoxAscent/Descent are defined the same in both engines.
    // Measured on all digits, so the layout never depends on the live value.
    ctx.textBaseline = 'alphabetic';
    ctx.font = `bold ${scoreFsz}px ${FONT_NUM}`;
    const scoreM    = ctx.measureText('0123456789');
    const scoreAsc  = scoreM.actualBoundingBoxAscent  || scoreFsz * 0.73;
    const scoreDesc = scoreM.actualBoundingBoxDescent || 0;
    const scoreBase = hudY + scoreAsc;
    const scoreMidY = scoreBase - scoreAsc / 2;
    _hudScoreAnchor.x = W / 2; _hudScoreAnchor.y = scoreMidY;
    let scoreW = 0;
    if (phase === 'play') {
        const nearPB = best > 0 && score >= best - 5;
        // Swallow pulse when a coin spark lands or a near-miss pays (update.js hudBump):
        // 0 -> 1 -> 0 over HUD_BUMP_SEC, scaling the digits about their own centre and
        // warming them toward gold, so a bonus reads differently from plain distance.
        const bumpK  = hudBump > 0 ? Math.sin((1 - hudBump) * Math.PI) : 0;
        // Through a star the digits glow in the ship's light and every smash pumps them
        // toward white (constants.js FRENZY_WASH_* doc); a star outranks the near-PB gold.
        const fzLit  = frenzyTime > 0;
        const fzClr  = fzLit ? (SKINS[activeSkin] || SKINS[0]).shadow : null;
        const inkClr = fzLit ? lerpClr(lerpClr(fzClr, [255, 255, 255], 0.35), [255, 255, 255], bumpK)
                     : nearPB ? [255, 230, 80] : lerpClr([215, 235, 255], [255, 226, 120], bumpK);
        ctx.fillStyle   = rgb(inkClr, 0.96);
        ctx.shadowColor = fzLit ? rgb(fzClr, 0.85)
                        : nearPB || bumpK > 0.05 ? `rgba(255,200,40,${nearPB ? 0.80 : 0.6 * bumpK})` : 'rgba(0,0,0,0.85)';
        ctx.shadowBlur  = fzLit ? 14 + 10 * bumpK : nearPB ? 18 : 5 + 10 * bumpK;
        ctx.save();
        ctx.translate(W / 2, scoreMidY);
        ctx.scale(1 + 0.12 * bumpK, 1 + 0.12 * bumpK);
        ctx.fillText(score, 0, scoreAsc / 2);
        ctx.restore();
        ctx.shadowBlur  = 0;
        scoreW = ctx.measureText(String(score)).width;
        if (fzLit) {   // the star, left of the digits (the combo chip owns the right side)
            ctx.save();
            ctx.translate(W / 2 - scoreW / 2 - scoreFsz * 0.45, scoreMidY);
            ctx.globalAlpha = _frenzyFlicker();
            COIN_OBJECTS.frenzy(scoreFsz * 0.30, gtime, 0);
            ctx.restore();
        }
    }
    hudY = scoreBase + scoreDesc + scoreFsz * 0.16;

    // Record rail: a thin gauge from 0 to the all-time best, so the number has a scale
    // mid-run (the debriefing already gives it one after death). Fills in the score's own
    // ink, turns the ON FIRE orange once the day's bar is beaten and gold once the record
    // itself falls (update.js onFire / pbPassed), with a gold tick marking the record.
    if (best > 0 && phase === 'play') {
        const railW = Math.max(scoreFsz * 2.4, W * 0.10);
        const railH = Math.max(2, FS * 0.0035);
        const railX = W / 2 - railW / 2;
        const prog  = Math.min(1, score / best);
        ctx.fillStyle = 'rgba(255,255,255,0.14)';
        ctx.fillRect(railX, hudY, railW, railH);
        if (pbPassed) {
            const pulse = 0.75 + 0.25 * Math.sin(gtime * 5);
            ctx.fillStyle   = `rgba(255,214,70,${pulse})`;
            ctx.shadowColor = 'rgba(255,200,40,0.8)';
            ctx.shadowBlur  = 8;
        } else {
            ctx.fillStyle = onFire ? 'rgba(255,150,50,0.92)' : 'rgba(215,235,255,0.72)';
        }
        ctx.fillRect(railX, hudY, railW * prog, railH);
        ctx.shadowBlur = 0;
        ctx.fillStyle = 'rgba(255,214,70,0.95)';
        ctx.fillRect(railX + railW - 1, hudY - railH * 1.5, 2, railH * 4);
        hudY += railH + H * 0.014;
    }

    // Combo chip beside the score: the multiplier plus a bar draining over the combo
    // window, replacing the "x3" notif that used to float next to the coin (systems.js).
    // Pops in when the multiplier climbs. Right of the score's live width, centred on the
    // digits, so it never overlaps them whatever the score's length.
    if (phase === 'play' && coinCombo > 1 && coinComboTimer > 0) {
        if (coinCombo !== _hudLastCombo) { _hudLastCombo = coinCombo; _hudComboPopT = gtime; }
        const popK  = Math.min(1, Math.max(0, (gtime - _hudComboPopT) / 0.18));
        const scale = 1 + 0.25 * (1 - popK);
        const cf    = scoreFsz * 0.36;
        ctx.font    = `bold ${cf}px ${FONT_NUM}`;
        const txt   = `\u00d7${coinCombo}`;
        const tm    = ctx.measureText(txt);
        const tAsc  = tm.actualBoundingBoxAscent || cf * 0.72;
        const chipH = tAsc + cf * 0.95, chipW = tm.width + cf * 0.9;
        const chipX = W / 2 + scoreW / 2 + scoreFsz * 0.24;
        const warn  = coinComboTimer < 0.5 ? 0.55 + 0.45 * Math.sin(gtime * 18) : 1;
        ctx.save();
        ctx.translate(chipX + chipW / 2, scoreMidY);
        ctx.scale(scale, scale);
        ctx.beginPath();
        ctx.roundRect(-chipW / 2, -chipH / 2, chipW, chipH, chipH * 0.28);
        ctx.fillStyle   = 'rgba(255,200,40,0.12)';
        ctx.fill();
        ctx.strokeStyle = `rgba(255,214,70,${0.85 * warn})`;
        ctx.lineWidth   = 1.4;
        ctx.stroke();
        ctx.textAlign   = 'center';
        ctx.fillStyle   = `rgba(255,226,110,${warn})`;
        ctx.fillText(txt, 0, -chipH / 2 + cf * 0.32 + tAsc);
        const barW = (chipW - chipH * 0.5) * Math.min(1, coinComboTimer / Math.max(0.01, coinComboWindow));
        ctx.fillStyle = `rgba(255,214,70,${0.85 * warn})`;
        ctx.fillRect(-(chipW - chipH * 0.5) / 2, chipH / 2 - cf * 0.24, barW, Math.max(1.5, cf * 0.09));
        ctx.restore();
    } else if (coinCombo <= 1) {
        _hudLastCombo = coinCombo;
    }

    if (best > 0 && phase === 'play') {
        const bestFsz = FS * 0.025;
        ctx.font        = `${bestFsz}px ${FONT_UI}`;
        const bestStr   = `${T.best}  ${best}`;
        const bm        = ctx.measureText(bestStr);
        const bestBase  = hudY + (bm.actualBoundingBoxAscent || bestFsz * 0.72);
        ctx.fillStyle   = 'rgba(170,195,255,0.90)';
        ctx.shadowColor = 'rgba(0,0,0,0.85)';
        ctx.shadowBlur  = 4;
        ctx.fillText(bestStr, W/2, bestBase);
        ctx.shadowBlur  = 0;
        hudY = bestBase + (bm.actualBoundingBoxDescent || 0) + H * 0.014;
    }
    ctx.textBaseline = 'top';

    // Coin sparks in flight (constants.js HUD_SPARK_*): a quadratic arc from the pickup
    // point, lifted above both ends, easing IN so the spark accelerates into the score and
    // reads as absorbed. Additive dots with a short trail instead of shadowBlur, which is
    // the expensive call on WKWebView.
    if (phase === 'play' && hudSparks.length) {
        const ax = _hudScoreAnchor.x, ay = _hudScoreAnchor.y;
        const dotR = Math.max(2.5, FS * 0.009);
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        for (const s of hudSparks) {
            const cx1 = (s.x + ax) / 2, cy1 = Math.min(s.y, ay) - H * 0.12;
            const k   = Math.min(1, s.t / HUD_SPARK_SEC);
            for (let i = 0; i < 5; i++) {
                const e = Math.max(0, k - i * 0.07); const ee = e * e;
                const u = 1 - ee;
                const x = u * u * s.x + 2 * u * ee * cx1 + ee * ee * ax;
                const y = u * u * s.y + 2 * u * ee * cy1 + ee * ee * ay;
                ctx.fillStyle = rgb(s.col, 0.9 - i * 0.17);
                ctx.beginPath(); ctx.arc(x, y, dotR * (1 - i * 0.14), 0, Math.PI * 2); ctx.fill();
            }
        }
        ctx.restore();
    }

    // Next skin nudge - faint pulsing hint when this run's banked-so-far shards would
    // cross the next unlock (shards + runCoins, since the actual bank happens at death).
    // Only for a tier whose stardustGate (constants.js) is already met -- otherwise
    // "3 TO VOID" would read as imminent when the calendar, not shards, is still the
    // actual blocker.
    if (phase === 'play') {
        const nextSkin = SKINS.find((sk, i) => sk.cost && !(unlockedSkins & (1 << i))
            && (!sk.stardustGate || stardust >= sk.stardustGate));
        if (nextSkin) {
            const projected = shards + runCoins;
            const remaining = nextSkin.cost - projected;
            if (remaining > 0 && remaining <= 15) {
                const [sr, sg, sb] = nextSkin.shadow;
                const pulse = 0.28 + 0.18 * Math.sin(gtime * 2.8);
                ctx.font      = `${FS*0.020}px ${FONT_UI}`;
                ctx.fillStyle = `rgba(${sr},${sg},${sb},${pulse})`;
                ctx.fillText(`${remaining} ${T.toSkin} ${nextSkin.name}`, W/2, hudY);
            }
        }
    }

    // Energy console: power-up lanes, magazine and hull plates along the bottom edge.
    if (phase === 'play') drawEnergyConsole();

    drawWorldIntro(theme, hudY + FS * 0.030);

    // Milestone flash
    if (milestoneFlash > 0 && phase === 'play') {
        const mfa = milestoneFlash;
        ctx.save();
        ctx.textAlign    = 'center';
        // Same rule as the world banner: measured ink on the alphabetic baseline, centred
        // on the old H*0.28 slot but never above the HUD stack (hudY), which it covered
        // on a 375pt-tall screen once the record rail joined the stack.
        ctx.textBaseline = 'alphabetic';
        ctx.font         = `bold ${FS*0.11}px ${FONT_UI}`;
        const msAsc      = ctx.measureText(milestoneText).actualBoundingBoxAscent || FS * 0.11 * 0.72;
        ctx.fillStyle    = `rgba(255,225,65,${mfa})`;
        ctx.shadowColor  = `rgba(255,180,0,${mfa * 0.9})`;
        ctx.shadowBlur   = 28;
        ctx.fillText(milestoneText, W/2, Math.max(H * 0.28 + msAsc / 2, hudY + FS * 0.03 + msAsc));
        ctx.shadowBlur   = 0;
        ctx.restore();
    }
}

// World intro banner -- "WORLD n: Name", shown briefly at the start of each run. It starts
// over the approach once the mouth has passed mid-screen (approachStep) and runs on into the
// cave. minBase: the lowest baseline the HUD stack above leaves free.
// Scan line (2026-09-29, variant E of https://claude.ai/artifact/UikWNMwTEQ4N53oqRskeam, the
// user left the pick to Claude): a thin line in the day's colour draws out from the centre, the
// title unfolds upward out of it and the planet line downward; at the end both fold back in
// and the line retracts. Clip rects over the whole string, never per letter (Arabic, Hindi).
// Before, the banner popped in at full strength and only faded out.
const WORLD_INTRO_LINE_SEC  = 0.25;   // the line draws out
const WORLD_INTRO_OPEN_AT   = 0.2;    // s into the banner the unfold starts
const WORLD_INTRO_OPEN_SEC  = 0.4;
const WORLD_INTRO_CLOSE_SEC = 0.3;    // fold starts this + WORLD_INTRO_LINE_OUT before the end
const WORLD_INTRO_LINE_OUT  = 0.22;   // the line retracts over the last this many s
const WORLD_INTRO_LINE_REST = 0.35;   // line alpha while the banner is open (a separator)
let _introY = 0, _introPrevT = 0;
function drawWorldIntro(theme, minBase) {
    if (!(levelIntroT > 0 && phase === 'play')) return;
    const it = LEVEL_INTRO_DUR - levelIntroT;
    const eOut = x => 1 - (1 - x) ** 3, eIn = x => x * x * x;
    const cl = x => Math.min(1, Math.max(0, x));
    const lineIn  = eOut(cl(it / WORLD_INTRO_LINE_SEC));
    const lineOut = eIn(cl((it - (LEVEL_INTRO_DUR - WORLD_INTRO_LINE_OUT)) / WORLD_INTRO_LINE_OUT));
    const open    = eOut(cl((it - WORLD_INTRO_OPEN_AT) / WORLD_INTRO_OPEN_SEC))
                  * (1 - eIn(cl((it - (LEVEL_INTRO_DUR - WORLD_INTRO_LINE_OUT - WORLD_INTRO_CLOSE_SEC)) / WORLD_INTRO_CLOSE_SEC)));
    ctx.save();
    ctx.textAlign    = 'center';
    // Alphabetic baseline from measured ink (see the score cascade above for why not
    // 'middle'/'top'), centred on the old H*0.30 slot, but never above the HUD stack:
    // on a 375pt-tall screen that slot sat on top of the BEST line. minBase is the bottom
    // of the stack plus one nudge line's height, kept free in case the skin hint shows
    // (0 over the approach, which draws no stack).
    ctx.textBaseline = 'alphabetic';
    ctx.font         = `bold ${FS*0.045}px ${FONT_UI}`;
    const introStr   = `${T.level} ${LEVEL_NUM}: ${WORLD_NAME.toUpperCase()}`;
    const introM     = ctx.measureText(introStr);
    const introAsc   = introM.actualBoundingBoxAscent || FS * 0.045 * 0.72;
    // The banner starts over the approach, which has no HUD stack, and the stack arrives
    // with the cave while it is still up: glide to the new slot instead of jumping. The
    // banner's own clock gives the step (a restart snaps).
    const introTarget = Math.max(H * 0.30 + introAsc / 2, minBase + introAsc);
    const introStep   = _introPrevT - levelIntroT;
    _introY = introStep < 0 || introStep > 0.25 ? introTarget : _introY + (introTarget - _introY) * Math.min(1, introStep * 10);
    _introPrevT = levelIntroT;
    const introBase  = _introY;
    const planetBase = introBase + (introM.actualBoundingBoxDescent || 0) + FS * 0.042;
    const planetFs   = FS * 0.024;
    const lineY      = (introBase + planetBase - planetFs * 0.72) / 2;   // between the two lines
    const planetClr  = lerpClr(theme.wallBase, [255, 255, 255], 0.4);
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, lineY - (lineY - introBase + introAsc + 24) * open, W, (lineY - introBase + introAsc + 24) * open);
    ctx.clip();
    ctx.shadowColor  = 'rgba(90,140,255,0.85)';
    ctx.shadowBlur   = 20;
    ctx.fillStyle    = 'rgb(200,222,255)';
    ctx.fillText(introStr, W/2, introBase);
    ctx.restore();
    // Planet line -- today's WEEKDAY_PALETTES entry (constants.js) named after a
    // real (mostly) celestial body matching that day's rock color, so the banner
    // reads as "which world is this, and what's it made of" rather than just a
    // difficulty-ramp label. Colored with that same day's wallBase (the bright
    // accent already used for the wall glow elsewhere in this file) so the name
    // itself visually IS the day's rock, not just a caption next to it. Smaller
    // than the level line above and unfolds on the same `open` clock, so it still
    // reads as a subtitle, not a second headline.
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, lineY, W, (planetBase - lineY + planetFs * 0.3 + 12) * open);
    ctx.clip();
    ctx.font        = `${planetFs}px ${FONT_UI}`;
    // Lightened toward white (matches the title screen's planet line) so the
    // name reads clearly even on the darker-accent days, not just a dim caption.
    ctx.shadowColor = rgb(theme.wallBase, 0.9);
    ctx.shadowBlur  = 12;
    ctx.fillStyle   = rgb(planetClr, 1);
    ctx.fillText(`${T.planet} ${WEEKDAY_PALETTES[weekdayIndex(_tunlActiveDate())].planet.toUpperCase()}`, W/2, planetBase);
    ctx.restore();
    // The scan line, a little wider than the longer of the two lines.
    ctx.font = `${planetFs}px ${FONT_UI}`;
    const lineW = (Math.max(introM.width, ctx.measureText(`${T.planet} ${WEEKDAY_PALETTES[weekdayIndex(_tunlActiveDate())].planet.toUpperCase()}`).width) + FS * 0.05)
                * lineIn * (1 - lineOut);
    if (lineW > 0.5) {
        ctx.shadowColor = rgb(theme.wallBase, 0.9);
        ctx.shadowBlur  = 10;
        ctx.fillStyle   = rgb(planetClr, 1 + (WORLD_INTRO_LINE_REST - 1) * open);
        ctx.fillRect(W / 2 - lineW / 2, lineY - 0.75, lineW, 1.5);
    }
    ctx.shadowBlur   = 0;
    ctx.restore();
}

// CONCEPT A icon rail glyphs, hand-drawn as vector paths instead of Unicode/
// emoji characters. A mix of plain-text symbols (checkbox/gear/sword) and
// colour emoji (trophy/cart) rendered at visibly different sizes and weights
// even at the same font-size -- the emoji ignore fillStyle entirely (their own
// fixed palette), so only the trophy and cart ever showed any colour while
// the rest were flat outline glyphs. Drawing all five as simple strokes in
// one shared colour/line-width (the same treatment shipPath()/drawShip() give
// every ship, rather than leaning on a font) guarantees they read as one
// consistent icon family regardless of platform font/emoji rendering.
function drawRailIcon(key, cx, cy, r, color, lineW) {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.fillStyle   = color;
    ctx.lineWidth   = lineW;
    ctx.lineCap     = 'round';
    ctx.lineJoin    = 'round';
    switch (key) {
        case 'missions': {
            // Checklist: rounded-square outline + checkmark.
            const s = r * 1.3;
            ctx.beginPath();
            ctx.roundRect(cx - s / 2, cy - s / 2, s, s, s * 0.22);
            ctx.stroke();
            ctx.beginPath();
            ctx.moveTo(cx - s * 0.28, cy + s * 0.02);
            ctx.lineTo(cx - s * 0.06, cy + s * 0.24);
            ctx.lineTo(cx + s * 0.32, cy - s * 0.22);
            ctx.stroke();
            break;
        }
        case 'leaderboard': {
            // Ascending bars -- a small podium/ranking chart.
            const bw = r * 0.40, gap = r * 0.16;
            const baseY = cy + r * 0.60;
            const heights = [r * 0.58, r * 1.05, r * 0.80];
            const totalW = bw * 3 + gap * 2;
            let x = cx - totalW / 2;
            for (const h of heights) {
                ctx.beginPath();
                ctx.roundRect(x, baseY - h, bw, h, bw * 0.25);
                ctx.fill();
                x += bw + gap;
            }
            break;
        }
        case 'challenge': {
            // Crossed swords -- a bare X read as a close/cancel button rather
            // than a duel (direct feedback). Each blade now gets a crossguard
            // tick near the middle and a pommel dot at its hilt end (the two
            // bottom-outer corners), tips pointing to the two top-outer
            // corners, so the shape reads as swords rather than an X.
            const L = r * 1.1;
            const blades = [
                [cx - L * 0.55, cy - L * 0.55, cx + L * 0.55, cy + L * 0.55],
                [cx + L * 0.55, cy - L * 0.55, cx - L * 0.55, cy + L * 0.55],
            ];
            for (const [tx, ty, hx, hy] of blades) {
                ctx.beginPath();
                ctx.moveTo(tx, ty);
                ctx.lineTo(hx, hy);
                ctx.stroke();
                // Crossguard: a short perpendicular tick partway from tip to hilt.
                const t = 0.60;
                const gx = tx + (hx - tx) * t, gy = ty + (hy - ty) * t;
                const dx = hx - tx, dy = hy - ty, len = Math.hypot(dx, dy);
                const nx = -dy / len, ny = dx / len;
                const gw = r * 0.30;
                ctx.beginPath();
                ctx.moveTo(gx - nx * gw, gy - ny * gw);
                ctx.lineTo(gx + nx * gw, gy + ny * gw);
                ctx.stroke();
                // Pommel.
                ctx.beginPath();
                ctx.arc(hx, hy, r * 0.09, 0, Math.PI * 2);
                ctx.fill();
            }
            break;
        }
        case 'shop': {
            // Shopping bag: trapezoid body + arc handle.
            const w0 = r * 0.85, w1 = r * 1.15, h = r * 1.05;
            const top = cy - h * 0.35, bot = cy + h * 0.65;
            ctx.beginPath();
            ctx.moveTo(cx - w0 / 2, top);
            ctx.lineTo(cx - w1 / 2, bot);
            ctx.lineTo(cx + w1 / 2, bot);
            ctx.lineTo(cx + w0 / 2, top);
            ctx.closePath();
            ctx.stroke();
            ctx.beginPath();
            ctx.arc(cx, top - r * 0.06, w0 * 0.34, Math.PI * 1.15, Math.PI * 1.85);
            ctx.stroke();
            break;
        }
        case 'settings': {
            // Gear: circle + teeth.
            const rr = r * 0.52, toothLen = r * 0.30, teeth = 8;
            for (let t = 0; t < teeth; t++) {
                const ang = (t / teeth) * Math.PI * 2;
                ctx.beginPath();
                ctx.moveTo(cx + Math.cos(ang) * rr, cy + Math.sin(ang) * rr);
                ctx.lineTo(cx + Math.cos(ang) * (rr + toothLen), cy + Math.sin(ang) * (rr + toothLen));
                ctx.stroke();
            }
            ctx.beginPath();
            ctx.arc(cx, cy, rr, 0, Math.PI * 2);
            ctx.stroke();
            ctx.beginPath();
            ctx.arc(cx, cy, rr * 0.40, 0, Math.PI * 2);
            ctx.stroke();
            break;
        }
    }
    ctx.restore();
}

// Shared submenu look (Missions, Ships, Settings, Shop, currency info, notif prompt).
// Frosted glass, the way iOS materials and Alto's Odyssey do it: the scene behind the
// menu is blurred and tinted, and the card itself stays quiet - a translucent body, a
// light rim that fades down, one bright hairline on top. No painted gloss.
//
// The blur is a SNAPSHOT, not a per-frame filter: the first backdrop frame of a menu
// shrinks the canvas to ~1/8 size by repeated halving (each 2x step averages cleanly;
// one big drawImage step in WebKit just drops pixels, which rendered as blocky mosaic
// on iOS), then box-blurs that small image in JS once. ctx.filter is deliberately not
// used: WKWebView does not support it on canvas, so the look would differ per device.
// Every later frame just stretches the small image. A menu that was not drawn in the
// previous frame re-captures, so reopening shows the current scene. Counted in frames,
// not ms: with a 250 ms rule a device slower than 4 fps re-captured on every frame, and
// the capture (a GPU readback + the JS blur, ~190 ms on a Lenovo Tab M10) kept it there.
// Slots are counted per frame (reset in draw()), so a menu opened over another menu
// blurs the menu below it instead of reusing the first one's snapshot.
const _menuBlur = [];
let _menuBlurSlot = 0, _menuBlurFrame = 0;
function _boxBlurRGBA(px, w, h, rad) {
    const tmp = new Uint8ClampedArray(px.length);
    const pass = (src, dst, horiz) => {
        const n = horiz ? w : h, m = horiz ? h : w, span = rad * 2 + 1;
        for (let j = 0; j < m; j++) {
            for (let c = 0; c < 4; c++) {
                let acc = 0;
                for (let i = -rad; i <= rad; i++) {
                    const ii = Math.min(n - 1, Math.max(0, i));
                    acc += src[(horiz ? (j * w + ii) : (ii * w + j)) * 4 + c];
                }
                for (let i = 0; i < n; i++) {
                    dst[(horiz ? (j * w + i) : (i * w + j)) * 4 + c] = acc / span;
                    const add = Math.min(n - 1, i + rad + 1), sub = Math.max(0, i - rad);
                    acc += src[(horiz ? (j * w + add) : (add * w + j)) * 4 + c]
                         - src[(horiz ? (j * w + sub) : (sub * w + j)) * 4 + c];
                }
            }
        }
    };
    for (let k = 0; k < 2; k++) { pass(px, tmp, true); pass(tmp, px, false); }
}
function _captureMenuBlur(entry) {
    const sw = Math.max(1, Math.ceil(W / 8)), sh = Math.max(1, Math.ceil(H / 8));
    entry.steps = entry.steps || [];
    let src = cv, srcW = cv.width, srcH = cv.height, si = 0;
    while (srcW / 2 >= sw * 1.5) {
        const c = entry.steps[si] || (entry.steps[si] = document.createElement('canvas'));
        c.width = Math.max(1, Math.round(srcW / 2)); c.height = Math.max(1, Math.round(srcH / 2));
        const g = c.getContext('2d');
        g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
        g.drawImage(src, 0, 0, srcW, srcH, 0, 0, c.width, c.height);
        src = c; srcW = c.width; srcH = c.height; si++;
    }
    const out = entry.cv || document.createElement('canvas');
    out.width = sw; out.height = sh;
    const g = out.getContext('2d');
    g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
    g.drawImage(src, 0, 0, srcW, srcH, 0, 0, sw, sh);
    try {
        const img = g.getImageData(0, 0, sw, sh);
        _boxBlurRGBA(img.data, sw, sh, 3);
        g.putImageData(img, 0, 0);
    } catch (e) { /* tainted canvas: keep the averaged downscale, still soft */ }
    entry.cv = out;
}

function drawMenuBackdrop(alpha) {
    const k = alpha == null ? 1 : alpha;
    const slot = _menuBlurSlot++;
    const entry = _menuBlur[slot] || (_menuBlur[slot] = { cv: null, steps: null, frame: -2 });
    if (!entry.cv || entry.frame < _menuBlurFrame - 1) _captureMenuBlur(entry);
    entry.frame = _menuBlurFrame;

    ctx.save();
    ctx.globalAlpha = k;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(entry.cv, 0, 0, W, H);
    ctx.restore();

    const acc = getTheme().wallBase;
    ctx.fillStyle = `rgba(4,6,18,${0.52 * k})`;
    ctx.fillRect(0, 0, W, H);
    // A soft layer (_softLayer): baked at full strength, k rides globalAlpha.
    _softLayer('menuVignette', rgb(acc), 0, 0, W, H, 4, k, (g) => {
        const gr = g.createRadialGradient(W / 2, H / 2, 0, W / 2, H / 2, Math.hypot(W, H) * 0.6);
        gr.addColorStop(0,   rgb(acc, 0.08));
        gr.addColorStop(0.55, 'rgba(0,0,0,0)');
        gr.addColorStop(1,   'rgba(0,0,0,0.50)');
        g.fillStyle = gr;
        g.fillRect(0, 0, W, H);
    });
}

function drawMenuPanel(x, y, w, h, r) {
    const acc = lerpClr(getTheme().wallBase, [255, 255, 255], 0.30);

    // Drop shadow + body: a baked draw (_bakedDraw), the blur was ~20 ms a frame on a Mali.
    _bakedDraw(`panel|${x},${y},${w},${h},${r}`, x, y, x + w, y + h, 24 * 2 + 8, (g) => {
        g.shadowColor   = 'rgba(0,0,0,0.45)';
        g.shadowBlur    = 24;
        g.shadowOffsetY = 8;
        const fill = g.createLinearGradient(0, y, 0, y + h);
        fill.addColorStop(0, 'rgba(26,32,64,0.62)');
        fill.addColorStop(1, 'rgba(10,12,30,0.74)');
        g.fillStyle = fill;
        g.beginPath(); g.roundRect(x, y, w, h, r); g.fill();
    });

    // A faint lift of the day colour at the top, so the glass picks up the day's light.
    ctx.save();
    ctx.beginPath(); ctx.roundRect(x, y, w, h, r); ctx.clip();
    const lift = ctx.createLinearGradient(0, y, 0, y + Math.min(h, 140));
    lift.addColorStop(0, rgb(acc, 0.10));
    lift.addColorStop(1, rgb(acc, 0));
    ctx.fillStyle = lift;
    ctx.fillRect(x, y, w, Math.min(h, 140));
    ctx.restore();

    const edge = ctx.createLinearGradient(0, y, 0, y + h);
    edge.addColorStop(0,    'rgba(255,255,255,0.30)');
    edge.addColorStop(0.25, 'rgba(255,255,255,0.10)');
    edge.addColorStop(1,    'rgba(255,255,255,0.05)');
    ctx.strokeStyle = edge;
    ctx.lineWidth   = 1;
    ctx.beginPath(); ctx.roundRect(x + 0.5, y + 0.5, w - 1, h - 1, r); ctx.stroke();

    const hl = ctx.createLinearGradient(x + r, 0, x + w - r, 0);
    hl.addColorStop(0,   'rgba(255,255,255,0)');
    hl.addColorStop(0.5, 'rgba(255,255,255,0.40)');
    hl.addColorStop(1,   'rgba(255,255,255,0)');
    ctx.fillStyle = hl;
    ctx.fillRect(x + r, y + 0.5, w - 2 * r, 1);
}

// The next ship still waiting on days rather than shards: the lowest locked tier whose
// `stardustGate` (constants.js Stardust block) is not met yet. Null once every gate is
// behind the player -- then stardust has nothing left to open and the UI says nothing.
// Used by the arrival card, the ALL SHIPS wallet and the stardust path.
function nextStardustGoal() {
    for (let i = 0; i < SKINS.length; i++) {
        if (unlockedSkins & (1 << i)) continue;
        const gate = SKINS[i].stardustGate || 0;
        if (gate > stardust) return { idx: i, name: SKINS[i].name, gate: gate };
    }
    return null;
}

// Centred by measured width, drawn left-aligned: WebKit drops textAlign 'center' for
// Devanagari and starts the text at x instead (all fonts, all baselines; Chromium is right).
// On the Hindi title the world line ran into the hero ring and the ALL SHIPS label out of
// its pill (874x402, 2026-10-15). Restores textAlign 'center' for the caller.
function fillTextCentred(text, x, y) {
    ctx.textAlign = 'left';
    ctx.fillText(text, x - ctx.measureText(text).width / 2, y);
    ctx.textAlign = 'center';
}

function drawTitleScreen() {
    // In landscape (W > H*1.15) use a two-column layout to avoid vertical crowding.
    // In portrait keep a centered stack but anchor the skin picker to the bottom.
    const LAND   = W > H * 1.15;
    // Was 0.28 -- direct feedback that there's still a lot of unused space toward the
    // top-left of the title screen. Shifted left by the same amount (0.05W) the death
    // screen's left column moved for the same reason. 0.23 -> 0.25: nudged back
    // toward centre a little, symmetrically with infoX below -- 0.23 left the empty
    // centre gap between the two columns reading as slightly too wide/dead relative
    // to the panels themselves.
    const titleX = LAND ? W * 0.25 : W / 2;
    // Mirrors titleX around the screen's own centre (1 - titleX's fraction) rather
    // than a separately-picked fraction -- was 0.71, pulling the right column 6% of
    // W toward centre with nothing to its own edge pulling back, so the two columns
    // read as one composition shifted left, not a centred pair (more empty margin on
    // the right than the left). Safe against the ship-grid clamp (cx1 in the LAND
    // block below) down to W ~ 690px, well under LAND mode's own H*1.15 floor.
    const infoX  = LAND ? W * 0.75 : W / 2;
    const a      = Math.min(1, titleT * 4);
    const sh     = (blur, col = 'rgba(0,0,0,0.90)') => { ctx.shadowColor = col; ctx.shadowBlur = blur; };

    ctx.textBaseline = 'middle';

    // Darken the scene so the card pops
    ctx.fillStyle = `rgba(4,4,14,${a * 0.55})`;
    ctx.fillRect(0, 0, W, H);

    // Was 0.33 -- shifted up with titleX above, same reasoning. Every other left-
    // column Y anchor below (subtitle/tap-text/settings-button/missions) keeps its
    // old gap from this one, so the whole block moves up together rather than only
    // the logo, which would otherwise crowd into the subtitle beneath it.
    const logoY = LAND ? H * 0.24 - 11 : H/2 - H*0.12;

    // CONCEPT A (Dock & Drawer) layout. Only two pieces of the old ship-panel
    // geometry survive into this rewrite: whether there's anything ship-related
    // worth showing yet, and the grid's column count (still used inside the
    // ALL SHIPS picker sheet below). Every other measurement the old two-column
    // layout needed (dotR1/dotGap1/dotY1/dotY2/cx1/cx2/dividerX/...) existed only
    // to keep the missions list, the stat block and the ship grid from colliding
    // while sharing one screen -- since all three now live behind a tap instead
    // of competing for the same space, that geometry has nothing left to solve.
    const showShipPanel = best > 0 || unlockedSkins > 1;
    const GRID_COLS = 4;
    const nGridRows = Math.ceil(SKINS.length / GRID_COLS);

    // Today's rock (WEEKDAY_PALETTES wallBase) is the title screen's one accent - the
    // same rule the 13.0 debriefing follows. Halo, wordmark glow, the U, its underline
    // and the world line used to be a fixed blue plus a hue-cycling orange that belonged
    // to no day at all, so on a Luna day three unrelated colours competed around the
    // logo (2026-09-16 design pass, https://claude.ai/artifact/QPvLrDmGiU6przXNwXLV9y).
    const dayAcc  = getTheme().wallBase;
    const accLite = lerpClr(dayAcc, [255, 255, 255], 0.55);
    const accU    = lerpClr(dayAcc, [255, 255, 255], 0.20);
    const inkLogo = lerpClr(accLite, [255, 255, 255], 0.70);

    // Radial halo behind TUNL logo
    const haloR  = FS * 0.14;
    const haloPulse = 0.65 + 0.35 * Math.sin(gtime * 1.4);
    const halo = ctx.createRadialGradient(titleX, logoY, 0, titleX, logoY, haloR);
    halo.addColorStop(0,   rgb(dayAcc, a * haloPulse * 0.20));
    halo.addColorStop(0.5, rgb(dayAcc, a * haloPulse * 0.08));
    halo.addColorStop(1,   rgb(dayAcc, 0));
    ctx.fillStyle = halo;
    ctx.fillRect(titleX - haloR, logoY - haloR, haloR * 2, haloR * 2);

    // TUNL wordmark. The "U" is not a glyph: it is stroked as an open channel with a gem
    // glowing inside, so the mark depicts the thing you fly through. Chakra Petch (fonts.js)
    // is proportional, so nothing here may assume a shared advance width the way the
    // Courier version did: cap height comes off 'T', and each letter advances by its own
    // measured width. The U's bottom corners are chamfered to match the typeface's own
    // clipped corners. If the webfont never loaded, the same measurements simply describe
    // the fallback face.
    const fontPx = FS * 0.090;
    ctx.font = `bold ${fontPx}px ${FONT_UI}`;
    // Alignment first: measureText's bounding boxes are relative to the CURRENT
    // textAlign/textBaseline, and every offset below assumes left/alphabetic.
    ctx.textAlign    = 'left';
    ctx.textBaseline = 'alphabetic';
    const capH   = ctx.measureText('T').actualBoundingBoxAscent || fontPx * 0.70;
    const track  = fontPx * 0.05;
    const mU     = ctx.measureText('U');
    const advT = ctx.measureText('T').width, advU = mU.width;
    const advN = ctx.measureText('N').width, advL = ctx.measureText('L').width;
    const logoW  = advT + advU + advN + advL + track * 3;
    const logoPulse = 24 + 14 * Math.sin(gtime * 1.4);
    // Centre the caps on logoY, which every line below still anchors to.
    const logoBase = logoY + capH / 2;

    let lx = titleX - logoW / 2;
    const drawGlyph = (ch) => {
        ctx.shadowColor = rgb(dayAcc, a * 0.60); ctx.shadowBlur = logoPulse * 1.6;
        ctx.fillStyle   = rgb(accLite, a * 0.30);
        ctx.fillText(ch, lx, logoBase);
        ctx.shadowBlur  = logoPulse * 0.5;
        ctx.fillStyle   = rgb(inkLogo, a * 0.97);
        ctx.fillText(ch, lx, logoBase);
        ctx.shadowBlur  = 0;
    };

    drawGlyph('T');
    lx += advT + track;

    // The U channel, as a centreline path stroked at a fixed fraction of cap height. Its
    // ink box (from the real 'U' glyph) sets the outer edges, so it lines up with T/N/L on
    // cap height and baseline; butt caps keep the open top ends exactly at cap height.
    const uL   = lx - (mU.actualBoundingBoxLeft || 0);
    const uR   = lx + (mU.actualBoundingBoxRight || advU);
    // uStroke used to be derived from ctx.measureText('I')'s ink box ("the font's own stem
    // width") times 0.51, tuned down from full stem weight which "read as heavier than the
    // solid T/N/L next to it" (reported on device 2026-09-16). That measurement turned out
    // to disagree badly between rendering engines for Chakra Petch's 'I' at this weight -
    // WebKit (iOS WKWebView, where the 0.51x tuning happened) and Blink (desktop Chrome)
    // returned ink-box widths roughly 2x apart for the identical loaded webfont, so the
    // same 0.51x multiplier produced a visibly thinner U channel on the web build only
    // (reported 2026-09-18, confirmed by comparing a browser screenshot against a
    // simulator screenshot pixel-for-pixel). capH (T's measured ascent) does not show this
    // disagreement - T/N/L render identically on both engines - so uStroke is now a fixed
    // fraction of capH instead: 0.20, calibrated by measuring the shipped app screenshot's
    // actual stroke widths (U's channel sits at essentially the same width as T's own
    // stem, not half of it - the 0.51x number was only ever correcting for WebKit's
    // inflated 'I' measurement, not describing the intended visual weight).
    const uStroke = Math.max(1.5, capH * 0.20);
    const xl   = uL + uStroke / 2, xr = uR - uStroke / 2;
    const yTop = logoBase - capH, yBot = logoBase - uStroke / 2;
    const cham = Math.min((xr - xl) * 0.30, uStroke * 1.6);
    const buildUPath = () => {
        ctx.beginPath();
        ctx.moveTo(xl, yTop);
        ctx.lineTo(xl, yBot - cham);
        ctx.lineTo(xl + cham, yBot);
        ctx.lineTo(xr - cham, yBot);
        ctx.lineTo(xr, yBot - cham);
        ctx.lineTo(xr, yTop);
    };

    // What glows inside the U: a small pulsing gem in the coin pickups' faceted-diamond +
    // 8-ray language, so the logo's light reads as the light the game trains the player
    // to want. Sized off the counter (the gap between the two stems) and tinted with the
    // day. Drawn unclipped on purpose - a hard clip reads as a window, not a light.
    const counterW = Math.max(2, (xr - xl) - uStroke);
    const gemCX    = (xl + xr) / 2;
    const gemCY    = yTop + (yBot - uStroke / 2 - yTop) * 0.52;
    const gemPulse = 0.75 + 0.25 * Math.sin(gtime * 1.6);
    const gemR     = counterW * 0.19;
    const gemDH    = gemR * 1.35, gemDW = gemR * 0.90;

    const aura = ctx.createRadialGradient(gemCX, gemCY, 0, gemCX, gemCY, gemR * 3.6);
    aura.addColorStop(0,   rgb(accLite, a * gemPulse * 0.45));
    aura.addColorStop(0.4, rgb(dayAcc,  a * gemPulse * 0.16));
    aura.addColorStop(1,   rgb(dayAcc,  0));
    ctx.fillStyle = aura;
    ctx.beginPath(); ctx.arc(gemCX, gemCY, gemR * 3.6, 0, Math.PI * 2); ctx.fill();

    ctx.save();
    ctx.translate(gemCX, gemCY);
    ctx.shadowColor = rgb(accLite, 0.7);
    for (const long of [true, false]) {
        ctx.beginPath();
        for (let i = long ? 0 : 1; i < 8; i += 2) {
            const rp = 0.75 + 0.25 * Math.sin(gtime * 3.0 + i * 1.1);
            const th = i * Math.PI * 0.25, s = Math.sin(th), c = Math.cos(th);
            const d1 = gemR * 1.35, d2 = gemR * (long ? 2.5 : 1.7) * rp;
            ctx.moveTo(d1 * s, -d1 * c);
            ctx.lineTo(d2 * s, -d2 * c);
        }
        ctx.strokeStyle = rgb(inkLogo, a * (long ? 0.85 : 0.40));
        ctx.lineWidth   = Math.max(0.8, gemR * (long ? 0.18 : 0.10));
        ctx.shadowBlur  = long ? 3 : 1.5;
        ctx.stroke();
    }
    ctx.shadowBlur = 0;

    ctx.beginPath();
    ctx.moveTo(0, -gemDH); ctx.lineTo(gemDW, 0); ctx.lineTo(0, gemDH); ctx.lineTo(-gemDW, 0);
    ctx.closePath();
    const gemGrd = ctx.createLinearGradient(0, -gemDH, 0, gemDH);
    gemGrd.addColorStop(0,    rgb(lerpClr(accLite, [255, 255, 255], 0.6), 1));
    gemGrd.addColorStop(0.45, rgb(accU, 1));
    gemGrd.addColorStop(0.55, rgb(dayAcc, 1));
    gemGrd.addColorStop(1,    rgb(lerpClr(dayAcc, [0, 0, 0], 0.55), 1));
    ctx.globalAlpha = a;
    ctx.fillStyle   = gemGrd;
    ctx.shadowColor = rgb(accLite, 0.9);
    ctx.shadowBlur  = 6;
    ctx.fill();
    ctx.shadowBlur  = 0;
    ctx.beginPath(); ctx.moveTo(0, -gemDH); ctx.lineTo(gemDW, 0); ctx.lineTo(0, 0); ctx.closePath();
    ctx.fillStyle = 'rgba(255,255,255,0.35)'; ctx.fill();
    ctx.beginPath(); ctx.arc(0, 0, gemR * 0.22, 0, Math.PI * 2);
    ctx.fillStyle = `rgba(255,255,255,${a})`;
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.restore();

    // Rim as a glow-then-crisp pair, like drawGlyph(). A stroke has no interior mass for
    // a big blur to leave alone, so the crisp pass (near-zero blur, drawn last) is what
    // actually reads as the letter's edge.
    // Both blurs pulse with logoPulse, and a blur that changes every frame was ~28 ms a
    // frame on a Mali (Redmi A5, native app, 2026-12-03). So the two shadows come from glow
    // stamps (_glowStamp) baked at LOGO_GLOW_STEP steps of the pulse and crossfaded between
    // the two nearest; the strokes stay live and crisp on top. Live as before while the
    // title fades in (a < 1, every frame a new key) or in a rotated frame.
    ctx.save();
    ctx.lineCap    = 'butt';
    ctx.lineJoin   = 'miter';
    ctx.lineWidth  = uStroke;
    const uShadow = rgb(dayAcc, a * 0.70), uGlowInk = rgb(accU, a * 0.40), uInk = rgb(accU, a * 0.97);
    const mU3 = ctx.getTransform();
    if (a >= 1 && mU3.b === 0 && mU3.c === 0) {
        const lf = Math.max(0, logoPulse - LOGO_GLOW_MIN) / LOGO_GLOW_STEP;
        const i0 = Math.min(Math.floor(lf), LOGO_GLOW_LEVELS - 2), t = Math.min(1, lf - i0);
        const uw = xr - xl, uh = yBot - yTop;
        for (const [lv, wgt] of [[i0, 1 - t], [i0 + 1, t]]) {
            if (wgt <= 0.002) continue;
            const L = LOGO_GLOW_MIN + LOGO_GLOW_STEP * lv;
            _glowStamp(`logoU|${lv}|${uStroke}|${uw}|${uh}|${cham}|${uShadow}|${uGlowInk}|${uInk}`, xl, yTop,
                       -uStroke, -uStroke, uw + uStroke, uh + uStroke, Math.ceil(L * 1.6 * 1.6) + 4, (g) => {
                g.lineCap = 'butt'; g.lineJoin = 'miter'; g.lineWidth = uStroke;
                g.beginPath();
                g.moveTo(0, 0); g.lineTo(0, uh - cham); g.lineTo(cham, uh);
                g.lineTo(uw - cham, uh); g.lineTo(uw, uh - cham); g.lineTo(uw, 0);
                g.shadowColor = uShadow; g.shadowOffsetX = g.canvas.width + 1000;
                g.shadowBlur = L * 1.6;  g.strokeStyle = uGlowInk; g.stroke();
                g.shadowBlur = L * 0.25; g.strokeStyle = uInk;     g.stroke();
                g.shadowBlur = 0; g.shadowOffsetX = 0;
            }, wgt);
        }
        buildUPath();
        ctx.strokeStyle = uGlowInk; ctx.stroke();
        ctx.strokeStyle = uInk;     ctx.stroke();
    } else {
        buildUPath();
        ctx.shadowColor = uShadow;
        ctx.shadowBlur  = logoPulse * 1.6;
        ctx.strokeStyle = uGlowInk;
        ctx.stroke();
        ctx.shadowBlur  = logoPulse * 0.25;
        ctx.strokeStyle = uInk;
        ctx.stroke();
    }
    ctx.restore();
    lx += advU + track;

    drawGlyph('N');
    lx += advN + track;
    drawGlyph('L');

    ctx.textBaseline = 'middle';
    ctx.textAlign    = 'center';

    // Accent underline
    const ulY   = logoY + FS * 0.055;
    const ulGrd = ctx.createLinearGradient(titleX - logoW*0.5, ulY, titleX + logoW*0.5, ulY);
    ulGrd.addColorStop(0,   rgb(dayAcc, 0));
    ulGrd.addColorStop(0.3, rgb(accU, a * 0.80));
    ulGrd.addColorStop(0.7, rgb(accU, a * 0.80));
    ulGrd.addColorStop(1,   rgb(dayAcc, 0));
    ctx.fillStyle = ulGrd;
    ctx.fillRect(titleX - logoW*0.5, ulY, logoW, 1.5);

    // World line in the day accent. It used to cycle the whole hue wheel every 15s, which
    // put a colour from no palette at all right under the logo; the line still changes
    // every day through its text, and now through its colour too. A slow breathing glow
    // keeps the "today's level is its own little event" read.
    ctx.shadowColor = rgb(dayAcc, a * 0.55);
    ctx.shadowBlur  = 8 + 4 * Math.sin(gtime * 2.2);
    ctx.fillStyle   = rgb(lerpClr(dayAcc, [255, 255, 255], 0.18), a * 0.97);
    // Prefixed with "WORLD <day-of-year>:" so the world name reads like a world
    // index -- same LEVEL_NUM/T.level pair already used in the run-start banner
    // (see above), just surfaced here too per user request. This line is centered
    // on titleX, but titleX sits much closer to the divider than to the left screen
    // edge on narrow devices, so the divider side is the binding constraint -- shrink
    // the font to fit rather than let long language/level combos cross the divider.
    const levelLine = `${T.level} ${LEVEL_NUM}: ${WORLD_NAME.toUpperCase()}`;
    // Bumped two points above TAGESMISSIONEN's header size (FS*0.023) per explicit
    // request -- the two used to match exactly (see git history), but this line
    // now deliberately reads larger than that one, not as an inconsistency.
    let levelFsz = FS * 0.025;
    ctx.font = `bold ${levelFsz}px ${FONT_UI}`;
    if (LAND) {
        // Clamped against the screen edges, not the divider: the divider is a
        // hairline gradient with nothing solid drawn near it at this line's height
        // (the REKORD/HEUTE stats sit higher up, the SHIP row sits lower), so it was
        // an overly tight bound that made this line converge to the same ~22px
        // render no matter how much higher levelFsz above was pushed -- clamping
        // against the divider instead of the actual screen edge silently capped it
        // at a size far below what was requested.
        const levelAvailHalfW = Math.min(titleX - 24, W - titleX - 24);
        const levelW = ctx.measureText(levelLine).width;
        if (levelW / 2 > levelAvailHalfW) {
            levelFsz *= (levelAvailHalfW * 2) / levelW;
            levelFsz = Math.max(levelFsz, FS * 0.015); // legibility floor
            ctx.font = `bold ${levelFsz}px ${FONT_UI}`;
        }
    }
    // Nudged down from 0.365 -- on a short device (UI_H's 600px floor keeps FS/the
    // logo underline's offset from shrinking with H, iPhone 12 mini landscape being
    // the extreme case) the old position sat only a few px under the logo's
    // underline bar, close enough to visually collide with it.
    // Left-column lines are pushed down by the ink edge of the line above whenever the
    // H-fraction slot would put them closer than colGap. Measured in the live browser on
    // purpose: WebKit and Chromium place textBaseline 'middle' at different heights for
    // Chakra Petch's tall em box, so a spacing that clears in Chrome overlapped on an
    // iPhone 12 mini (H=375, UI_H floor keeps every font full size) - reported 2026-09-16.
    const colGap = Math.max(FS * 0.010, 4);
    const levelY = Math.max(LAND ? H * 0.395 - 11 : H/2 - H*0.038,
                            ulY + 1.5 + colGap + (ctx.measureText(levelLine).actualBoundingBoxAscent || levelFsz * 0.5));
    fillTextCentred(levelLine, titleX, levelY);
    // Right ink edge of the left column (logo, world, planet, stat plate), so the hero
    // stage below can keep its chevrons clear of it (Hero ship stage, iPhone Duo).
    let titleColRight = Math.max(titleX + logoW / 2, titleX + ctx.measureText(levelLine).width / 2);
    const levelInkBottom = levelY + (ctx.measureText(levelLine).actualBoundingBoxDescent || levelFsz * 0.5);
    ctx.shadowBlur = 0;

    // Planet line -- today's WEEKDAY_PALETTES entry (constants.js), the same
    // one already shown in the run-start banner (see the doc comment there for
    // the planet/rock-color pairing) -- surfaced here too so "which world is
    // this" reads before the player even starts a run, not just in that brief
    // in-run flash. Same shrink-to-fit against the screen edges the level line
    // above uses, and the same wallBase accent color the wall glow uses
    // elsewhere, so the name itself visually IS the day's rock.
    // Kept in an outer var so the REKORD line below can anchor its gap to this
    // line's actual baseline rather than a hard H fraction.
    let planetBaselineY = levelY;
    let planetInkBottom = levelInkBottom;
    {
        const planetLine = `${T.planet} ${WEEKDAY_PALETTES[weekdayIndex(_tunlActiveDate())].planet.toUpperCase()}`;
        let planetFsz = FS * 0.020;
        ctx.font = `${planetFsz}px ${FONT_UI}`;
        if (LAND) {
            const planetAvailHalfW = Math.min(titleX - 24, W - titleX - 24);
            const planetW = ctx.measureText(planetLine).width;
            if (planetW / 2 > planetAvailHalfW) {
                planetFsz *= (planetAvailHalfW * 2) / planetW;
                planetFsz = Math.max(planetFsz, FS * 0.012);
                ctx.font = `${planetFsz}px ${FONT_UI}`;
            }
        }
        // Neutral since the world line above took the day accent (2026-09-16): two
        // stacked accent lines with the same glow read as one blurred block, so the
        // planet steps back to a cool off-white and the hierarchy is logo > world > planet.
        ctx.shadowColor = 'rgba(0,0,0,0.85)';
        ctx.shadowBlur  = 4;
        ctx.fillStyle   = `rgba(206,214,234,${a * 0.88})`;
        const pm = ctx.measureText(planetLine);
        planetBaselineY = Math.max(planetBaselineY + planetFsz * 1.5,
                                   levelInkBottom + colGap + (pm.actualBoundingBoxAscent || planetFsz * 0.5));
        planetInkBottom = planetBaselineY + (pm.actualBoundingBoxDescent || planetFsz * 0.5);
        fillTextCentred(planetLine, titleX, planetBaselineY);
        titleColRight = Math.max(titleColRight, titleX + pm.width / 2);

        // Day type (world.js DAY_ARCHETYPES, variety concept C 2026-10-08): "TODAY: MINE BELT".
        // Same size as the planet line, a step dimmer, so logo > world > planet > day. The REKORD
        // plate and the challenge banner anchor to the last line of this group, so they follow it.
        const dayLine = `${T.today}: ${T[DAY_ARCHETYPES[_dayArchetype].name]}`;
        let dayFsz = planetFsz;
        ctx.font = `${dayFsz}px ${FONT_UI}`;
        if (LAND) {
            const dayAvailHalfW = Math.min(titleX - 24, W - titleX - 24);
            const dayW = ctx.measureText(dayLine).width;
            if (dayW / 2 > dayAvailHalfW) {
                dayFsz = Math.max(dayFsz * (dayAvailHalfW * 2) / dayW, FS * 0.012);
                ctx.font = `${dayFsz}px ${FONT_UI}`;
            }
        }
        ctx.fillStyle = `rgba(206,214,234,${a * 0.66})`;
        const dm = ctx.measureText(dayLine);
        planetBaselineY = Math.max(planetBaselineY + dayFsz * 1.45,
                                   planetInkBottom + colGap + (dm.actualBoundingBoxAscent || dayFsz * 0.5));
        planetInkBottom = planetBaselineY + (dm.actualBoundingBoxDescent || dayFsz * 0.5);
        fillTextCentred(dayLine, titleX, planetBaselineY);
        titleColRight = Math.max(titleColRight, titleX + dm.width / 2);
        ctx.shadowBlur  = 0;
    }

    // Tapping the title screen still starts a run (input.js) even with no visible
    // "HOLD TO FLY" CTA here -- that instruction plays out live on the run's
    // obstacle-free opening stretch instead (lifecycle.js's STAL_START_WX, update.js's
    // onboarding hint). See CLAUDE.md Onboarding for why a text hint doesn't come
    // back here.
    //
    // CONCEPT A -- "Dock & Drawer" (see the Cockpit-Kritik audit this replaces).
    // Only three things stay on screen at once: the logo, one headline stat
    // (REKORD), and the equipped ship, large, in the middle of the canvas the
    // old missions list / stat block / ship grid used to fight over. Missions,
    // the full ship roster, Rangliste/Herausforderung/Shop/Einstellungen all
    // move behind a slim icon rail on the right edge -- each one still just
    // flips one of the existing showX booleans and opens the same dim-overlay
    // panel language Shop/Einstellungen already established, so this reuses an
    // existing interaction pattern instead of inventing a new one.

    // REKORD -- the one stat kept on-screen by default. HEUTE, the day streak,
    // shards and stardust all still exist, they just live one tap away now
    // (inside the ALL SHIPS sheet below) instead of competing with the logo for
    // the same screen (Cockpit-Kritik observations 2 and 5).
    let titleLeftBottom = planetInkBottom;   // the challenge banner below starts under this
    if (best > 0) {
        // Sat at a flat 0.70H (below the in-scene idle ship at PX/py ~ 0.5H),
        // but that pulled it so far from the planet line above that the two no
        // longer read as one stat group -- direct feedback, twice. Anchor to
        // the planet line's real baseline and drop only ~1/3 of the way toward
        // the old 0.70H slot so it tucks up close under the planet line. Lands
        // around 0.51H, overlapping the idle ship's glow -- accepted per the
        // repeated "still a little up" feedback.
        const rekordY = LAND ? planetBaselineY + (H * 0.70 - planetBaselineY) * 0.33 : H / 2 - H * 0.038;

        // Stat plate: a small spaced label over a big number per stat, REKORD and the
        // lifetime score (state.js lifetimeScore, every run's score summed in commitDeath;
        // the raw distance lifetimeDist until 2026-10-07) side by side,
        // split by a hairline in the day's own rock colour. Replaces two plain
        // "LABEL  123" text lines. The total (T.lifetimeTotal, labelled FLOWN until
        // 2026-10-08) stays subordinate - smaller, dimmer number - so
        // REKORD is still the one headline stat the "Dock & Drawer" audit kept on screen.
        const accent  = lerpClr(getTheme().wallBase, [255, 255, 255], 0.35);
        const hasFlown = lifetimeScore > 0;
        const cells = [{ lbl: T.allTime, val: best.toLocaleString(), big: true }];
        if (hasFlown) cells.push({ lbl: T.lifetimeTotal, val: Math.floor(lifetimeScore).toLocaleString(), big: false });

        let lblFsz = FS * 0.016, bigFsz = FS * 0.046, smlFsz = FS * 0.034;
        const setLbl = () => { ctx.font = `bold ${lblFsz}px ${FONT_UI}`; try { ctx.letterSpacing = trackPx(lblFsz * 0.22); } catch (e) {} };
        const setVal = (c) => { ctx.font = `bold ${c.big ? bigFsz : smlFsz}px ${FONT_NUM}`; try { ctx.letterSpacing = '0px'; } catch (e) {} };
        const gap = FS * 0.034;
        const measure = () => cells.map(c => {
            setLbl(); const lw = ctx.measureText(c.lbl).width;
            setVal(c); return Math.max(lw, ctx.measureText(c.val).width);
        });
        let widths = measure();
        let totalW = widths.reduce((s, w) => s + w, 0) + gap * (cells.length - 1);
        const availW = LAND ? Math.min(titleX, W * 0.46 - titleX) * 2 - 32 : W - 48;
        if (totalW > availW) {
            const k = availW / totalW;
            lblFsz *= k; bigFsz *= k; smlFsz *= k;
            widths = measure();
            totalW = widths.reduce((s, w) => s + w, 0) + gap * k * (cells.length - 1);
        }
        const gapUsed = (totalW - widths.reduce((s, w) => s + w, 0)) / Math.max(1, cells.length - 1);

        setLbl();
        const lblAsc = Math.max(...cells.map(c => ctx.measureText(c.lbl).actualBoundingBoxAscent || lblFsz * 0.5));
        const lblY = Math.max(rekordY + FS * 0.002, planetInkBottom + colGap * 1.6 + lblAsc);
        const valY = lblY + FS * 0.034;
        let cx = titleX - totalW / 2;
        titleColRight = Math.max(titleColRight, titleX + totalW / 2);
        ctx.textAlign = 'center';
        cells.forEach((c, i) => {
            const mid = cx + widths[i] / 2;
            setLbl();
            ctx.shadowColor = 'rgba(0,0,0,0.85)';
            ctx.shadowBlur  = 2;
            ctx.fillStyle   = rgb(accent, a * (c.big ? 0.85 : 0.60));
            fillTextCentred(c.lbl, mid, lblY);
            setVal(c);
            ctx.shadowColor = c.big ? rgb(getTheme().wallBase, a * 0.55) : 'rgba(0,0,0,0.85)';
            ctx.shadowBlur  = c.big ? 10 : 3;
            ctx.fillStyle   = c.big ? `rgba(236,242,255,${a})` : `rgba(180,196,230,${a * 0.78})`;
            ctx.fillText(c.val, mid, valY + (c.big ? 0 : (bigFsz - smlFsz) * 0.22));
            ctx.shadowBlur  = 0;
            cx += widths[i];
            if (i < cells.length - 1) {
                const sx = cx + gapUsed / 2;
                const grad = ctx.createLinearGradient(0, lblY - lblFsz, 0, valY + bigFsz * 0.5);
                grad.addColorStop(0,   rgb(accent, 0));
                grad.addColorStop(0.5, rgb(accent, a * 0.45));
                grad.addColorStop(1,   rgb(accent, 0));
                ctx.fillStyle = grad;
                ctx.fillRect(Math.round(sx) - 0.5, lblY - lblFsz, 1, valY + bigFsz * 0.5 - (lblY - lblFsz));
                cx += gapUsed;
            }
        });
        try { ctx.letterSpacing = '0px'; } catch (e) {}
        titleLeftBottom = valY + bigFsz * 0.45;
    }

    // ── Challenge banner (web.js challengeActive, 2026-10-08) ───────────
    // Opened on a friend's challenge link: say so before the first run, in the left
    // column under the stats - the score to beat, that it is the same cave with their
    // ghost in it, and for a past day's link which day's cave this is. Not a control
    // hint (visuals/onboarding: no title-screen control hint): it names the opponent,
    // not the input. Day accent edge like the rest of the title; shrinks to the column.
    if (challengeActive()) {
        const acc  = lerpClr(getTheme().wallBase, [255, 255, 255], 0.35);
        const past = _tunlActiveDayInt() !== _tunlTodayInt();
        let dateTxt = '';
        if (past) {
            try {
                dateTxt = _tunlActiveDate().toLocaleDateString(activeLang, { day: 'numeric', month: 'short', timeZone: 'UTC' });
            } catch (e) { dateTxt = String(_tunlActiveDayInt()); }
        }
        const lines = [
            { t: T.challengeBanner.replace('{n}', webParamGhostScore.toLocaleString()), fs: FS * 0.026, bold: true, c: rgb(acc, a * 0.98) },
            { t: T.challengeSub, fs: FS * 0.018, bold: false, c: `rgba(220,228,248,${a * 0.88})` },
        ];
        if (past) lines.push({ t: T.challengePastDay.replace('{date}', dateTxt), fs: FS * 0.016, bold: false, c: `rgba(175,190,225,${a * 0.80})` });
        const padH = FS * 0.022, padV = FS * 0.016, gapL = FS * 0.010;
        const availW = (LAND ? Math.min(titleX, W * 0.46 - titleX) * 2 - 32 : W - 48) - padH * 2;
        const setF = ln => { ctx.font = `${ln.bold ? 'bold ' : ''}${ln.fs}px ${FONT_UI}`; };
        let textW = 0;
        for (const ln of lines) { setF(ln); textW = Math.max(textW, ctx.measureText(ln.t).width); }
        if (textW > availW) {
            const k = Math.max(0.6, availW / textW);
            for (const ln of lines) ln.fs *= k;
            textW = Math.min(textW * k, availW);
        }
        const bw = textW + padH * 2;
        const bh = padV * 2 + lines.reduce((h, ln) => h + ln.fs, 0) + gapL * (lines.length - 1);
        const bx = titleX - bw / 2;
        // Under the stats, and never into the bottom edge on a short screen.
        const by = Math.min(titleLeftBottom + colGap * 3, H * 0.94 - bh);
        ctx.save();
        ctx.globalAlpha = a;
        drawMenuPanel(bx, by, bw, bh, 10);
        ctx.strokeStyle = rgb(acc, a * (0.45 + 0.15 * Math.sin(gtime * 2)));
        ctx.lineWidth   = 1.5;
        ctx.beginPath(); ctx.roundRect(bx, by, bw, bh, 10); ctx.stroke();
        ctx.textAlign    = 'center';
        ctx.textBaseline = 'alphabetic';
        let ly = by + padV;
        for (const ln of lines) {
            setF(ln);
            ly += ln.fs * 0.82;
            ctx.fillStyle = ln.c;
            ctx.fillText(ln.t, titleX, ly, availW);
            ly += ln.fs * 0.18 + gapL;
        }
        ctx.restore();
    }

    // ── Hero ship stage ─────────────────────────────────────────────────
    // Centred in the gap between the logo column and the icon rail -- freed up
    // entirely now that neither the stat block nor the ship grid live here by
    // default (Cockpit-Kritik observation 6: that gap used to sit empty on wide
    // devices while the right column was crammed; it's the whole stage now).
    let shipStageX = LAND ? W * 0.60 : W / 2;
    // Web build: H*0.53, parked to sit centred on a desktop letterbox. App: H*0.50
    // (was 0.58) so the dock - ship, name, ALL SHIPS pill stacked under it - fits
    // above the bottom edge on a 375pt-tall iPhone 12 mini / SE. At 0.58 the name
    // alone already sat at 336 of 375, which is what forced the pill up to the rail's
    // first icon, above the logo and nowhere near the ship it opens.
    const dockY      = LAND ? (isWeb() ? H * 0.53 : H * 0.50) : H * 0.50;
    let heroR         = LAND ? Math.min(H * 0.16, UI_H * 0.15) : H * 0.12;
    // heroR grows with H but the stage sits at a fixed W fraction, so a tall screen for
    // its width (iPhone Duo 951x669 and 678x466, iPhone SE 667x375) pushed the left
    // chevron into the stat plate and world line (2026-10-08). Where it would reach the
    // left column, slide the stage right toward the icon rail first, and only shrink the
    // ring when even that space is too narrow. Never fires where the two already clear
    // (956x440, 874x402 render as before). The chevron tip reaches chevGap + 0.5 chevR.
    // Apps only, like every shared layout change: the web title is left as it was.
    if (LAND && !isWeb()) {
        const reach = 2.3 + 0.55 * 0.5;
        const margin = FS * 0.02;
        const lo = titleColRight + margin;
        const hi = W - Math.max(W * 0.06, 46 * _ZOOM) - SAFE_R - 27 * _ZOOM - margin;   // the rail's left edge (iconR <= 27 screen px)
        if (shipStageX - heroR * reach < lo) {
            heroR = Math.min(heroR, (hi - lo) / (2 * reach));
            shipStageX = Math.min(Math.max(shipStageX, lo + heroR * reach), hi - heroR * reach);
        }
    }
    // Ship, ring, pips and chevrons sit heroR*0.30 above the dock anchor while the
    // name and ALL SHIPS pill stay put, so the ring no longer crowds the name/button
    // below it (app dock rework). Extended to web (2026-09-14, on request) once the
    // pill moved below the name there too - freed-up headroom above the ring that
    // would otherwise just sit empty between it and the logo/world line.
    const shipStageY = LAND ? dockY - heroR * 0.30 : dockY;
    const [hr, hg, hb] = SKINS[activeSkin].shadow;

    // Soft pulsing ring around the equipped ship -- a wordless "this is yours"
    // cue in place of a re-added text hint (CLAUDE.md: no title-screen control
    // hint). Tapping the ship itself still just starts a run, same as tapping
    // any other empty area -- it's already the selected ship, there's nothing
    // for a tap on it to change.
    const ringPulse = 0.6 + 0.4 * Math.sin(gtime * 1.6);

    // (The day-coloured "hangar floor" glow under the hero ship was removed 2026-09-19 on
    // request - it read as a fog shadow over the approach's city.)

    // A baked draw (_bakedDraw) at full pulse, the pulse riding the blit's alpha (the ring
    // and its glow both scale with the stroke alpha); the blur was ~17 ms a frame on a Mali.
    const ringR = heroR * 1.7;
    _bakedDraw(`ring|${shipStageX},${shipStageY},${ringR},${hr},${hg},${hb},${a}`,
        shipStageX - ringR - 1, shipStageY - ringR - 1, shipStageX + ringR + 1, shipStageY + ringR + 1, 14 * 2, (g) => {
        g.beginPath();
        g.arc(shipStageX, shipStageY, ringR, 0, Math.PI * 2);
        g.strokeStyle = `rgba(${hr},${hg},${hb},${a * 0.30})`;
        g.lineWidth   = 2;
        g.shadowColor = `rgba(${hr},${hg},${hb},${a * 0.35})`;
        g.shadowBlur  = 14;
        g.stroke();
    }, ringPulse);
    ctx.shadowBlur  = 0;

    drawShip(shipStageX, shipStageY, heroR, SKINS[activeSkin].color, hr, hg, hb, 22, true, paintOf(activeSkin));

    // Mastery pips above the hero ship (constants.js masteryLevel/masteryLerp).
    // PEARL has no perk to master.
    if (activeSkin > 0) {
        const lvl    = masteryLevel(activeSkin);
        const pipR   = heroR * 0.09, pipGap = heroR * 0.30;
        const pipsW  = (MASTERY_XP_THRESHOLDS.length - 2) * pipGap;
        for (let p = 0; p < MASTERY_XP_THRESHOLDS.length - 1; p++) {
            const px = shipStageX - pipsW / 2 + p * pipGap;
            const py = shipStageY - heroR * 1.9;
            ctx.beginPath();
            ctx.arc(px, py, pipR, 0, Math.PI * 2);
            if (p < lvl) {
                ctx.fillStyle   = `rgba(${hr},${hg},${hb},0.90)`;
                ctx.shadowColor = `rgba(${hr},${hg},${hb},0.70)`;
                ctx.shadowBlur  = 5;
                ctx.fill();
                ctx.shadowBlur  = 0;
            } else {
                ctx.strokeStyle = `rgba(${hr},${hg},${hb},0.40)`;
                ctx.lineWidth   = 1;
                ctx.stroke();
            }
        }
    }

    ctx.font        = `bold ${FS * 0.029}px ${FONT_UI}`;
    ctx.fillStyle   = `rgba(${hr},${hg},${hb},0.95)`;
    ctx.shadowColor = 'rgba(0,0,0,0.85)';
    ctx.shadowBlur  = 6;
    // The name hugs the ring (ring bottom is +1.70R); the pill below keeps its own fixed
    // anchor (pillAnchorY), so moving the name does not move the button. Extended to web
    // (2026-09-14, on request) alongside the shipStageY shift above - previously the web
    // name sat at the pill's own anchor, so shifting the ring up (and leaving the name in
    // place) opened a gap between ring and name that didn't exist before.
    const pillAnchorY = dockY + heroR * 1.98;
    const heroNameY = LAND ? shipStageY + heroR * 2.05 : pillAnchorY;
    ctx.fillText(SKINS[activeSkin].name, shipStageX, heroNameY);
    ctx.shadowBlur  = 0;

    // Chevrons cycle through UNLOCKED ships only -- a quick "try the other one
    // I already own" gesture. Browsing locked ships (cost, stardust gate, full
    // roster) is what the ALL SHIPS sheet below is for.
    let _unlockedSkinList = [];
    for (let i = 0; i < SKINS.length; i++) if (unlockedSkins & (1 << i)) _unlockedSkinList.push(i);

    _shipPrevBtnRect = null;
    _shipNextBtnRect = null;
    if (_unlockedSkinList.length > 1) {
        const chevR   = heroR * 0.55;
        const chevGap = heroR * 2.3;
        const chevY   = shipStageY;
        ctx.strokeStyle = `rgba(200,210,240,${a * 0.75})`;
        ctx.lineWidth   = 2.4;
        ctx.lineJoin    = 'round';
        ctx.lineCap     = 'round';

        const leftCx = shipStageX - chevGap;
        ctx.beginPath();
        ctx.moveTo(leftCx + chevR * 0.4, chevY - chevR * 0.7);
        ctx.lineTo(leftCx - chevR * 0.5, chevY);
        ctx.lineTo(leftCx + chevR * 0.4, chevY + chevR * 0.7);
        ctx.stroke();

        const rightCx = shipStageX + chevGap;
        ctx.beginPath();
        ctx.moveTo(rightCx - chevR * 0.4, chevY - chevR * 0.7);
        ctx.lineTo(rightCx + chevR * 0.5, chevY);
        ctx.lineTo(rightCx - chevR * 0.4, chevY + chevR * 0.7);
        ctx.stroke();

        _shipPrevBtnRect = { cx: leftCx,  cy: chevY, r: chevR * 1.8 };
        _shipNextBtnRect = { cx: rightCx, cy: chevY, r: chevR * 1.8 };
    }

    // ALL SHIPS -- opens the full roster as a dedicated sheet (drawn further
    // below, `if (showShipPicker)`) instead of an always-on grid. Only shown
    // once there's anything worth browsing (played at least once, or already
    // owns more than the starter ship) -- same gate the old inline grid used.
    _shipPickerBtnRect = null;
    if (showShipPanel) {
        // Framed pill, not bare dim text: the caption-style version (faint blue-grey
        // "ALL SHIPS ›" with no border) tested as easy to miss as a tap target, so it
        // now gets an outline + faint fill + brighter text to read as a button.
        const fsz      = FS * 0.019;
        ctx.font       = `bold ${fsz}px ${FONT_UI}`;
        const linkText = `${T.allShips} ›`;
        const linkW    = ctx.measureText(linkText).width;
        const padX     = fsz * 0.85, padY = fsz * 0.62;
        const pillW    = linkW + padX * 2, pillH = fsz + padY * 2;
        // App: the pill hangs under the ship name, as part of the ship dock. It used to
        // align its bottom edge with the rail's first icon, which on a 5-icon rail at
        // H=375 (12 mini) put it at 10% of the screen height - the topmost element on
        // screen, above the logo, and read as a stray control rather than the ship's.
        let linkY;
        if (LAND) {
            // Web used to park this above the ring (shipStageY - heroR*1.7) on the
            // theory that the rail-aligned position below would land inside it -
            // but the ring itself was never the actual conflict there. The mastery
            // pips (above) sit at shipStageY - heroR*1.9, almost the same offset as
            // that old heroR*1.7 pill position, so the pill was drawn right on top
            // of them (reported 2026-09-14, visible as the pips' rims clipped by the
            // pill's rounded border). Below-name (pillAnchorY, same anchor the app
            // already uses) clears both the ring and the pips, with room to spare
            // above the canvas bottom edge.
            linkY = pillAnchorY + FS * 0.026 + pillH / 2 - fsz / 2;
        } else {
            linkY = heroNameY + FS * 0.030 + pillH / 2 - fsz / 2;
        }
        const pillX    = shipStageX - pillW / 2, pillY = linkY - pillH / 2;
        ctx.beginPath();
        ctx.roundRect(pillX, pillY, pillW, pillH, pillH / 2);
        ctx.fillStyle   = rgb(dayAcc, a * 0.12);
        ctx.fill();
        ctx.strokeStyle = rgb(accU, a * 0.50);
        ctx.lineWidth   = 1.4;
        ctx.stroke();
        ctx.fillStyle   = rgb(inkLogo, a * 0.95);
        ctx.shadowColor = 'rgba(0,0,0,0.85)';
        ctx.shadowBlur  = 3;
        fillTextCentred(linkText, shipStageX, linkY);
        ctx.shadowBlur  = 0;
        _shipPickerBtnRect = { x: pillX - 8, y: pillY - 8, w: pillW + 16, h: pillH + 16 };
    }

    // First contact (2026-10-14 audit, https://claude.ai/artifact/59mKs8pwHjJieqXTXd7NrS): a
    // fresh install's title said nowhere that a tap starts the game (GA4: most new installs
    // never tapped). Until the first run, "TAP TO FLY" pulses under the ship, in the slot the
    // ALL SHIPS pill takes later (that pill waits for a played run). A start prompt, not a
    // control hint: the HOLD/RELEASE line stays gone (docs/agents/onboarding.md). All targets.
    if (totalRuns === 0) {
        const fsz   = FS * 0.026;
        const pulse = 0.72 + 0.28 * Math.sin(gtime * 4);
        // Alphabetic baseline (WebKit places 'middle' differently, docs/agents/visuals.md).
        const top   = showShipPanel ? _shipPickerBtnRect.y + _shipPickerBtnRect.h : (LAND ? pillAnchorY : heroNameY) + FS * 0.026;
        const ty    = top + fsz * 0.9;
        ctx.save();
        let f = fsz;
        ctx.font = `bold ${f}px ${FONT_UI}`;
        const w0 = ctx.measureText(T.tap).width, maxW = heroR * 4.2;
        if (w0 > maxW) { f *= maxW / w0; ctx.font = `bold ${f}px ${FONT_UI}`; }
        ctx.textBaseline = 'alphabetic';
        ctx.shadowColor  = `rgba(140,190,255,${a * 0.85 * pulse})`;
        ctx.shadowBlur   = 16;
        ctx.fillStyle    = `rgba(220,235,255,${a * pulse})`;
        fillTextCentred(T.tap, shipStageX, ty);
        ctx.shadowBlur   = 0;
        ctx.restore();
    }

    // ── Icon rail ────────────────────────────────────────────────────────
    // Same destinations the old two button rows opened, plus Missions (newly
    // given its own icon + progress badge instead of a permanently-visible
    // list) -- each one still just flips one of the existing showX booleans,
    // the overlay panels themselves are untouched.
    {
        const hasGameCenter = !!window.webkit?.messageHandlers?.gameCenter;
        const hasChallenge  = hasGameCenter && !!window._tunlChallengeSupported;
        // The rewarded-ad shard bonus row counts as a 4th daily task in the badge
        // (constants.js SHARDS_AD_REWARD) -- "watch an ad" is itself one of the day's
        // things to do, so the badge reads N/4, not N/3. No ads bridge (the open
        // web build) -> no ad row -> the badge and the panel drop back to N/3.
        // Web without its own rewarded ad (shardsAdAppOnly, ads-web.js): the row still shows,
        // as "in the app", but can never be done there, so it drops out of the count.
        const _hasAdRow     = !!window.webkit?.messageHandlers?.ads && !shardsAdAppOnly();
        const missionSlots  = dailyMissionIdx.length + (_hasAdRow ? 1 : 0);
        const doneCount     = dailyMissionsClaimed.filter(Boolean).length + (_hasAdRow && shardsAdClaimedToday ? 1 : 0);

        // Today's world rank (state.js, populated after Game Center auth + the
        // first score submit resolves -- see main.js/GameView.swift's
        // fetchWorldRank). Same gate the death screen's rank column uses; stays
        // hidden rather than showing a placeholder until then, and also stays
        // hidden while the day's field is too thin to be worth showing at all
        // (constants.js WORLD_RANK_MIN_FIELD).
        const hasRank = worldRankWorthShowing();

        const items = [];
        // Badge stays visible even at 4/4 (it used to hide on completion, which read as
        // "missions gone" rather than "all done") -- it just turns green to mark the day cleared.
        const allMissionsDone = doneCount >= missionSlots;
        items.push({ key: 'missions', badge: `${doneCount}/${missionSlots}`, showBadge: true, badgeDone: allMissionsDone });
        if (hasGameCenter) items.push({ key: 'leaderboard', badge: hasRank ? (worldRankTotal > 0 ? `${worldRank}/${worldRankTotal}` : `${worldRank}`) : null, showBadge: hasRank });
        if (hasChallenge)  items.push({ key: 'challenge', badge: activeChallenges > 0 ? `${activeChallenges}` : null, showBadge: activeChallenges > 0 });
        // Web: the leaderboard opens today's top list (drawWebBoard) and carries the same
        // rank badge. The app's other controls stay on the rail, greyed out, and a tap
        // opens the "in the app" sheet (drawAppOnlySheet) instead of doing nothing
        // visible. The challenge is iOS-only (GameView.swift), so an Android browser is
        // not shown one. A portal page (web.js webPortal) leaves the greyed icons out, an
        // offline one (webOffline) the board too.
        if (isWeb()) {
            if (!webOffline()) items.push({ key: 'leaderboard', badge: hasRank ? (worldRankTotal > 0 ? `${worldRank}/${worldRankTotal}` : `${worldRank}`) : null, showBadge: hasRank });
            if (!/Android/.test(navigator.userAgent) && !webPortal()) items.push({ key: 'challenge', locked: true });
        }
        // Web has no IAP bridge, so the shop is greyed out too and opens the same sheet.
        if (!webPortal()) items.push({ key: 'shop', locked: isWeb() });
        items.push({ key: 'settings' });

        // SAFE_R (constants.js) clears the Dynamic Island/notch in landscape --
        // without it this rail sat far enough right to land under the island on
        // real hardware (only ever visible on an actual device/Simulator, a
        // desktop browser has no island to hide it).
        const railCX  = LAND ? W - Math.max(W * 0.06, 46 * _ZOOM) - SAFE_R : W / 2;
        // App landscape: iconR and the gap both key off UI_H, which never drops below
        // 600, so a 5-icon rail is 365px tall on every device - 5px of margin top and
        // bottom at H=375 (12 mini / SE), with the last icon under the home indicator
        // (SAFE_L/SAFE_R are horizontal only). Cap the gap so a real margin survives.
        // Never binds at H>=440 (17 Pro Max, Android tablet): those render as before.
        // Web fits too since the greyed app-only icons made its rail 4-5 icons: a short
        // desktop window (H 277 measured) would otherwise push them off the canvas.
        const _railFit = LAND;
        const railPad  = Math.max(H * 0.06, 20);
        // Literal px are screen px, so they scale with _ZOOM (constants.js) like UI_H does.
        const iconR   = LAND ? Math.min(UI_H * 0.040, 27 * _ZOOM, _railFit ? H * 0.062 : Infinity) : Math.min(H * 0.036, 22);
        const iconGap = _railFit && items.length > 1
            ? Math.min(iconR * 3.3, (H - 2 * railPad - 2 * iconR) / (items.length - 1))
            : iconR * 3.3;
        const railY0  = LAND ? H / 2 - ((items.length - 1) * iconGap) / 2 : H - iconR * 2.4;

        _missionsBtnRect    = null;
        _leaderboardBtnRect = null;
        _challengeBtnRect   = null;

        items.forEach((it, i) => {
            const cy = LAND ? railY0 + i * iconGap : railY0;
            const cx = LAND ? railCX : (W / 2 - ((items.length - 1) * iconGap) / 2 + i * iconGap);
            ctx.beginPath();
            ctx.arc(cx, cy, iconR, 0, Math.PI * 2);
            ctx.fillStyle   = it.locked ? 'rgba(255,255,255,0.025)' : rgb(dayAcc, 0.06);
            ctx.fill();
            ctx.strokeStyle = it.locked ? 'rgba(170,178,200,0.14)' : rgb(accLite, 0.24);
            ctx.lineWidth   = 1;
            ctx.stroke();
            drawRailIcon(it.key, cx, cy, iconR * 0.62,
                it.locked ? `rgba(150,158,180,${a * 0.38})` : `rgba(225,232,250,${a * 0.92})`,
                Math.max(1.3, iconR * 0.11));
            if (it.badge && it.showBadge) {
                ctx.font        = `bold ${iconR * 0.55}px ${FONT_NUM}`;
                ctx.fillStyle   = it.badgeDone ? 'rgba(120,255,150,0.95)' : 'rgba(255,225,110,0.95)';
                ctx.shadowColor = 'rgba(0,0,0,0.85)';
                ctx.shadowBlur  = 3;
                ctx.fillText(it.badge, cx, cy + iconR * 1.55);
                ctx.shadowBlur  = 0;
            }
            const rect = { cx, cy, r: iconR * 1.6 };
            if (it.key === 'missions')    _missionsBtnRect    = rect;
            if (it.key === 'leaderboard') _leaderboardBtnRect = rect;
            if (it.key === 'challenge')   _challengeBtnRect   = rect;
            if (it.key === 'shop')        _shopBtnRect        = rect;
            if (it.key === 'settings')    _settingsBtnRect    = rect;
        });
    }

    // ── Missions drawer ──────────────────────────────────────────────────
    // Opened from the rail's Missions icon. Same 3-column progress/label/
    // reward rows the old always-visible list used, just inside a panel now.
    if (showMissions) {
        drawMenuBackdrop();

        // Rewarded-ad shard bonus row: only where the ads bridge exists (iOS/Android).
        // The open web build has no ad SDK, so drop the row and the divider entirely.
        // A portal page (web.js webPortal) also drops the "in the app" version of it.
        const _hasAdRow = !!window.webkit?.messageHandlers?.ads && !(webPortal() && shardsAdAppOnly());

        const panW   = Math.min(W * 0.62, 380);
        const rewStrFor = m => `+${MISSION_REWARD_BY_TIER[MISSION_DEFS[dailyMissionIdx[m]].tier]} ⧫`;
        // Bottom row: the once-per-day rewarded-ad shard bonus (constants.js
        // SHARDS_AD_REWARD). Unlike the 3 mission rows above it, this one is a button.
        const adRewStr  = `+${SHARDS_AD_REWARD} ⧫`;
        const _adAppOnly = shardsAdAppOnly();
        const adLabel   = _adAppOnly ? T.watchAdShardsApp : T.watchAdShards;
        const adClaimed = shardsAdClaimedToday;
        const adReady   = shardsAdReady && !adClaimed;
        let mFsz = FS * 0.024;
        const rewFont = () => `bold ${mFsz * 1.12}px ${FONT_UI}`;
        const measureCols = () => {
            ctx.font = `${mFsz}px ${FONT_UI}`;
            let pw = 0, lw = 0;
            for (let m = 0; m < dailyMissionIdx.length; m++) {
                const d  = MISSION_DEFS[dailyMissionIdx[m]];
                const lb = (T.missionDesc && T.missionDesc[d.id]) || d.id;
                const v  = Math.min(dailyMissionStats[d.stat] || 0, d.target);
                const shown = dailyMissionsClaimed[m] ? '✓' : `${v}/${d.target}`;
                pw = Math.max(pw, ctx.measureText(shown).width);
                lw = Math.max(lw, ctx.measureText(lb).width);
            }
            if (_hasAdRow) lw = Math.max(lw, ctx.measureText(adLabel).width);
            ctx.font = rewFont();
            let rw = _hasAdRow ? ctx.measureText(adRewStr).width : 0;
            for (let m = 0; m < dailyMissionIdx.length; m++) rw = Math.max(rw, ctx.measureText(rewStrFor(m)).width);
            const gapPL = mFsz * 0.55, gapLR = mFsz * 1.6;
            return { pw, lw, rw, gapPL, gapLR, total: pw + gapPL + lw + gapLR + rw };
        };
        let mc = measureCols();
        const availW = panW * 0.84;
        if (mc.total > availW) {
            mFsz = Math.max(mFsz * availW / mc.total, FS * 0.013);
            mc = measureCols();
        }

        const padTop = H * 0.070, padBottom = H * 0.050, titleH = H * 0.075, rowH = H * 0.062;
        // + a divider gap + one more row for the rewarded-ad bonus at the bottom
        // (only when the ad row is shown -- see _hasAdRow).
        const dividerGap = rowH * 0.45;
        const panH = padTop + titleH + rowH * dailyMissionIdx.length
            + (_hasAdRow ? dividerGap + rowH : 0) + padBottom;
        const panX = W / 2 - panW / 2, panY = H / 2 - panH / 2;
        _missionsPanelRect = { x: panX, y: panY, w: panW, h: panH };

        drawMenuPanel(panX, panY, panW, panH, 12);

        ctx.textAlign   = 'center';
        ctx.font        = `bold ${FS * 0.030}px ${FONT_UI}`;
        ctx.fillStyle   = 'rgba(165,190,255,0.95)';
        ctx.shadowColor = 'rgba(0,0,0,0.90)';
        ctx.shadowBlur  = 5;
        // Every submenu title (Missions/Ships/Settings/Shop/currency info) is
        // nudged up by this same FS-relative amount so it sits a touch clear of
        // its own title band's bottom edge -- opens a little breathing room
        // between the heading and the content below without moving the content.
        ctx.fillText(T.missions, W / 2, panY + padTop + titleH / 2 - FS * 0.013);
        ctx.shadowBlur  = 0;

        const blockX  = W / 2 - mc.total / 2;
        const progRX  = blockX + mc.pw;
        const labelLX = progRX + mc.gapPL;
        const rewRX   = blockX + mc.total;
        let rowY = panY + padTop + titleH + rowH / 2;
        for (let m = 0; m < dailyMissionIdx.length; m++) {
            const def   = MISSION_DEFS[dailyMissionIdx[m]];
            const label = (T.missionDesc && T.missionDesc[def.id]) || def.id;
            const done  = dailyMissionsClaimed[m];
            const val   = Math.min(dailyMissionStats[def.stat] || 0, def.target);
            ctx.font        = `${mFsz}px ${FONT_UI}`;
            ctx.shadowColor = 'rgba(0,0,0,0.85)';
            ctx.shadowBlur  = 2;
            ctx.fillStyle   = done ? `rgba(120,255,150,0.90)` : `rgba(175,190,225,0.80)`;
            ctx.textAlign   = 'right';
            ctx.fillText(done ? '✓' : `${val}/${def.target}`, progRX, rowY);
            ctx.textAlign   = 'left';
            ctx.fillText(label, labelLX, rowY);
            ctx.textAlign   = 'right';
            ctx.font        = rewFont();
            ctx.fillStyle   = `rgba(255,228,125,${done ? 0.62 : 1.0})`;
            ctx.shadowColor = `rgba(255,205,60,${done ? 0.35 : 0.60})`;
            ctx.shadowBlur  = 7;
            ctx.fillText(rewStrFor(m), rewRX, rowY);
            ctx.shadowBlur  = 0;
            rowY += rowH;
        }

        // ── Rewarded-ad shard bonus row ──────────────────────────────────
        // A button, not a passive tracker: tapped in input.js -> shardsAdRequest.
        // Dimmed when already claimed today or when native has no ad loaded.
        // Skipped where there is no ads bridge at all (_hasAdRow). Web without its own
        // rewarded ad labels it "in the app" (_adAppOnly); input.js opens the app-only sheet.
        _shardsAdBtnRect = null;
        if (_hasAdRow) {
            rowY += dividerGap;
            ctx.strokeStyle = 'rgba(65,88,155,0.35)';
            ctx.lineWidth   = 1;
            ctx.beginPath();
            ctx.moveTo(blockX, rowY - rowH * 0.62);
            ctx.lineTo(rewRX,  rowY - rowH * 0.62);
            ctx.stroke();

            _shardsAdBtnRect = { x: panX + panW * 0.05, y: rowY - rowH * 0.80, w: panW * 0.90, h: rowH * 1.35 };

            ctx.font        = `${mFsz}px ${FONT_UI}`;
            ctx.shadowColor = 'rgba(0,0,0,0.85)';
            ctx.shadowBlur  = 2;
            ctx.fillStyle   = adClaimed ? `rgba(120,255,150,0.90)` : `rgba(175,190,225,${adReady ? 0.92 : 0.38})`;
            ctx.textAlign   = 'right';
            ctx.fillText(adClaimed ? '✓' : '▶', progRX, rowY);
            ctx.textAlign   = 'left';
            ctx.fillText(adLabel, labelLX, rowY);
            ctx.textAlign   = 'right';
            ctx.font        = rewFont();
            ctx.fillStyle   = `rgba(255,228,125,${adClaimed ? 0.62 : adReady ? 1.0 : 0.45})`;
            ctx.shadowColor = `rgba(255,205,60,${adClaimed ? 0.35 : adReady ? 0.60 : 0.25})`;
            ctx.shadowBlur  = 7;
            ctx.fillText(adRewStr, rewRX, rowY);
            ctx.shadowBlur  = 0;
        }

        ctx.textAlign = 'center';
    }

    // ── ALL SHIPS sheet ──────────────────────────────────────────────────
    // Opened from the "ALL SHIPS" link under the hero ship. The full roster
    // (locked cost/stardust gate, mastery pips, active perk) that used to live
    // permanently on the base screen -- same per-ship rendering rules, just on
    // its own full-bleed screen with room to breathe instead of squeezed
    // between a stat block and a perk-text gap (Cockpit-Kritik observation 4).
    if (showShipPicker) {
        drawMenuBackdrop();

        // Same dark rounded card every other submenu (Missions/Shop/Settings/
        // currency info) uses -- this one used to be a bare full-bleed dim with
        // no card at all, reading as inconsistent with the rest of the UI. Wider
        // than those panels' own caps since a 4-wide ship grid needs the room,
        // but drawn with real margin on all sides so dimmed background still
        // shows around it like every other panel.
        const shipPanW = W * 0.70, shipPanH = H * 0.88;
        const shipPanX = W * 0.15, shipPanY = H / 2 - shipPanH / 2;
        drawMenuPanel(shipPanX, shipPanY, shipPanW, shipPanH, 14);

        ctx.textAlign   = 'center';
        ctx.font        = `bold ${FS * 0.032}px ${FONT_UI}`;
        ctx.fillStyle   = 'rgba(255,225,110,0.95)';
        ctx.shadowColor = 'rgba(0,0,0,0.9)';
        ctx.shadowBlur  = 5;
        ctx.fillText(T.ships, W / 2, shipPanY + H * 0.06 + FS * 0.005); // nudged down a touch instead of up like the other submenu titles; see T.missions title note
        ctx.shadowBlur  = 0;

        // Shard/stardust wallet -- the numbers that matter when choosing a
        // ship, now read here instead of a permanent HUD line.
        {
            ctx.font = `bold ${FS * 0.024}px ${FONT_UI}`;
            const shardTxt = `${shards} ⧫`;
            // Stardust is shown unconditionally now (2026-09-22). It used to hide at 0
            // and again once SOLARIS was owned, so the number a new player most needs
            // explained was invisible on exactly the day they could first ask about it.
            // The label says what the number counts; ✦ alone never did.
            const starTxt  = `${stardust} ✦`;
            const starLbl  = T.flightDays;
            const gapW     = FS * 0.026;
            const shardW = ctx.measureText(shardTxt).width;
            const starW  = ctx.measureText(starTxt).width;
            ctx.font = `bold ${FS * 0.016}px ${FONT_UI}`;
            const lblW = ctx.measureText(starLbl).width;
            const walletY = shipPanY + H * 0.06 + FS * 0.040;
            ctx.textAlign = 'left';
            const startXw = W / 2 - (shardW + gapW + starW + FS * 0.010 + lblW) / 2;
            ctx.font = `bold ${FS * 0.024}px ${FONT_UI}`;
            ctx.fillStyle = 'rgba(255,225,110,0.95)';
            ctx.fillText(shardTxt, startXw, walletY);
            const starX = startXw + shardW + gapW;
            ctx.fillStyle = 'rgba(120,225,255,0.95)';
            ctx.fillText(starTxt, starX, walletY);
            ctx.font = `bold ${FS * 0.016}px ${FONT_UI}`;
            ctx.fillStyle = 'rgba(120,225,255,0.62)';
            ctx.fillText(starLbl, starX + starW + FS * 0.010, walletY + FS * 0.002);
            ctx.textAlign = 'center';
            // Tapping the ✦ half opens the stardust path (below): "what is this number
            // for?" answered where the number is, not in the Settings explainer two
            // panels away. The shards half stays inert - its answer is the grid below it.
            _stardustBtnRect = {
                x: starX - FS * 0.012, y: walletY - FS * 0.024,
                w: starW + FS * 0.010 + lblW + FS * 0.024, h: FS * 0.048,
            };
        }

        // PAINT pill (Hangar paint, constants.js PAINT_*): top-right of the card, in the
        // flown ship's glow. Hidden until the first paid ship is owned, or the Lackiermeister
        // IAP is (a buyer must reach what they paid for).
        // Web: the Lackiererei is app-only, so the pill is drawn greyed out and its tap
        // opens the "in the app" sheet (input.js); same gate and place as in the apps.
        // A portal page (web.js webPortal) does not draw it.
        _paintBtnRect = null;
        if (((unlockedSkins & (1 << LIVERY_GATE_SKIN)) || allPaintsOwned) && !webPortal()) {
            const [pr, pg, pb] = isWeb() ? [150, 158, 180] : SKINS[activeSkin].shadow;
            const _pk = isWeb() ? 0.45 : 1;
            ctx.font = `bold ${FS * 0.020}px ${FONT_UI}`;
            const pillH = Math.max(H * 0.058, FS * 0.040);
            const pillW = ctx.measureText(T.paint).width + pillH * 1.5;
            const pillX = shipPanX + shipPanW - pillW - H * 0.035;
            const pillY = shipPanY + H * 0.035;
            ctx.beginPath(); ctx.roundRect(pillX, pillY, pillW, pillH, pillH / 2);
            ctx.fillStyle   = `rgba(${pr},${pg},${pb},${0.14 * _pk})`;
            ctx.fill();
            ctx.strokeStyle = `rgba(${pr},${pg},${pb},${0.70 * _pk})`;
            ctx.lineWidth   = 1.5;
            ctx.stroke();
            ctx.beginPath();
            ctx.arc(pillX + pillH * 0.55, pillY + pillH / 2, pillH * 0.16, 0, Math.PI * 2);
            ctx.fillStyle = `rgba(${pr},${pg},${pb},${0.95 * _pk})`;
            ctx.fill();
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillStyle = isWeb() ? 'rgba(170,178,200,0.50)' : 'rgba(235,240,255,0.95)';
            ctx.fillText(T.paint, pillX + pillW / 2 + pillH * 0.22, pillY + pillH / 2 + 1);
            ctx.textBaseline = 'alphabetic';
            // Tap target padded to a thumb, the drawn pill stays slim.
            const padT = Math.max(0, (44 - pillH) / 2);
            _paintBtnRect = { x: pillX - padT, y: pillY - padT, w: pillW + padT * 2, h: pillH + padT * 2 };
        }

        // "All now" chip (shop concept S6): top-left, the PAINT pill's mirror, in the ships
        // product's gold, with the store price when known. This sheet is where a player reads
        // "in N days" under the locked ships, so the shortcut sits next to the wait. Apps only
        // (web has no IAP bridge) and only while a ship is still locked.
        _shipsShopBtnRect = null;
        const _paidMask = (1 << SKINS.length) - 2;
        if (!isWeb() && !allShipsOwned && (unlockedSkins & _paidMask) !== _paidMask) {
            const price = iapPrices.unlock_all_ships;
            const txt = price ? `${T.shopAllNow} · ${price}` : T.shopAllNow;
            const pillH = Math.max(H * 0.058, FS * 0.040);
            const pillX = shipPanX + H * 0.035;
            const pillY = shipPanY + H * 0.035;
            ctx.font = `bold ${FS * 0.032}px ${FONT_UI}`;
            const maxW = W / 2 - ctx.measureText(T.ships).width / 2 - FS * 0.02 - pillX - pillH * 0.9;
            const fsz = _shopFitFont(txt, FS * 0.018, FS * 0.011, maxW, true);
            ctx.font = `bold ${fsz}px ${FONT_UI}`;
            const pillW = ctx.measureText(txt).width + pillH * 0.9;
            ctx.beginPath(); ctx.roundRect(pillX, pillY, pillW, pillH, pillH / 2);
            ctx.fillStyle   = 'rgba(255,200,90,0.12)';
            ctx.fill();
            ctx.strokeStyle = 'rgba(255,200,90,0.65)';
            ctx.lineWidth   = 1.5;
            ctx.stroke();
            ctx.textAlign    = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillStyle    = 'rgba(255,220,140,0.95)';
            ctx.fillText(txt, pillX + pillW / 2, pillY + pillH / 2 + 1);
            ctx.textBaseline = 'alphabetic';
            const padT = Math.max(0, (44 - pillH) / 2);
            _shipsShopBtnRect = { x: pillX - padT, y: pillY - padT, w: pillW + padT * 2, h: pillH + padT * 2 };
        }

        const gridCX    = W / 2;
        // rowY2 sat close enough to the panel's own bottom edge that row 2's
        // name/cost/perk text nearly touched it (direct feedback) -- moved up
        // together with the panel height shrinking above it, rather than just
        // padding the panel taller, so row 1 and row 2 both get a fair share
        // of the card instead of row 2 alone eating the leftover space.
        const rowY1     = shipPanY + H * 0.33;
        const rowY2     = shipPanY + H * 0.63;
        // Bigger than the base screen's old inline grid ever could afford --
        // this sheet has nothing else competing for the space, so the ships
        // themselves carry the screen instead of the (already-generous) text
        // around them.
        const cellR     = Math.min(UI_H * 0.065, H * 0.14);
        const cellGap   = Math.max(cellR * 3.0, (W * 0.72) / GRID_COLS);
        const rowHalfW  = (GRID_COLS - 1) * cellGap / 2;
        const startXg   = gridCX - rowHalfW;

        _skinBtnRects = [];
        // Tracks the selected ship's own position so the active-perk line below
        // can sit directly under IT, not at some fixed spot that only lines up
        // when the selection happens to be centred (Cockpit-Kritik follow-up:
        // the perk used to float under the grid's centre regardless of which
        // ship, in either row, was actually selected).
        let selectedCx = gridCX, selectedCy = rowY1;

        for (let i = 0; i < SKINS.length; i++) {
            const row = Math.floor(i / GRID_COLS);
            const col = i % GRID_COLS;
            const cx  = startXg + col * cellGap;
            const cy  = row === 0 ? rowY1 : rowY2;
            const unlocked = !!(unlockedSkins & (1 << i));
            const selected = activeSkin === i;

            if (!unlocked) {
                _skinBtnRects.push({ cx, cy, r: cellR * 1.5 });
                ctx.beginPath();
                ctx.arc(cx, cy, cellR * 0.78, 0, Math.PI * 2);
                ctx.strokeStyle = 'rgba(90,95,130,0.50)';
                ctx.lineWidth   = 1.5;
                ctx.stroke();
                shipPath(cx, cy, cellR * 0.48);
                ctx.fillStyle   = 'rgba(150,160,205,0.28)';
                ctx.fill();
                ctx.strokeStyle = 'rgba(170,180,220,0.35)';
                ctx.lineWidth   = 1;
                ctx.stroke();
                ctx.shadowColor = 'rgba(0,0,0,0.85)';
                ctx.shadowBlur  = 3;
                if (SKINS[i].cost) {
                    ctx.font      = `bold ${FS * 0.018}px ${FONT_UI}`;
                    ctx.fillStyle = 'rgba(255,225,110,0.95)';
                    ctx.fillText(`${SKINS[i].cost} ⧫`, cx, cy + cellR * 1.35);
                }
                // The gate used to read "3/5 ✦", which is the player doing arithmetic the
                // game already knows the answer to. It now says how many days are left,
                // over a thin bar for the shape of the wait; a met gate says nothing at
                // all, because by then only shards are still missing.
                if (SKINS[i].stardustGate && stardust < SKINS[i].stardustGate) {
                    const left  = SKINS[i].stardustGate - stardust;
                    const gateY = SKINS[i].cost ? cy + cellR * 1.75 : cy + cellR * 1.35;
                    ctx.font      = `bold ${FS * 0.015}px ${FONT_UI}`;
                    ctx.fillStyle = 'rgba(120,225,255,0.95)';
                    ctx.fillText(left <= 1 ? T.tomorrow : T.inDays.replace('{n}', left), cx, gateY);
                    const barW = cellR * 1.6, barH = Math.max(1.5, FS * 0.003);
                    const barY = gateY + FS * 0.013;
                    ctx.fillStyle = 'rgba(120,225,255,0.22)';
                    ctx.fillRect(cx - barW / 2, barY, barW, barH);
                    ctx.fillStyle = 'rgba(120,225,255,0.85)';
                    ctx.fillRect(cx - barW / 2, barY, barW * Math.min(1, stardust / SKINS[i].stardustGate), barH);
                }
                ctx.shadowBlur = 0;
                continue;
            }

            _skinBtnRects.push({ cx, cy, r: cellR * 1.5 });
            const [sr, sg, sb] = SKINS[i].shadow;
            if (selected) {
                selectedCx = cx;
                selectedCy = cy;
                ctx.save();
                shipPath(cx, cy, cellR * 1.15);
                ctx.strokeStyle = `rgba(${sr},${sg},${sb},0.50)`;
                ctx.lineWidth   = 2.5;
                ctx.shadowColor = `rgba(${sr},${sg},${sb},0.60)`;
                ctx.shadowBlur  = 12;
                ctx.stroke();
                ctx.shadowBlur  = 0;
                ctx.restore();
            }
            drawShip(cx, cy, cellR * 0.70, SKINS[i].color, sr, sg, sb, selected ? 22 : 8, true, paintOf(i));
            if (selected && i > 0) {
                const lvl   = masteryLevel(i);
                const pipR  = cellR * 0.065, pipGap = cellR * 0.22;
                const pipsW = (MASTERY_XP_THRESHOLDS.length - 2) * pipGap;
                for (let p = 0; p < MASTERY_XP_THRESHOLDS.length - 1; p++) {
                    const px = cx - pipsW / 2 + p * pipGap;
                    const py = cy - cellR * 0.95;
                    ctx.beginPath();
                    ctx.arc(px, py, pipR, 0, Math.PI * 2);
                    if (p < lvl) {
                        ctx.fillStyle   = `rgba(${sr},${sg},${sb},0.90)`;
                        ctx.shadowColor = `rgba(${sr},${sg},${sb},0.70)`;
                        ctx.shadowBlur  = 5;
                        ctx.fill();
                        ctx.shadowBlur  = 0;
                    } else {
                        ctx.strokeStyle = `rgba(${sr},${sg},${sb},0.40)`;
                        ctx.lineWidth   = 1;
                        ctx.stroke();
                    }
                }
            }
            ctx.font        = `${FS * 0.020}px ${FONT_UI}`;
            ctx.fillStyle   = selected ? `rgba(${sr},${sg},${sb},0.95)` : 'rgba(160,175,220,0.65)';
            ctx.shadowColor = 'rgba(0,0,0,0.85)';
            ctx.shadowBlur  = selected ? 8 : 3;
            ctx.fillText(SKINS[i].name, cx, cy + cellR * 1.35);
            ctx.shadowBlur  = 0;
        }

        // Active perk, directly under the SELECTED ship's own name (selectedCx/
        // selectedCy, tracked in the loop above) -- not a fixed spot under the
        // grid's centre, which only ever lined up by coincidence. The row gap
        // (rowY2-rowY1 above) is sized generously enough that this always
        // clears row 2 even when row 1's ship is selected; clamped horizontally
        // so a wide string doesn't run off-screen for an edge-column ship.
        // Web only: VOID's line also names its every-3rd-shield-double perk (systems.js shield pickup).
        const activePerkTpl = isWeb() && activeSkin === 5 ? T.webSkinPerkVoid : T.skinPerks && T.skinPerks[activeSkin];
        const activePerk = activePerkTpl && activePerkTpl.replace('{v}', skinPerkValue(activeSkin));
        if (activePerk) {
            const [sr, sg, sb] = SKINS[activeSkin].shadow;
            let perkFsz = FS * 0.020;
            ctx.font = `${perkFsz}px ${FONT_UI}`;
            const maxW = Math.min(W * 0.9, 820) - 40;
            const textW = ctx.measureText(activePerk).width;
            if (textW > maxW) {
                perkFsz = Math.max(perkFsz * maxW / textW, FS * 0.012);
                ctx.font = `${perkFsz}px ${FONT_UI}`;
            }
            const perkHalfW = ctx.measureText(activePerk).width / 2;
            const perkX = Math.min(Math.max(selectedCx, 20 + perkHalfW), W - 20 - perkHalfW);
            const perkY = selectedCy + cellR * 1.75;
            ctx.fillStyle   = `rgba(${sr},${sg},${sb},0.85)`;
            ctx.shadowColor = 'rgba(0,0,0,0.90)';
            ctx.shadowBlur  = 4;
            ctx.fillText(activePerk, perkX, perkY);
            ctx.shadowBlur  = 0;
        }

        ctx.textAlign = 'center';
    }

    // ── Paint sheet (Hangar paint, paint.js drawPaintSheet) ──────────────
    drawPaintSheet();

    // Shared pill-button helper, used by the Settings panel's Music/FX toggle
    // row below. Used to also draw the base screen's own button rows before
    // CONCEPT A moved those into the icon rail; kept here since the panel
    // still wants the same pill look for its own toggles.
    const btnFontSz = FS * 0.024 - 1;
    ctx.font = `${btnFontSz}px ${FONT_UI}`;
    const pad = FS * 0.011;
    const drawBtn = (bCx, bCy, label, active, blue, fixedW, fixedH) => {
        let bw = fixedW, bh = fixedH || H * 0.055;
        if (bw == null) {
            bw = ctx.measureText(label).width + pad;
        } else {
            const maxTextW = bw * 0.86;
            const textW = ctx.measureText(label).width;
            if (textW > maxTextW) {
                const sizeMatch = ctx.font.match(/([\d.]+)px/);
                if (sizeMatch) {
                    const shrunk = parseFloat(sizeMatch[1]) * maxTextW / textW;
                    ctx.font = ctx.font.replace(/[\d.]+px/, `${shrunk}px`);
                }
            }
        }
        const bx = bCx - bw / 2, by = bCy - bh / 2;
        const bgA = active ? a * 0.82 : a * 0.55;
        const bg  = active
            ? (blue ? `rgba(14,26,62,${bgA})` : `rgba(12,44,24,${bgA})`)
            : `rgba(10,12,26,${bgA})`;
        const glowClr = active
            ? (blue ? `rgba(80,130,255,${a * 0.45})` : `rgba(60,200,100,${a * 0.45})`)
            : 'transparent';
        if (active) {
            // A baked draw (_bakedDraw): the glow was ~17 ms a frame on a Mali.
            _bakedDraw(`btn|${bx},${by},${bw},${bh},${bg},${glowClr}`, bx, by, bx + bw, by + bh, 8 * 2, (g) => {
                g.shadowColor = glowClr; g.shadowBlur = 8;
                g.fillStyle = bg;
                g.beginPath(); g.roundRect(bx, by, bw, bh, 5); g.fill();
            });
        } else {
            ctx.shadowBlur = 0;
            ctx.fillStyle = bg;
            ctx.beginPath(); ctx.roundRect(bx, by, bw, bh, 5); ctx.fill();
        }
        ctx.beginPath(); ctx.roundRect(bx, by, bw, bh, 5);
        ctx.strokeStyle = active
            ? (blue ? `rgba(90,140,255,${a * 0.65})` : `rgba(70,215,110,${a * 0.65})`)
            : `rgba(50,55,90,${a * 0.40})`;
        ctx.lineWidth = 1; ctx.shadowBlur = 0; ctx.stroke();
        ctx.fillStyle = active
            ? (blue ? `rgba(140,175,255,${a})` : `rgba(90,230,125,${a})`)
            : `rgba(95,100,145,${a * 0.70})`;
        ctx.fillText(label, bCx, bCy);
        return { x: bx, y: by, w: bw, h: bh };
    };

    // Settings panel - drawn last so it overlays everything.
    // Layout flows top-down from a fixed set of section heights/gaps rather
    // than fixed fractions of panH, so it never overlaps as content grows
    // (the old fixed-percentage layout broke once a 5th language was added).
    if (showSettings) {
        drawMenuBackdrop();

        // 400 (was 340) since 17.1: the 4x4 language grid needs the width, so a name
        // like "Indonesia" or "Portugues" is not shrunk far below its row neighbours.
        const panW = Math.min(W * 0.62, 400);
        // Shared horizontal span for every row in the panel -- the audio row, the
        // ghost row, and the language grid all start/end at the same x, so the whole
        // stack reads as one aligned block instead of three differently-sized rows
        // floating inside the panel.
        const rowW  = panW * 0.84;
        const rowX0 = W / 2 - rowW / 2;

        // Nominal section heights, computed before knowing whether they'll actually
        // fit. The optional privacy section already made this variable; the ghost
        // row added a fixed amount on top of that, and with everything present at
        // once (privacy + ghost + all 15 languages) the sum can exceed the screen
        // on a short device -- exactly the "old fixed-percentage layout broke once
        // a 5th language was added" failure this whole block's comment already
        // warns about, just triggered by a new row instead of a new language. Rather
        // than hand-tune every gap to *probably* fit, scale every nominal height down
        // by the same factor when the total overshoots, so panH is only ever as big
        // as what's actually on screen -- content stays proportioned, it's just
        // uniformly denser on the device that needs it instead of hanging off the
        // bottom edge.
        const nPadTop     = H * 0.060;
        const nPadBottom  = H * 0.040;
        const nTitleH     = H * 0.070;
        const nAudioRowH  = H * 0.075;
        const nLangLabelH = H * 0.045;
        const nLbh        = H * 0.080;
        const nLbGap      = H * 0.018;
        const nSectionGap = H * 0.045;

        // Only shown once the native layer confirms the UMP SDK actually requires
        // it for this player's region (see state.js's privacyOptionsRequired) -
        // most players outside the EEA/UK/CH/opted-in US states never see this row.
        const hasPrivacyBtn   = !!window.webkit?.messageHandlers?.ads && privacyOptionsRequired;
        const nPrivacyBtnH    = H * 0.062;
        const nPrivacySectionH = hasPrivacyBtn ? nSectionGap + nPrivacyBtnH : 0;

        // Daily-reminder toggle (src/notify.js) - shown wherever the native
        // notification bridge exists, unlike the privacy row which is EEA-only.
        const hasNotifBtn    = !!(window._tunlHasNotifBridge && window._tunlHasNotifBridge());
        const nNotifBtnH     = H * 0.062;
        const nNotifSectionH = hasNotifBtn ? nSectionGap + nNotifBtnH : 0;

        // "HOW IT WORKS" row -- opens the shards/stardust/coins/hazards explainer
        // (showCurrencyInfo). Always present, unlike the EEA-only privacy row and
        // the bridge-gated notif row above it; this is where that explainer lives
        // now that it's off the ALL SHIPS sheet.
        const nGuideBtnH     = H * 0.062;
        const nGuideSectionH = nSectionGap + nGuideBtnH;

        const langCols   = LANG_ORDER.length > 12 ? 4 : LANG_ORDER.length > 10 ? 3 : 2;
        const langRows   = Math.ceil(LANG_ORDER.length / langCols);
        const nLangListH = langRows * nLbh + Math.max(0, langRows - 1) * nLbGap;
        const nPanH = nPadTop + nTitleH + nAudioRowH + nSectionGap + nLangLabelH + nLangListH + nPrivacySectionH + nNotifSectionH + nGuideSectionH + nPadBottom;

        // Leave a hair of margin inside the 0.02..0.98 clamp band below rather than
        // filling it exactly, so this never comes down to a single rounding error.
        const panHCap = H * 0.94;
        const settingsScale = Math.min(1, panHCap / nPanH);

        const padTop     = nPadTop     * settingsScale;
        const padBottom  = nPadBottom  * settingsScale;
        const titleH     = nTitleH     * settingsScale;
        const audioRowH  = nAudioRowH  * settingsScale;
        const langLabelH = nLangLabelH * settingsScale;
        const lbh        = nLbh        * settingsScale;
        const lbGap      = nLbGap      * settingsScale;
        const sectionGap = nSectionGap * settingsScale;
        const privacyBtnH = nPrivacyBtnH * settingsScale;
        const notifBtnH   = nNotifBtnH   * settingsScale;
        const guideBtnH   = nGuideBtnH   * settingsScale;
        const langListH  = nLangListH  * settingsScale;
        const privacySectionH = nPrivacySectionH * settingsScale;
        const notifSectionH   = nNotifSectionH   * settingsScale;
        const panH = nPanH * settingsScale;

        const panX = W / 2 - panW / 2;
        const panY = Math.max(H * 0.02, Math.min(H * 0.98 - panH, H / 2 - panH / 2));
        _settingsPanelRect = { x: panX, y: panY, w: panW, h: panH };

        drawMenuPanel(panX, panY, panW, panH, 12);

        ctx.textAlign    = 'center';
        ctx.textBaseline = 'middle';

        let y = panY + padTop;

        // Title
        ctx.font        = `bold ${FS * 0.030}px ${FONT_UI}`;
        ctx.fillStyle   = 'rgba(165,190,255,0.95)';
        ctx.shadowColor = 'rgba(0,0,0,0.90)';
        ctx.shadowBlur  = 5;
        ctx.fillText(T.settings, W / 2, y + titleH / 2 - FS * 0.013); // see T.missions title note
        ctx.shadowBlur  = 0;
        y += titleH;

        // Audio toggle row (Music/FX) - each button takes exactly half of rowW, split
        // by audioGap, so the pair spans the same edges as the language grid below
        // rather than sizing itself to its own label.
        {
            const audioBY    = y + audioRowH / 2;
            const audioGap   = W * 0.02;
            const halfW      = (rowW - audioGap) / 2;
            const musicCX    = rowX0 + halfW / 2;
            const fxCX       = rowX0 + rowW - halfW / 2;
            const musicLabel = [T.musicOff, T.musicLow, T.musicOn][musicLevel];
            const fxLabel    = [T.fxOff,    T.fxLow,    T.fxOn][fxLevel];
            ctx.font = `${FS*0.022}px ${FONT_UI}`;
            _btnMusicRect = drawBtn(musicCX, audioBY, musicLabel, musicOn, false, halfW);
            ctx.font = `${FS*0.022}px ${FONT_UI}`;   // drawBtn may have shrunk it for musicLabel
            _btnFxRect    = drawBtn(fxCX,    audioBY, fxLabel,    fxOn,    false, halfW);
        }
        y += audioRowH + sectionGap;

        // Language section label
        ctx.font        = `bold ${FS * 0.021}px ${FONT_UI}`;
        ctx.fillStyle   = 'rgba(180,200,250,0.95)';
        ctx.shadowColor = 'rgba(0,0,0,0.90)';
        ctx.shadowBlur  = 3;
        ctx.fillText(T.language, W / 2, y + langLabelH / 2 - 2);
        ctx.shadowBlur  = 0;
        y += langLabelH;

        _langBtnRects = [];
        const lbw  = (rowW - lbGap * (langCols - 1)) / langCols;
        const lbx0 = rowX0;
        for (let i = 0; i < LANG_ORDER.length; i++) {
            const code   = LANG_ORDER[i];
            const lang   = LANGS[code];
            const col    = i % langCols;
            const row    = Math.floor(i / langCols);
            const lbx    = lbx0 + col * (lbw + lbGap);
            const lby    = y + row * (lbh + lbGap);
            const active = activeLang === code;

            ctx.fillStyle = active ? 'rgba(28,50,90,0.88)' : 'rgba(15,18,40,0.72)';
            ctx.beginPath();
            ctx.roundRect(lbx, lby, lbw, lbh, 7);
            ctx.fill();
            ctx.strokeStyle = active ? 'rgba(80,140,255,0.70)' : 'rgba(50,60,100,0.38)';
            ctx.lineWidth   = active ? 1.5 : 1;
            ctx.stroke();

            // Shrink the label font to fit narrower buttons (4-col grid, long
            // names like "Indonesia" / "Ελληνικά") instead of overflowing.
            let langFontPx = FS * 0.023;
            ctx.font = `${active ? 'bold ' : ''}${langFontPx}px ${FONT_UI}`;
            const nameW = ctx.measureText(lang.name).width;
            const maxNameW = lbw * 0.88;
            if (nameW > maxNameW) {
                langFontPx *= maxNameW / nameW;
                ctx.font = `${active ? 'bold ' : ''}${langFontPx}px ${FONT_UI}`;
            }
            ctx.fillStyle = active ? 'rgba(140,180,255,0.97)' : 'rgba(150,170,220,0.88)';
            if (active) { ctx.shadowColor = 'rgba(80,140,255,0.55)'; ctx.shadowBlur = 10; }
            ctx.fillText(lang.name, lbx + lbw / 2, lby + lbh / 2);
            ctx.shadowBlur = 0;

            _langBtnRects.push({ x: lbx, y: lby, w: lbw, h: lbh, code });
        }
        y += langListH;

        // Re-entry point into the UMP consent form (see AdsManager.kt/.swift's
        // showPrivacyOptionsForm) - required by Google's policy wherever the
        // form itself is required, so players can change their mind after the
        // one-time launch prompt without reinstalling the app.
        _privacyChoicesBtnRect = null;
        if (hasPrivacyBtn) {
            y += sectionGap;
            const pbw = panW * 0.78, pby = y;
            const pbx = W / 2 - pbw / 2;
            ctx.fillStyle = 'rgba(15,18,40,0.72)';
            ctx.beginPath(); ctx.roundRect(pbx, pby, pbw, privacyBtnH, 7); ctx.fill();
            ctx.strokeStyle = 'rgba(90,120,160,0.50)';
            ctx.lineWidth   = 1;
            ctx.beginPath(); ctx.roundRect(pbx, pby, pbw, privacyBtnH, 7); ctx.stroke();
            ctx.font      = `${FS * 0.019}px ${FONT_UI}`;
            ctx.fillStyle = 'rgba(180,195,225,0.85)';
            ctx.fillText(T.privacyChoices, W / 2, pby + privacyBtnH / 2);
            _privacyChoicesBtnRect = { x: pbx, y: pby, w: pbw, h: privacyBtnH };
            y += privacyBtnH;
        }

        // Daily-reminder toggle (src/notify.js). Highlighted green when on, the
        // same active-state cue the language buttons use, plus a check so it still
        // reads at a glance. Tap toggles via input.js -> _tunlReminderEnable/Disable.
        _notifToggleRect = null;
        if (hasNotifBtn) {
            y += sectionGap;
            const nbw = panW * 0.78, nby = y;
            const nbx = W / 2 - nbw / 2;
            const on  = notifEnabled;
            ctx.fillStyle = on ? 'rgba(12,44,24,0.80)' : 'rgba(15,18,40,0.72)';
            ctx.beginPath(); ctx.roundRect(nbx, nby, nbw, notifBtnH, 7); ctx.fill();
            ctx.strokeStyle = on ? 'rgba(70,215,110,0.60)' : 'rgba(90,120,160,0.50)';
            ctx.lineWidth   = 1;
            ctx.beginPath(); ctx.roundRect(nbx, nby, nbw, notifBtnH, 7); ctx.stroke();
            const nLabel = T.notifPromptTitle + (on ? '  ✓' : '');
            let nFs = FS * 0.019;
            ctx.font = `${nFs}px ${FONT_UI}`;
            const nLabelW = ctx.measureText(nLabel).width;
            if (nLabelW > nbw * 0.88) {
                nFs = Math.max(nFs * nbw * 0.88 / nLabelW, FS * 0.013);
                ctx.font = `${nFs}px ${FONT_UI}`;
            }
            ctx.fillStyle = on ? 'rgba(120,235,150,0.92)' : 'rgba(180,195,225,0.85)';
            ctx.fillText(nLabel, W / 2, nby + notifBtnH / 2);
            _notifToggleRect = { x: nbx, y: nby, w: nbw, h: notifBtnH };
            y += notifBtnH;
        }

        // "HOW IT WORKS" row -- opens showCurrencyInfo (shards/stardust/coins/
        // hazards explainer). Same pill treatment as the privacy row, neutral
        // slate rather than the notif row's green since it's an action, not a
        // toggle. Tapped in input.js.
        // Apps only: the row shares its width with "★ RATE" (2026-10-09 rating concept R5), a
        // quiet link to the store's review form. The player taps it themselves, which both
        // stores allow; the system review sheet is never bound to a button.
        {
            y += sectionGap;
            const rowW = panW * 0.78, rowX = W / 2 - rowW / 2;
            _settingsRateBtnRect = null;
            let rateW = 0;
            const rLabel = `★ ${T.rateApp}`;
            if (!isWeb()) {
                ctx.font = `${FS * 0.019}px ${FONT_UI}`;
                rateW = Math.min(rowW * 0.40, Math.max(guideBtnH * 2, ctx.measureText(rLabel).width + guideBtnH * 0.9));
            }
            const rGap = rateW ? rowW * 0.03 : 0;
            const gbw = rowW - rateW - rGap, gby = y;
            const gbx = rowX;
            ctx.fillStyle = 'rgba(15,18,40,0.72)';
            ctx.beginPath(); ctx.roundRect(gbx, gby, gbw, guideBtnH, 7); ctx.fill();
            ctx.strokeStyle = 'rgba(120,140,200,0.50)';
            ctx.lineWidth   = 1;
            ctx.beginPath(); ctx.roundRect(gbx, gby, gbw, guideBtnH, 7); ctx.stroke();
            const gLabel = T.howItWorks;
            let gFs = FS * 0.019;
            ctx.font = `${gFs}px ${FONT_UI}`;
            const gLabelW = ctx.measureText(gLabel).width;
            if (gLabelW > gbw * 0.88) {
                gFs = Math.max(gFs * gbw * 0.88 / gLabelW, FS * 0.013);
                ctx.font = `${gFs}px ${FONT_UI}`;
            }
            ctx.fillStyle = 'rgba(190,200,240,0.90)';
            ctx.fillText(gLabel, gbx + gbw / 2, gby + guideBtnH / 2);
            _settingsGuideBtnRect = { x: gbx, y: gby, w: gbw, h: guideBtnH };
            if (rateW) {
                const rbx = gbx + gbw + rGap;
                ctx.fillStyle = 'rgba(15,18,40,0.72)';
                ctx.beginPath(); ctx.roundRect(rbx, gby, rateW, guideBtnH, 7); ctx.fill();
                ctx.strokeStyle = 'rgba(255,200,90,0.55)';
                ctx.lineWidth   = 1;
                ctx.beginPath(); ctx.roundRect(rbx, gby, rateW, guideBtnH, 7); ctx.stroke();
                let rFs = FS * 0.019;
                ctx.font = `${rFs}px ${FONT_UI}`;
                const rLabelW = ctx.measureText(rLabel).width;
                if (rLabelW > rateW * 0.88) {
                    rFs = Math.max(rFs * rateW * 0.88 / rLabelW, FS * 0.012);
                    ctx.font = `${rFs}px ${FONT_UI}`;
                }
                ctx.fillStyle = 'rgba(255,220,140,0.95)';
                ctx.fillText(rLabel, rbx + rateW / 2, gby + guideBtnH / 2);
                _settingsRateBtnRect = { x: rbx, y: gby, w: rateW, h: guideBtnH };
            }
            y += guideBtnH;
        }
    }

    // Shop (2026-10-09, layout A of the shop concept, user's picks:
    // https://claude.ai/artifact/Ubnf1p8wT8sHZkuZDpE4xr). Remove Ads, Unlock All Ships and
    // Lackiermeister side by side, one card each: a drawn picture of what it buys, the name,
    // one line of use, one line of value read live from the player's own state, and the
    // store's own price as the button (state.js iapPrices). The whole card is the tap target.
    // An owned card keeps its picture and says so instead of fading to grey text. Restore is
    // a text link in the header: Apple wants it findable, not a fourth product.
    // Apps only: web has no IAP bridge, so its greyed shop icon opens the "in the app"
    // sheet (drawAppOnlySheet) and this panel never opens there.
    if (showShop) {
        drawMenuBackdrop();

        // Landscape is the point: the panel takes the width and keeps the mockup's
        // proportion, so a tall screen (iPhone Duo) gets the same card, not a stretched one.
        const panW = Math.min(W * 0.90, 900);
        const panH = Math.min(H * 0.90, panW * 0.48);
        const panX = W / 2 - panW / 2;
        const panY = H / 2 - panH / 2;
        _shopPanelRect = { x: panX, y: panY, w: panW, h: panH };
        drawMenuPanel(panX, panY, panW, panH, 12);

        const padX = panW * 0.028;
        const headH = panH * 0.15;
        const allIapOwned = removeAdsOwned && allShipsOwned && allPaintsOwned;

        // Header: title left; restore link right, or a thank-you once all three are owned
        // (nothing left a restore could bring back).
        const headBase = panY + headH * 0.70;
        ctx.textAlign    = 'left';
        ctx.textBaseline = 'alphabetic';
        ctx.font        = `bold ${FS * 0.030}px ${FONT_UI}`;
        ctx.fillStyle   = 'rgba(165,190,255,0.95)';
        ctx.shadowColor = 'rgba(0,0,0,0.90)';
        ctx.shadowBlur  = 5;
        ctx.fillText(T.shop, panX + padX, headBase);
        ctx.shadowBlur  = 0;
        const titleW = ctx.measureText(T.shop).width;
        _restoreBtnRect = null;
        {
            const txt  = allIapOwned ? T.shopThanks : T.restorePurchases;
            const maxW = panW - padX * 3 - titleW;
            let fsz = FS * 0.017;
            ctx.font = `${fsz}px ${FONT_UI}`;
            const w0 = ctx.measureText(txt).width;
            if (w0 > maxW) { fsz = Math.max(fsz * maxW / w0, FS * 0.011); ctx.font = `${fsz}px ${FONT_UI}`; }
            const tw = ctx.measureText(txt).width;
            const tx = panX + panW - padX - tw;
            ctx.fillStyle = allIapOwned ? 'rgba(127,214,160,0.85)' : 'rgba(180,200,240,0.78)';
            ctx.fillText(txt, tx, headBase);
            if (!allIapOwned) {
                ctx.fillRect(tx, headBase + fsz * 0.22, tw, Math.max(1, fsz * 0.07));
                // Thumb-sized target around a slim link (the cards are hit-tested first).
                const hitH = Math.max(44, fsz * 2.4);
                _restoreBtnRect = { x: tx - 8, y: headBase - fsz * 0.35 - hitH / 2, w: tw + 16, h: hitH };
            }
        }

        const cardsY = panY + headH;
        const cardsH = panY + panH - panH * 0.055 - cardsY;
        const gap    = panW * 0.02;
        const cardW  = (panW - padX * 2 - gap * 2) / 3;
        const cards = [
            { id: 'remove_ads',        owned: removeAdsOwned, c: [143, 188, 255], vis: _shopVisAds,
              name: T.removeAds,     line: T.shopAdsLine,    value: T.shopAdsNote },
            { id: 'unlock_all_ships',  owned: allShipsOwned,  c: [255, 200,  90], vis: _shopVisShips,
              name: T.shopShipsName, line: T.shopShipsLine.replace('{a}', SKINS[1].name).replace('{b}', SKINS[SKINS.length - 1].name),
              value: _shopShipsValue() },
            { id: 'unlock_all_paints', owned: allPaintsOwned, c: [235, 130, 245], vis: _shopVisPaint,
              name: T.paintMaster,   line: T.paintMasterSub, value: _shopPaintValue() },
        ];
        const rects = _shopCards(cards, panX + padX, cardsY, cardW, cardsH, gap);
        _removeAdsBtnRect       = cards[0].owned ? null : rects[0];
        _unlockAllShipsBtnRect  = cards[1].owned ? null : rects[1];
        _unlockAllPaintsBtnRect = cards[2].owned ? null : rects[2];
        ctx.textAlign = 'center';
    }

    // HOW IT WORKS, opened from the Settings panel's row (_settingsGuideBtnRect) and drawn
    // here on top of it. The things that don't teach themselves by playing, in one panel
    // rather than tooltips. Opt-in (tap to open, tap outside to close, same as Shop/
    // Settings) rather than a forced hint - see docs/agents/onboarding.md for why an
    // unprompted hint was rejected here before.
    // A legend since 2026-09-29, not six paragraphs: row 1 the nine coins as their real
    // sprites (COIN_OBJECTS) with a word of effect each, collect | avoid; row 2 the three
    // things that need a sentence (warp hoop, repair wrench, the frenzy star in the ship's
    // own light); row 3 the two wallets, the stardust half opening the stardust path on top
    // (_hiwStardustRect, input.js). Content-sized, and shrunk in steps until it clears the
    // screen - the line count depends on the locale, so no single scale is known up front.
    _hiwStardustRect = null; _hiwHudRect = null;
    if (showCurrencyInfo) {
        drawMenuBackdrop();

        const COINS  = ['gold', 'blue', 'red', 'orange', 'green', 'bomb', 'laser', 'poison', 'drain'];
        const N_GOOD = 7;
        const fzKey  = _fzToneKey();
        const tiles  = [
            { head: T.hiwWarpT,   body: T.hiwWarp,   clr: 'rgba(170,150,255,0.95)' },
            { head: T.hiwRepairT, body: T.hiwRepair, clr: 'rgba(255,190,120,0.95)' },
            { head: T.frenzy,     body: T.hiwFrenzy, clr: coinTone(fzKey, 0.35, 0.95) },
        ];
        const wallets = [
            { glyph: '⧫', head: T.hiwShardsT,   body: T.hiwShards,          clr: 'rgba(255,225,110,1)' },
            { glyph: '✦', head: T.hiwStardustT, body: T.hiwStardust + ' ›', clr: 'rgba(160,232,255,1)' },
        ];
        const panW = Math.min(W * 0.88, 800);

        let scale = 1, L;
        for (let iter = 0; iter < 14; iter++) {
            const k = scale;
            const fs = FS * 0.0165 * k, capFs = FS * 0.0145 * k, labFs = FS * 0.0125 * k, headFs = fs * 0.92;
            const lh = fs * 1.32, capLh = capFs * 1.25;
            const padX = FS * 0.034 * k, padTop = FS * 0.030 * k, titleH = FS * 0.040 * k, gap = FS * 0.024 * k;
            const innerW = panW - padX * 2;
            const sepW   = FS * 0.03 * k;
            const colW   = (innerW - sepW) / COINS.length;
            const iconS  = FS * 0.017 * k;
            ctx.font = `${capFs}px ${FONT_UI}`;
            const caps = T.hiwCoins.map(t => _wrapLines(t, colW * 0.96));
            const capLines = Math.max(...caps.map(c => c.length));

            const tileW = innerW / 3, tIcon = FS * 0.022 * k, tTextOff = tIcon * 2.6;
            const tTextW = tileW - tTextOff - FS * 0.012 * k;
            ctx.font = `${fs}px ${FONT_UI}`;
            const tileLines = tiles.map(t => _wrapLines(t.body, tTextW));
            const tileRows  = Math.max(...tileLines.map(t => t.length));

            // A wallet reads as one line ("⧫ SHARDS from coins") where it fits, else the
            // body wraps under its head.
            const halfW = innerW / 2, glyphFs = fs * 1.35;
            const wLines = wallets.map(wl => {
                ctx.font = `bold ${glyphFs}px ${FONT_NUM}`;
                const gW = ctx.measureText(wl.glyph).width + fs * 0.6;
                const textW = halfW - gW - fs;
                ctx.font = `bold ${headFs}px ${FONT_UI}`;
                ctx.letterSpacing = trackPx(headFs * 0.1);   // as label() draws it
                const headW = ctx.measureText(wl.head).width + fs * 0.7;
                ctx.letterSpacing = '0px';
                ctx.font = `${fs}px ${FONT_UI}`;
                const inline = headW + ctx.measureText(wl.body).width <= textW;
                return { gW, headW, inline, body: inline ? [wl.body] : _wrapLines(wl.body, textW) };
            });
            const wRows = Math.max(...wLines.map(w => w.inline ? 1 : 1 + w.body.length));

            const sec1 = labFs * 1.9 + iconS * 2.7 + capLines * capLh;
            const sec2 = fs * 1.5 + tileRows * lh;
            const sec3 = wRows * lh;
            const panH = padTop + titleH + gap + sec1 + gap * 2 + sec2 + gap * 2 + sec3 + padTop;
            L = { fs, capFs, labFs, headFs, lh, capLh, padX, padTop, titleH, gap, sepW, colW, iconS, caps,
                  tileW, tIcon, tTextOff, tTextW, tileLines, halfW, glyphFs, wLines, sec1, sec2, sec3, panH };
            if (panH <= H * 0.92 || scale <= 0.6) break;
            scale *= 0.94;
        }
        const { fs, capFs, labFs, headFs, lh, capLh, padX, padTop, titleH, gap, sepW, colW, iconS, caps,
                tileW, tIcon, tTextOff, tTextW, tileLines, halfW, glyphFs, wLines, sec1, sec2, sec3, panH } = L;

        const panX = W / 2 - panW / 2, panY = H / 2 - panH / 2;
        _currencyInfoPanelRect = { x: panX, y: panY, w: panW, h: panH };
        drawMenuPanel(panX, panY, panW, panH, 14);

        // A coin sprite with the soft halo drawCoin gives it in the tunnel.
        const coinIcon = (type, x, y, s) => {
            const tk = type === 'frenzy' ? fzKey : type === 'repair' ? 'orange' : type;
            const g = ctx.createRadialGradient(x, y, s * 0.2, x, y, s * 2);
            g.addColorStop(0, coinTone(tk, 0, 0.18));
            g.addColorStop(1, coinTone(tk, 0, 0));
            ctx.beginPath(); ctx.arc(x, y, s * 2, 0, Math.PI * 2); ctx.fillStyle = g; ctx.fill();
            ctx.save(); ctx.translate(x, y); COIN_OBJECTS[type](s, gtime, 0); ctx.restore();
        };
        // Uppercase label with a little tracking, shrunk to fit maxW.
        const label = (text, x, y, sz, maxW) => {
            ctx.font = `bold ${sz}px ${FONT_UI}`;
            ctx.letterSpacing = trackPx(sz * 0.1);
            const w = ctx.measureText(text).width;
            if (w > maxW) { ctx.font = `bold ${sz * maxW / w}px ${FONT_UI}`; ctx.letterSpacing = trackPx(sz * maxW / w * 0.1); }
            if (ctx.textAlign === 'center') fillTextCentred(text, x, y); else ctx.fillText(text, x, y);
            ctx.letterSpacing = '0px';
        };
        const rule = yy => {
            ctx.strokeStyle = 'rgba(255,255,255,0.08)'; ctx.lineWidth = 1;
            ctx.beginPath(); ctx.moveTo(panX + padX, yy); ctx.lineTo(panX + panW - padX, yy); ctx.stroke();
        };

        ctx.save();
        ctx.textBaseline = 'middle';
        ctx.textAlign    = 'center';

        // Title, shrunk to fit the panel's inner width (Hindi ran edge to edge before).
        let titleFsz = titleH;
        ctx.font = `bold ${titleFsz}px ${FONT_UI}`;
        const titleW = ctx.measureText(T.howItWorks).width;
        if (titleW > panW - padX * 2) {
            titleFsz = Math.max(titleFsz * (panW - padX * 2) / titleW, FS * 0.02);
            ctx.font = `bold ${titleFsz}px ${FONT_UI}`;
        }
        ctx.fillStyle = 'rgba(255,225,110,0.95)';
        let y = panY + padTop + titleH * 0.5;
        fillTextCentred(T.howItWorks, W / 2, y);
        // The console's own legend (YOUR INSTRUMENTS, drawHudInfo) opens on top from a link
        // in the title row's right half, shrunk to the room the title leaves.
        {
            const usedHalf = Math.min(ctx.measureText(T.howItWorks).width, panW - padX * 2) / 2;
            const linkTxt = `${T.hudInfoTitle} ›`, right = panX + panW - padX;
            const room = panW / 2 - padX - usedHalf - fs;
            ctx.font = `bold ${fs}px ${FONT_UI}`;
            let lw = ctx.measureText(linkTxt).width;
            if (lw > room && room > 0) { ctx.font = `bold ${fs * room / lw}px ${FONT_UI}`; lw = room; }
            ctx.fillStyle = 'rgba(160,232,255,0.95)';
            ctx.textAlign = 'left';
            ctx.fillText(linkTxt, right - lw, y);
            ctx.textAlign = 'center';
            _hiwHudRect = { x: right - lw - fs, y: y - titleH * 0.6, w: lw + fs * 1.6, h: titleH * 1.2 };
        }
        y += titleH * 0.5 + gap;

        // Row 1: the coins.
        const x0 = panX + padX;
        ctx.fillStyle = 'rgba(224,233,255,0.50)';
        label(T.hiwCollect, x0 + colW * N_GOOD / 2, y + labFs * 0.5, labFs, colW * N_GOOD);
        ctx.fillStyle = 'rgba(255,120,140,0.75)';
        label(T.hiwAvoid, x0 + colW * (N_GOOD + 1) + sepW, y + labFs * 0.5, labFs, colW * 2);
        const iy = y + labFs * 1.9 + iconS * 1.2;
        COINS.forEach((type, i) => {
            const bad = i >= N_GOOD;
            const cx = x0 + colW * (i + 0.5) + (bad ? sepW : 0);
            coinIcon(type, cx, iy, iconS * (COIN_SIZE_MULT[type] > 1.2 ? 1.12 : 1));
            ctx.font = `${capFs}px ${FONT_UI}`;
            ctx.fillStyle = bad ? 'rgba(255,190,200,0.85)' : 'rgba(220,225,245,0.85)';
            caps[i].forEach((ln, j) => fillTextCentred(ln, cx, iy + iconS * 1.5 + capFs * 0.6 + j * capLh));
        });
        const sepX = x0 + colW * N_GOOD + sepW / 2;
        ctx.strokeStyle = 'rgba(255,255,255,0.10)'; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(sepX, y); ctx.lineTo(sepX, y + sec1); ctx.stroke();
        y += sec1 + gap;
        rule(y);
        y += gap;

        // Row 2: warp | repair | frenzy.
        ctx.textAlign = 'left';
        tiles.forEach((t, i) => {
            const tx = x0 + tileW * i, icx = tx + tIcon * 1.1, icy = y + sec2 * 0.45;
            if (i === 0) {
                const hoop = { r: tIcon * 1.05, y: icy, used: false, usedFade: 1 };
                _portalBand(hoop, icx, 1, false); _portalBand(hoop, icx, 1, true);
            } else {
                coinIcon(i === 1 ? 'repair' : 'frenzy', icx, icy, tIcon * (i === 1 ? 0.95 : 1.05));
            }
            ctx.textAlign = 'left';
            ctx.fillStyle = t.clr;
            label(t.head, tx + tTextOff, y + fs * 0.5, headFs, tTextW);
            ctx.font = `${fs}px ${FONT_UI}`;
            ctx.fillStyle = 'rgba(220,225,245,0.88)';
            tileLines[i].forEach((ln, j) => ctx.fillText(ln, tx + tTextOff, y + fs * 1.5 + lh * (j + 0.5)));
        });
        y += sec2 + gap;
        rule(y);
        y += gap;

        // Row 3: the wallets.
        wallets.forEach((wl, i) => {
            const bx = x0 + halfW * i, m = wLines[i];
            const rows = m.inline ? 1 : 1 + m.body.length;
            const y0 = y + (sec3 - rows * lh) / 2 + lh / 2;
            ctx.textAlign = 'left';
            ctx.font = `bold ${glyphFs}px ${FONT_NUM}`;
            ctx.fillStyle = wl.clr;
            ctx.fillText(wl.glyph, bx, y0);
            const tx = bx + m.gW;
            label(wl.head, tx, y0, headFs, halfW - m.gW);
            ctx.font = `${fs}px ${FONT_UI}`;
            ctx.fillStyle = 'rgba(220,225,245,0.80)';
            if (m.inline) ctx.fillText(m.body[0], tx + m.headW, y0);
            else m.body.forEach((ln, j) => ctx.fillText(ln, tx, y0 + lh * (j + 1)));
        });
        _hiwStardustRect = { x: x0 + halfW, y: y - gap, w: halfW, h: sec3 + gap * 1.6 };
        ctx.restore();
    }

    // ── Stardust path (2026-09-22) ───────────────────────────────────────
    // Opened by tapping the ✦ wallet on the ALL SHIPS sheet. The whole point of
    // stardust is a months-long schedule of days (constants.js Stardust block), and
    // until now the player only ever saw one number of it at a time. This draws the
    // schedule itself: every tier's gate day on one track, the earned paint's day on
    // it too, and where the player stands. No new numbers are invented here - every
    // mark reads its day straight off SKINS/PAINT_COLORS.
    _stardustPathPanelRect = null;
    if (showStardustPath) {
        drawMenuBackdrop();
        ctx.save();
        ctx.textAlign    = 'center';
        ctx.textBaseline = 'middle';

        const panW = Math.min(W * 0.80, 640), panH = Math.min(H * 0.82, 460);
        const panX = W / 2 - panW / 2, panY = H / 2 - panH / 2;
        drawMenuPanel(panX, panY, panW, panH, 14);
        _stardustPathPanelRect = { x: panX, y: panY, w: panW, h: panH };

        ctx.font        = `bold ${FS * 0.030}px ${FONT_UI}`;
        ctx.fillStyle   = 'rgba(120,225,255,0.95)';
        ctx.shadowColor = 'rgba(0,0,0,0.9)';
        ctx.shadowBlur  = 5;
        ctx.fillText(T.stardustPath, W / 2, panY + panH * 0.085);
        ctx.shadowBlur  = 0;

        // Where the player stands: the bank, then the streak under it.
        ctx.font      = `bold ${FS * 0.042}px ${FONT_NUM}`;
        ctx.fillStyle = 'rgba(160,232,255,0.98)';
        ctx.fillText(`${stardust} ✦`, W / 2, panY + panH * 0.185);
        ctx.font      = `bold ${FS * 0.016}px ${FONT_UI}`;
        ctx.fillStyle = 'rgba(224,233,255,0.72)';
        ctx.fillText(`${T.flightDays}   ·   ${T.streakDay.replace('{n}', streak)}`, W / 2, panY + panH * 0.255);

        // The track. Marks: every paid tier's gate, plus any paint part earned on days
        // (constants.js `earn: 'days'`), which is otherwise invisible until it lands.
        const marks = [];
        for (let i = 0; i < SKINS.length; i++) {
            if (SKINS[i].stardustGate) marks.push({ d: SKINS[i].stardustGate, name: SKINS[i].name, owned: !!(unlockedSkins & (1 << i)), ship: true });
        }
        for (const part of PAINT_COLORS.concat(PAINT_MATERIALS)) {
            if (part.earn === 'days') marks.push({ d: part.need, name: part.name, owned: stardust >= part.need, ship: false });
        }
        marks.sort((m1, m2) => m1.d - m2.d);
        const maxD  = Math.max(marks.length ? marks[marks.length - 1].d : 1, stardust, 1);
        const trX0  = panX + panW * 0.09, trX1 = panX + panW * 0.91;
        const trY   = panY + panH * 0.45;
        const xOf   = d => trX0 + (trX1 - trX0) * Math.min(1, d / maxD);

        ctx.strokeStyle = 'rgba(120,225,255,0.22)';
        ctx.lineWidth   = 2;
        ctx.beginPath(); ctx.moveTo(trX0, trY); ctx.lineTo(trX1, trY); ctx.stroke();
        ctx.strokeStyle = 'rgba(120,225,255,0.80)';
        ctx.beginPath(); ctx.moveTo(trX0, trY); ctx.lineTo(xOf(stardust), trY); ctx.stroke();

        // The track is linear in days on purpose - the point of the panel is how far
        // SOLARIS really is - which packs the first gates (day 1, 5, 15 of 180) into a
        // finger's width at the left end. Names alternate above and below, and a name
        // that would still touch the last one on its own side steps out one more row:
        // two rows per side, measured, so no locale can overprint itself.
        const rowStep = FS * 0.026;
        const lastRight = [[-Infinity, -Infinity], [-Infinity, -Infinity]];   // [side][row]
        marks.forEach((m, i) => {
            const mx = xOf(m.d);
            const side = i % 2;                       // 0 = above, 1 = below
            ctx.font = `bold ${FS * (m.ship ? 0.013 : 0.011)}px ${FONT_UI}`;
            const halfW = ctx.measureText(m.name).width / 2 + FS * 0.006;
            const row = mx - halfW > lastRight[side][0] ? 0 : 1;
            lastRight[side][row] = mx + halfW;
            const dir  = side === 0 ? -1 : 1;
            const nameY = trY + dir * (FS * 0.021 + row * rowStep);

            ctx.beginPath();
            ctx.arc(mx, trY, m.ship ? FS * 0.006 : FS * 0.004, 0, Math.PI * 2);
            ctx.fillStyle = m.owned ? 'rgba(120,225,255,0.95)'
                                    : m.ship ? 'rgba(224,233,255,0.55)' : 'rgba(224,233,255,0.35)';
            ctx.fill();
            // A stem to its own row, so a stepped-out name still reads as this mark's.
            if (row > 0) {
                ctx.strokeStyle = 'rgba(224,233,255,0.20)';
                ctx.lineWidth   = 1;
                ctx.beginPath();
                ctx.moveTo(mx, trY + dir * FS * 0.010);
                ctx.lineTo(mx, nameY - dir * FS * 0.008);
                ctx.stroke();
            }
            ctx.fillStyle = m.owned ? 'rgba(120,225,255,0.85)' : 'rgba(224,233,255,0.62)';
            ctx.fillText(m.name, mx, nameY);
            ctx.font      = `${FS * 0.011}px ${FONT_NUM}`;
            ctx.fillStyle = 'rgba(224,233,255,0.40)';
            ctx.fillText(m.d, mx, nameY + dir * FS * 0.014);
        });

        // "You are here": a day accent tick on the track, labelled underneath.
        const hx = xOf(stardust);
        ctx.strokeStyle = 'rgba(160,232,255,0.95)';
        ctx.lineWidth   = 2.5;
        ctx.beginPath(); ctx.moveTo(hx, trY - FS * 0.014); ctx.lineTo(hx, trY + FS * 0.014); ctx.stroke();
        ctx.font      = `bold ${FS * 0.012}px ${FONT_UI}`;
        ctx.fillStyle = 'rgba(160,232,255,0.90)';
        ctx.fillText(T.youAreHere, Math.min(Math.max(hx, trX0 + FS * 0.030), trX1 - FS * 0.030), trY + FS * 0.055);

        // The two rules of the system, in the place the question gets asked.
        const bodyFs = FS * 0.017, maxTextW = panW * 0.86;
        ctx.font = `${bodyFs}px ${FONT_UI}`;
        const para = _wrapLines(T.stardustInfo, maxTextW)
            .concat(_wrapLines(T.streakInfo.replace('{c}', STREAK_WEEK_SHARDS), maxTextW));
        let py2 = panY + panH * 0.70;
        ctx.fillStyle = 'rgba(220,225,245,0.88)';
        for (const ln of para) {
            if (py2 > panY + panH - bodyFs) break;   // a very long locale simply stops
            ctx.fillText(ln, W / 2, py2);
            py2 += bodyFs * 1.45;
        }
        ctx.restore();
    }

    // YOUR INSTRUMENTS, opened from HOW IT WORKS's title-row link (_hiwHudRect), on top of it.
    _hudInfoPanelRect = null;
    if (showCurrencyInfo && showHudInfo) drawHudInfo();

    // ── Arrival card: what this new day granted (2026-09-22) ─────────────
    // The stardust grant used to be a silent `stardust += 1` inside startPlay() with
    // nothing on screen: the one system built to make a player come back tomorrow never
    // said thank you when they did. This card is that moment -- the amount, the streak,
    // and what the next ship is waiting for, for DAY_GRANT_SEC. It never blocks input
    // (no backdrop, no rects): a tap through it starts the run as usual.
    if (dayGrantT > 0 && dayGrant && !showSettings && !showShop && !showMissions
        && !showShipPicker && !showCurrencyInfo && !showStardustPath && !showWebBoard) {
        ctx.save();
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        // Fade in fast, hold, fade out over the last half second.
        const ga = a * Math.min(1, (DAY_GRANT_SEC - dayGrantT) * 4, dayGrantT * 2);

        const lines = [];
        lines.push({ t: T.streakDay.replace('{n}', dayGrant.streak), fs: FS * 0.020, c: 'rgba(224,233,255,0.92)' });
        if (dayGrant.bonus) lines.push({ t: `${T.weekComplete}   +${dayGrant.crate} ⧫`, fs: FS * 0.020, c: 'rgba(255,225,110,0.95)' });
        if (dayGrant.grace) lines.push({ t: T.restDayUsed, fs: FS * 0.018, c: 'rgba(175,190,225,0.85)' });
        const goal = nextStardustGoal();
        if (goal) {
            const d = goal.gate - stardust;
            lines.push({ t: `${goal.name} ${d <= 1 ? T.tomorrow : T.inDays.replace('{n}', d)}`, fs: FS * 0.018, c: 'rgba(120,225,255,0.85)' });
        }

        const bigFs = FS * 0.044;
        const padV  = H * 0.030, padH = W * 0.030, gapL = H * 0.016;
        ctx.font = `bold ${bigFs}px ${FONT_NUM}`;
        const bigTxt = `+${dayGrant.dust} ✦`;
        let cardW = ctx.measureText(bigTxt).width;
        for (const ln of lines) {
            ctx.font = `bold ${ln.fs}px ${FONT_UI}`;
            cardW = Math.max(cardW, ctx.measureText(ln.t).width);
        }
        cardW = Math.min(cardW + padH * 2, W * 0.60);
        const cardH = padV * 2 + bigFs + lines.reduce((s, ln) => s + ln.fs + gapL, 0);
        const cardX = W / 2 - cardW / 2;
        const cardY = H * 0.045;

        ctx.globalAlpha = ga;
        drawMenuPanel(cardX, cardY, cardW, cardH, 12);
        ctx.strokeStyle = `rgba(120,225,255,0.45)`;
        ctx.lineWidth   = 1.5;
        ctx.beginPath(); ctx.roundRect(cardX, cardY, cardW, cardH, 12); ctx.stroke();

        let cy = cardY + padV + bigFs * 0.5;
        ctx.font        = `bold ${bigFs}px ${FONT_NUM}`;
        ctx.fillStyle   = 'rgba(160,232,255,0.98)';
        ctx.shadowColor = 'rgba(120,225,255,0.55)';
        ctx.shadowBlur  = 12;
        ctx.fillText(bigTxt, W / 2, cy);
        ctx.shadowBlur  = 0;
        cy += bigFs * 0.5;
        for (const ln of lines) {
            cy += gapL + ln.fs * 0.5;
            ctx.font      = `bold ${ln.fs}px ${FONT_UI}`;
            ctx.fillStyle = ln.c;
            fillTextCentred(ln.t, W / 2, cy);
            cy += ln.fs * 0.5;
        }
        ctx.restore();
    }

    // ── Challenge inbox card (web.js checkChallengeInbox, 2026-10-08) ────
    // Someone flew a challenge this player sent. Same slot and panel as the arrival card
    // above, after it has gone; one line, never blocks a tap.
    if (challengeInboxT > 0 && challengeInbox && dayGrantT <= 0 && !showSettings && !showShop
        && !showMissions && !showShipPicker && !showCurrencyInfo && !showStardustPath && !showWebBoard) {
        ctx.save();
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const ga  = a * Math.min(1, (CHALLENGE_INBOX_SEC - challengeInboxT) * 4, challengeInboxT * 2);
        const txt = T.challengeInbox.replace('{plays}', challengeInbox.plays).replace('{beats}', challengeInbox.beats);
        let fs = FS * 0.022;
        ctx.font = `bold ${fs}px ${FONT_UI}`;
        const padV = H * 0.026, padH = W * 0.030, maxW = W * 0.70;
        let tw = ctx.measureText(txt).width;
        if (tw > maxW - padH * 2) { fs *= (maxW - padH * 2) / tw; ctx.font = `bold ${fs}px ${FONT_UI}`; tw = ctx.measureText(txt).width; }
        const cardW = tw + padH * 2, cardH = fs + padV * 2;
        const cardX = W / 2 - cardW / 2, cardY = H * 0.045;
        const acc = lerpClr(getTheme().wallBase, [255, 255, 255], 0.35);
        ctx.globalAlpha = ga;
        drawMenuPanel(cardX, cardY, cardW, cardH, 12);
        ctx.strokeStyle = rgb(acc, 0.55);
        ctx.lineWidth   = 1.5;
        ctx.beginPath(); ctx.roundRect(cardX, cardY, cardW, cardH, 12); ctx.stroke();
        ctx.fillStyle = 'rgba(236,242,255,0.96)';
        fillTextCentred(txt, W / 2, cardY + cardH / 2);
        ctx.restore();
    }

    // ── Daily-reminder opt-in card (src/notify.js) ───────────────────────
    // One-time, shown on the first title screen of any day after the day the app
    // was first opened (state.js showNotifPrompt). Modal-style over the title, but
    // only when nothing else is open and the native bridge is actually there.
    _notifPromptYesRect = null; _notifPromptNoRect = null;
    // Waits out the arrival card above (dayGrantT): both land on the first title
    // screen of a new day, and two cards at once is one card too many.
    if (showNotifPrompt && dayGrantT <= 0 && !(challengeInboxT > 0)
        && window._tunlHasNotifBridge && window._tunlHasNotifBridge()
        && !showSettings && !showShop && !showMissions && !showShipPicker && !showCurrencyInfo
        && !showStardustPath) {

        ctx.save();
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';

        drawMenuBackdrop(a);

        const cpW = Math.min(W * 0.64, 360);
        const cpX = W / 2 - cpW / 2;

        // Wrap the body to the card width.
        const bodyFs = FS * 0.019;
        ctx.font = `${bodyFs}px ${FONT_UI}`;
        const maxLineW = cpW * 0.84;
        const lines = [];
        let cur = '';
        // Space-split for latin/cyrillic; falls back to a per-character break so
        // CJK bodies (no spaces) still wrap instead of overflowing the card.
        const tokens = T.notifPromptBody.includes(' ')
            ? T.notifPromptBody.split(' ')
            : T.notifPromptBody.split('');
        const joiner = T.notifPromptBody.includes(' ') ? ' ' : '';
        for (const w of tokens) {
            const test = cur ? cur + joiner + w : w;
            if (ctx.measureText(test).width > maxLineW && cur) { lines.push(cur); cur = w; }
            else cur = test;
        }
        if (cur) lines.push(cur);

        const titleFs = FS * 0.026;
        const lineH   = bodyFs * 1.5;
        const btnH    = H * 0.062;
        const padV    = H * 0.045;
        const gap     = H * 0.022;
        const cpH = padV + titleFs * 1.4 + gap + lines.length * lineH + gap * 1.4
                    + btnH + gap * 0.7 + btnH + padV;
        const cpY = Math.max(H * 0.06, H / 2 - cpH / 2);

        drawMenuPanel(cpX, cpY, cpW, cpH, 12);

        let cy = cpY + padV + titleFs * 0.7;
        let cardTitleFs = titleFs;
        ctx.font = `bold ${cardTitleFs}px ${FONT_UI}`;
        const ttlW = ctx.measureText(T.notifPromptTitle).width;
        if (ttlW > maxLineW) {
            cardTitleFs = Math.max(cardTitleFs * maxLineW / ttlW, FS * 0.017);
            ctx.font = `bold ${cardTitleFs}px ${FONT_UI}`;
        }
        ctx.fillStyle = 'rgba(165,190,255,0.96)';
        ctx.fillText(T.notifPromptTitle, W / 2, cy);
        cy += titleFs * 0.7 + gap;

        ctx.font = `${bodyFs}px ${FONT_UI}`;
        ctx.fillStyle = 'rgba(210,218,240,0.90)';
        for (const ln of lines) { cy += lineH * 0.5; ctx.fillText(ln, W / 2, cy); cy += lineH * 0.5; }
        cy += gap * 1.4;

        ctx.font = `${FS * 0.02}px ${FONT_UI}`;
        _notifPromptYesRect = drawBtn(W / 2, cy + btnH / 2, T.notifYes, true, false, cpW * 0.82, btnH);
        cy += btnH + gap * 0.7;
        ctx.font = `${FS * 0.02}px ${FONT_UI}`;
        _notifPromptNoRect = drawBtn(W / 2, cy + btnH / 2, T.notifNo, false, false, cpW * 0.82, btnH);

        ctx.restore();
    }

    if (showWebBoard) drawWebBoard();
    // Web only, on top of every title panel (it can open over the ALL SHIPS sheet).
    if (appOnlyKey) drawAppOnlySheet();
}

// ── Death screen ("Debriefing", 13.0) ─────────────────────────────────────────
// Rebuilt 2026-09-13 on the report that this screen had looked the same since
// version 1 and read as dated. It was not ugly, it was SYSTEMLESS: 491 lines
// setting 13 font sizes and 39 hand-mixed colours at 27 hardcoded H-fractions,
// with every line individually centred on its own column anchor (so both edges of
// both columns frayed as text lengths changed) and nine measureText shrink-to-fit
// escapes papering over the missing grid. Five rules replace that, and each one is
// load-bearing -- reintroducing any single one brings the old look back:
//
//  1. FIVE type steps (DS_HERO..DS_LBL), not thirteen. Hierarchy comes from size
//     AND role, never from size alone.
//  2. ONE accent, and it is the DAY'S OWN ROCK (getTheme().wallBase). The panel
//     used to be hardcoded blue (rgba(80,110,190)) on all seven days: the one
//     screen that closes out the daily run was the only surface in the game that
//     did not know which day it was, while the world, the title screen and the
//     share card all tint themselves from WEEKDAY_PALETTES. Gold stays reserved for
//     shards, green for a positive rank delta, and red is now used ONLY by the
//     death marker (the run band's death frame) -- the old red "TOT" headline was the
//     largest thing on screen while telling the player the one thing they had just
//     watched happen, and it competed with drawDeathFreeze()'s reticle, which is
//     what actually points at the cause. The headline is gone; the score is the
//     hero, which is what the player is here for.
//  3. Text is LEFT-aligned to two column rules (L for the run, RX for the world),
//     never centred per line. Numbers that share a column are RIGHT-aligned to R so
//     they form a real column instead of drifting with digit count.
//  4. The buttons live INSIDE the card. They used to float below it (card ended at
//     H*0.82, the row sat at H*0.905), which is the main reason the card read as
//     something pasted over the game rather than as the screen itself. The primary
//     action is filled in the day colour; MENU/SHARE are quiet ghosts.
//  5. The score gets a SCALE. A bare number never answered "was that good?" -- the
//     rail under it runs to the all-time best, or, for a run nowhere near it, to
//     the next milestone (milestoneStep(), the bar a weak run is actually playing
//     against). Median real run is ~22 points, so that second case is the common
//     one, not an edge case.
//
// Two shrink-to-fit checks survive on purpose (world rank, button labels): those
// two strings genuinely vary without bound (rank grows with the player base,
// translations run long). The other seven are gone because the grid now owns the
// widths.
//
// Deliberately NOT changed: every piece of data shown, the fade timing, the
// deadT > 0.95 button gate, _homeBtnRect/_shareBtnRect/_playBtnRect, and the i18n
// surface -- this redesign adds ZERO new strings, it only reuses keys this screen
// or the share card already had (T.level/T.planet/T.flown/T.pb from the card).
function drawDeathScreen() {
    // Offset by the freeze frame (constants.js DEATH_REPLAY_SEC). The button row
    // below (deadT > 0.95) and input.js's DEATH_INTERACTIVE_SEC gate are deliberately
    // NOT offset: 0.70 + the 0.15s fade still lands inside the 0.95s the death
    // screen was already unskippable for, so this beat costs the player no extra wait
    // and no extra tap, it just stops the panel painting over the fatal frame.
    const a = Math.min(1, Math.max(0, deadT - DEATH_REPLAY_SEC) * 6.5);
    if (a <= 0) return;

    // ── tokens ────────────────────────────────────────────────────────────────
    const DS_HERO = FS * 0.115;   // the score, and nothing else
    const DS_BIG  = FS * 0.046;   // world rank
    const DS_ROW  = FS * 0.036;   // list values
    const DS_TXT  = FS * 0.026;   // body, buttons
    const DS_LBL  = FS * 0.020;   // uppercase labels, letterspaced

    const day  = getTheme().wallBase;
    const DAY  = al => `rgba(${day[0]},${day[1]},${day[2]},${a * al})`;
    const INK  = al => `rgba(232,238,255,${a * (al === undefined ? 1    : al)})`;
    const DIM  = al => `rgba(168,180,212,${a * (al === undefined ? 0.82 : al)})`;
    const FNT  = al => `rgba(132,146,184,${a * (al === undefined ? 0.62 : al)})`;

    const sh   = (blur, col) => { ctx.shadowColor = col || 'rgba(0,0,0,0.90)'; ctx.shadowBlur = blur; };
    const font = (sz, w) => { ctx.font = `${w || 'bold'} ${sz}px ${FONT_UI}`; };
    // Numbers that line up or change get the tabular face (fonts.js FONT_NUM).
    const num  = (sz, w) => { ctx.font = `${w || 'bold'} ${sz}px ${FONT_NUM}`; };
    const lbl  = (s, x, y, col, align) => {
        font(DS_LBL);
        // Letterspacing is what makes an all-caps label read as a label rather than as
        // shouted body text. Guarded: ctx.letterSpacing is unsupported on older
        // WKWebView, where it degrades to normal tracking rather than throwing.
        try { ctx.letterSpacing = trackPx(Math.max(1, DS_LBL * 0.11)); } catch (e) {}
        ctx.textAlign = align || 'left';
        ctx.fillStyle = col || FNT();
        sh(0);
        ctx.fillText(s, x, y);
        try { ctx.letterSpacing = '0px'; } catch (e) {}
        ctx.textAlign = 'left';
    };
    const hair = (x, y, w, al) => {
        sh(0);
        ctx.fillStyle = `rgba(255,255,255,${a * (al === undefined ? 0.07 : al)})`;
        ctx.fillRect(x, y, w, 1);
    };

    // Every vertical step on this screen is max(H-fraction, type-derived). That is not
    // belt-and-braces: FS is keyed to UI_H, which has a FLOOR of 600 (constants.js), so
    // on a short landscape phone (H = 371 on a 12 mini) the type stays full size while
    // every H-fraction shrinks by 15%. Pure H-fractions put a 25px list row into a 17px
    // slot at that size -- measured, not hypothetical -- and that is the same collision
    // class that produced report after report on the old layout. The fraction sets the
    // rhythm on a tall screen, the type floor keeps it legible on a short one.
    const step = (frac, sz, mul) => Math.max(H * frac, sz * mul);

    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';

    // ── panel ─────────────────────────────────────────────────────────────────
    sh(0);
    ctx.fillStyle = `rgba(4,4,14,${a * 0.82})`;
    ctx.fillRect(0, 0, W, H);

    const PX0 = W * 0.030, PY0 = H * 0.048, PW = W * 0.940, PH = H * 0.904;
    const L   = PX0 + W * 0.028, R = PX0 + PW - W * 0.028;
    const RX  = PX0 + PW * 0.575;          // second column rule
    // The button row's top edge is the floor for BOTH columns, so it is computed before
    // either of them draws. Nothing above may cross it: the right column clamps its row
    // count against it and the flight band shrinks or disappears against it.
    const bhBtn  = Math.max(H * 0.120, DS_TXT * 2.2);
    const btnTop = PY0 + PH - H * 0.040 - bhBtn;
    const bandGap = step(0.026, DS_LBL, 0.9);

    ctx.fillStyle = `rgba(6,8,20,${a * 0.74})`;
    ctx.beginPath(); ctx.roundRect(PX0, PY0, PW, PH, 12); ctx.fill();
    // The glowing rim is a baked draw (_bakedDraw): its blur was the death screen's main
    // cost on a Mali and a PowerVR (native app, 2026-12-03).
    _bakedDraw(`dsRim|${PX0},${PY0},${PW},${PH},${DAY(0.40)},${DAY(0.26)}`, PX0, PY0, PX0 + PW, PY0 + PH, 12 * 2 + 4, (g) => {
        g.shadowColor = DAY(0.26); g.shadowBlur = 12;
        g.strokeStyle = DAY(0.40);
        g.lineWidth   = 1.5;
        g.beginPath(); g.roundRect(PX0, PY0, PW, PH, 12); g.stroke();
    });
    sh(0);

    // ── eyebrow: which cave this was ──────────────────────────────────────────
    const yEye = PY0 + step(0.060, DS_LBL, 1.9);
    lbl(`${T.level} ${LEVEL_NUM}  ·  ${WORLD_NAME.toUpperCase()}`, L, yEye, DAY(0.90));
    lbl(`${WEEKDAY_PALETTES[weekdayIndex(_tunlActiveDate())].planet.toUpperCase()}  ·  ${T.runs} ${dailyRuns}`,
        R, yEye, FNT(), 'right');
    const yHair = yEye + step(0.020, DS_LBL, 0.85);
    hair(L, yHair, R - L, 0.08);

    // ── hero: the score ───────────────────────────────────────────────────────
    // A record used to cycle through the whole hue wheel here (the same gtime formula
    // the title screen's LEVEL line uses). That treatment stays on the title screen,
    // but it cannot survive rule 2: a score running through every colour in the wheel
    // means the loudest element on the panel is a different colour every frame and
    // belongs to no palette at all. A record now pulses in the DAY's own accent, which
    // is the same colour the rail, the panel edge and PLAY AGAIN already carry, so the
    // record reads as this cave's record rather than as a rainbow.
    // A daily best on the day's first run (dailyRuns is 1 for the run that just ended) is
    // no record: there was nothing to beat, so neither the pulse nor the chip claims one
    // (12 mini screenshot, 2026-10-13: DAILY BEST! next to a TODAY TOP of one row).
    const isRecord = (newBest || (newDailyBest && dailyRuns > 1)) && score > 0;
    const yScore   = yHair + step(0.200, DS_HERO, 0.98);

    num(DS_HERO);
    if (isRecord) {
        sh(16 + 6 * Math.sin(deadT * 3.5), DAY(0.75));
        ctx.fillStyle = DAY(1);
    } else {
        sh(4);
        ctx.fillStyle = INK();
    }
    ctx.textAlign = 'left';
    ctx.fillText(score, L, yScore);
    const scoreW = ctx.measureText(String(score)).width;
    sh(0);

    // ── chips ─────────────────────────────────────────────────────────────────
    // Everything that used to be a stack of differently-coloured full-width lines --
    // and, worse, three `if` branches that suppressed each other so a run could earn a
    // ship, a mission and a shard payout and be shown exactly one of them -- is now one
    // wrapping row of chips. Ship unlock still outranks a mastery level-up (two
    // ship-coloured chips at once reads as a glitch), but mission and shards no longer
    // compete with either: they simply sit next to it.
    const chipH = Math.max(H * 0.056, DS_LBL * 2.2);
    const chipW = txt => { font(DS_LBL); return ctx.measureText(txt).width + chipH * 0.88; };
    // `tap`: the one chip that is a button (the shards video). A reward chip is a filled
    // tint with a quiet edge; the button gets a strong edge in its own colour that breathes
    // with deadT, so it reads as something to press, not as a greyed-out reward
    // (2026-10-01, a WebKit screenshot of the first, faint version).
    const chip  = (txt, x, y, clr, solid, tap) => {
        const w = chipW(txt);
        sh(0);
        ctx.fillStyle = solid ? `rgba(${clr[0]},${clr[1]},${clr[2]},${a * 0.15})`
                      : tap   ? `rgba(${clr[0]},${clr[1]},${clr[2]},${a * 0.10})`
                              : `rgba(255,255,255,${a * 0.05})`;
        ctx.beginPath(); ctx.roundRect(x, y, w, chipH, chipH / 2); ctx.fill();
        const edge = tap ? 0.70 + 0.25 * Math.sin(deadT * 4) : (solid ? 0.42 : 0.20);
        ctx.strokeStyle = `rgba(${clr[0]},${clr[1]},${clr[2]},${a * edge})`;
        ctx.lineWidth   = tap ? 2 : 1;
        ctx.beginPath(); ctx.roundRect(x, y, w, chipH, chipH / 2); ctx.stroke();
        ctx.fillStyle    = `rgba(${clr[0]},${clr[1]},${clr[2]},${a * 0.95})`;
        ctx.textBaseline = 'middle';
        ctx.textAlign    = 'left';
        ctx.fillText(txt, x + chipH * 0.44, y + chipH / 2);
        ctx.textBaseline = 'alphabetic';
        return w;
    };

    // The record chip sits on the score's own baseline, not on a line below it: score
    // and "what just happened" are one beat. It only stays there while it FITS there:
    // a six-digit score plus a long translation ("NUEVO RECORD DIARIO") runs straight
    // through the column rule and over the world rank, measured at 808x371. When it
    // does not fit it falls through to the reward row below instead, which is a row
    // that already knows how to wrap.
    let recordChip = null;
    if (isRecord) {
        const t  = upperT(newBest ? T.newBest : T.newDailyBest);
        const cw = chipW(t);
        const cxr = L + scoreW + W * 0.020;
        if (cxr + cw <= RX - W * 0.020) chip(t, cxr, yScore - chipH * 0.76, day, true);
        else recordChip = { t: t, c: day };
    }

    // ── the scale under the score ─────────────────────────────────────────────
    const railW = Math.max(W * 0.20, Math.min(RX - L - W * 0.055, W * 0.33));
    const railY = yScore + step(0.050, DS_HERO, 0.22);
    const railH = Math.max(3, H * 0.011);
    let target = best, targetTxt = `${T.best} ${best}`;
    if (best <= 0 || score < best * 0.55) {
        // Nowhere near the record: show the next milestone instead, which is the bar a
        // short run is actually playing against. Bare number, no label -- a tick at the
        // end of a filling bar reads as "the goal" without a new string.
        const step = milestoneStep(score);
        target    = Math.max(step, (Math.floor(score / step) + 1) * step);
        targetTxt = String(target);
    }
    const frac = target > 0 ? Math.max(0.012, Math.min(1, score / target)) : 0;
    sh(0);
    ctx.fillStyle = `rgba(255,255,255,${a * 0.10})`;
    ctx.beginPath(); ctx.roundRect(L, railY, railW, railH, railH / 2); ctx.fill();
    ctx.fillStyle = DAY(0.95);
    ctx.beginPath(); ctx.roundRect(L, railY, railW * frac, railH, railH / 2); ctx.fill();
    ctx.fillStyle = `rgba(255,255,255,${a * 0.45})`;
    ctx.fillRect(L + railW, railY - railH * 0.9, 1.5, railH * 2.8);
    const yRailLbl = railY + railH + step(0.042, DS_LBL, 1.45);
    lbl(targetTxt, L + railW, yRailLbl, FNT(0.75), 'right');

    // Width the left column's own content (rivals line, reward chips) has to live in.
    const chipMaxW = RX - L - W * 0.030;

    // ── rivals, as marks ON the scale ─────────────────────────────────────────
    // Other players' runs on today's board (state.js rivalDeaths doc). The rail is
    // already a score axis, so a rival belongs on it as a position, not in a list of
    // its own: "someone is a hair ahead of me" then reads as a tick just past the fill,
    // the way the old in-tunnel PB ring read, instead of as two numbers to subtract.
    // An earlier pass put these in the right column as named rows under TODAY TOP and
    // it was the wrong home twice over -- two near-identical numeric lists stacked, and
    // the one genuinely spatial idea in the feature rendered as text.
    //
    // Ticks cost NO vertical space (the rail is drawn either way), so they survive the
    // short-screen case (H 371 and below) where every optional block on this screen is
    // dropped; only the names line below yields. A rival past `target` has no tick:
    // it is off this scale by definition, and someone beyond the record or the next
    // milestone is not who the player is chasing on this run.
    const RIVAL_TICK_MAX = 5;
    const rivalsNear = rivalDeaths
        .filter(r => r.score > 0 && r.score <= target)
        .sort((p, q) => Math.abs(p.score - score) - Math.abs(q.score - score))
        .slice(0, RIVAL_TICK_MAX);
    sh(0);
    // Reverse so the nearest is drawn last and sits on top of any it overlaps. It also
    // stays quieter than the target tick above (0.45 white, 2.8 railH): the goal marker
    // must not be out-shouted by a rival.
    for (let i = rivalsNear.length - 1; i >= 0; i--) {
        const lead = i === 0;
        const rx   = L + railW * (rivalsNear[i].score / target);
        // A tick sitting on the filled (day-accent) stretch is drawn as a dark notch, not
        // a light mark: a white tick on the bright fill is what the light ones read as on
        // the empty rail, and it disappears. That matters most for exactly the rival the
        // player cares about -- the one a few points BEHIND them sits right under the
        // fill's own end cap, which is where a light tick was invisible.
        const onFill = rx < L + railW * frac;
        ctx.fillStyle = onFill
            ? `rgba(4,4,14,${a * (lead ? 0.75 : 0.42)})`
            : `rgba(232,238,255,${a * (lead ? 0.70 : 0.30)})`;
        ctx.fillRect(rx, railY - railH * (lead ? 0.42 : 0.22), 1.5, railH * (lead ? 2.0 : 1.5));
    }

    // The nearest rival by name, written as a GAP rather than an absolute score: "+6" is
    // the number that decides whether the player taps PLAY AGAIN, and an absolute score
    // makes them work it out.
    //
    // It shares the rail's own label line instead of taking one of its own, so like the
    // ticks it costs ZERO vertical height. That is not tidiness: a line of its own was
    // measured eating the flight band on a run that earned a mission reward and a shard
    // payout -- the band yields before the chips do, so an extra line above it came
    // straight out of the run's own pictures. Nothing here should cost the run's own
    // pictures space to say something about other people.
    //
    // DELIBERATELY UNLABELLED. A "RIVALS" label in front measured wider than the name it
    // introduced, and this slot is small enough that the label was the difference between
    // a recognisable name and six characters of one ("Marc_F..."). A display name people
    // chose themselves is the thing worth the pixels; what it is reads from the gap beside
    // it and from the ticks directly above. Do not reintroduce a label here without
    // re-measuring what it costs the name -- and note the i18n key it used (T.rivals) was
    // deleted from all 15 locales with it, per the standing "no strings for UI that does
    // not exist" rule.
    //
    // Only ONE name fits beside the target label; the rest of the field stays as ticks.
    // Names exist only on iOS/Android (Game Center / Play Games hand one back with the
    // score); web players are anonymous, so on web this is absent and the ticks carry the
    // feature alone.
    //
    // Picked from the WHOLE field, not from the ticks: the ticks are bounded by the rail's
    // scale, and on a record run the scale ends at the player's own score, so everyone
    // ahead of them falls off it. Naming only an on-scale rival meant that exactly on the
    // run worth beating -- a new record -- the screen showed whoever was behind instead of
    // the person four points ahead, which is the reason to go again. The named rival can
    // therefore be one without a tick; the gap is the point, and the ticks keep their own
    // (honest) rule.
    const rivalNamed = rivalDeaths
        .filter(r => r.name && r.score > 0)
        .sort((p, q) => Math.abs(p.score - score) - Math.abs(q.score - score))[0];
    if (rivalNamed) {
        const gapTxt = `${rivalNamed.score >= score ? '+' : '-'}${Math.abs(rivalNamed.score - score)}`;
        // What is left of the label line once the target label (right-aligned at the rail's
        // end) has taken its half. lbl() letterspaces what it draws (DS_LBL * 0.11 per
        // glyph) and measureText does not, so that has to be added back or the name is set
        // straight into the target label.
        font(DS_LBL);
        const targetW = ctx.measureText(targetTxt).width
                      + Math.max(1, DS_LBL * 0.11) * targetTxt.length;
        num(DS_TXT);
        const gapW   = ctx.measureText(gapTxt).width + W * 0.006;
        const availW = railW - targetW - W * 0.016 - gapW;
        font(DS_TXT, 'normal');
        let nm = rivalNamed.name;
        if (ctx.measureText(nm).width > availW) {
            while (nm.length > 1 && ctx.measureText(nm + '\u2026').width > availW) nm = nm.slice(0, -1);
            nm += '\u2026';
        }
        // Even an abbreviated name plus its gap can overrun a narrow column; then there is
        // genuinely no room for a name and the ticks stand alone.
        if (ctx.measureText(nm).width <= availW) {
            sh(0);
            let sx = L;
            ctx.fillStyle = DIM(0.92);
            ctx.textAlign = 'left';
            ctx.fillText(nm, sx, yRailLbl);
            sx += ctx.measureText(nm).width + W * 0.006;
            num(DS_TXT);
            ctx.fillStyle = INK(0.80);
            ctx.fillText(gapTxt, sx, yRailLbl);
        }
    }

    // Reward chips, wrapping inside the left column.
    const rewards = [];
    if (recordChip) rewards.push(recordChip);
    // The answer to a friend's challenge (web.js challengeRunDone): BEATEN +n in the
    // positive green, n SHORT in a cool neutral, and once the worker has counted at
    // least two answers, how the field did.
    if (challengeResult && challengeActive()) {
        const cr = challengeResult;
        let t = (cr.beat ? T.challengeBeat : T.challengeShort).replace('{n}', cr.delta.toLocaleString());
        if (cr.plays >= 2) t += '  ·  ' + T.challengeTally.replace('{beats}', cr.beats).replace('{plays}', cr.plays);
        rewards.push({ t: t, c: cr.beat ? [120, 255, 150] : [175, 190, 225] });
    }
    if (skinUnlockIdx >= 0) {
        rewards.push({ t: `${SKINS[skinUnlockIdx].name} ${T.unlocked}`, c: SKINS[skinUnlockIdx].shadow });
    } else if (skinMasteryUpIdx >= 0) {
        rewards.push({ t: `${SKINS[skinMasteryUpIdx].name} ${T.masteryUp} ${masteryLevel(skinMasteryUpIdx)}`,
                       c: SKINS[skinMasteryUpIdx].shadow });
    }
    if (missionRewardWon > 0) rewards.push({ t: `${T.missionDone} +${missionRewardWon}`, c: [120, 255, 150] });
    // The stars this run earned (constants.js FRENZY_* doc), in the ship's own light.
    if (runFrenzies > 0) {
        rewards.push({ t: `★ ${T.frenzy}${runFrenzies > 1 ? ' ×' + runFrenzies : ''}`, c: (SKINS[activeSkin] || SKINS[0]).shadow });
    }
    // A star that was close (HUD legibility concept D, 2026-10-11): the meter read back in
    // words where there is time to read, and a reason for the next run. Only when true and
    // near - at least half of the cost - and nothing is attached to it.
    if (frenzyTime <= 0 && frenzyCost > 0 && frenzyMeter >= frenzyCost * 0.5 && frenzyMeter < frenzyCost) {
        // `drop` 2: a hint, the first chip to go when the screen runs out of room.
        rewards.push({ t: `★ ${T.starShort.replace('{n}', Math.ceil(frenzyCost - frenzyMeter))}`, c: (SKINS[activeSkin] || SKINS[0]).shadow, drop: 2 });
    }
    // The day's stardust, on the first run of that day (dailyRuns is 1 for the run that
    // just ended). `dayGrant` is session-only, so a player who already flew earlier
    // today and relaunches sees nothing - nothing happened this launch.
    if (dayGrant && dailyRuns === 1) {
        const t = dayGrant.bonus ? `+${dayGrant.dust} ✦  ${T.weekComplete}`
                                 : `+${dayGrant.dust} ✦  ${T.streakDay.replace('{n}', dayGrant.streak)}`;
        rewards.push({ t: t, c: [120, 225, 255] });
    }
    if (runCoins > 0) {
        // The banked total has no upper bound, so past 10000 it is rounded to "13k".
        const disp = shards >= 10000 ? Math.round(shards / 1000) + 'k' : shards;
        let s = `+${runShardsBanked} ⧫  ·  ${disp} ⧫`;
        if (runShardsBanked < runCoins) s += `  (${T.dailyCap})`;
        rewards.push({ t: s, c: [255, 200, 97] });
        // No shards-video offer here (removed 2026-10-14, user: "fühlt sich falsch platziert
        // an"): the day's video lives in the Missions drawer only.
    }
    // YOUR INSTRUMENTS (drawHudInfo) while the player is still a beginner - the tap
    // tutor's band - opened here, where there is time to read (HUD legibility concept E).
    if (best < TUTOR_BEST_MAX) rewards.push({ t: `? ${T.hudInfoTitle}`, c: [190, 205, 240], tap: 'hud', drop: 2 });
    // Placed, not drawn, here: chips that would cross the button row continue in the right
    // column under the run stats, so they are drawn once that column is done.

    // ── right column: the world ───────────────────────────────────────────────
    let ry = PY0 + step(0.125, DS_LBL, 3.6);
    const hasRank = worldRankWorthShowing();
    // With no rank to show (offline, no Game Center / Play Games session, first submit
    // still in flight, or a field too small for a standing to mean anything --
    // WORLD_RANK_MIN_FIELD) this slot takes the all-time best instead of collapsing.
    // That also covers the case the rail introduced: when the rail is pointing at the
    // next milestone rather than at the record, the record is not on screen anywhere
    // else, and it used to be.
    if (!hasRank && best > 0) {
        lbl(T.best, RX, ry, FNT());
        ry += step(0.075, DS_BIG, 1.02);
        num(DS_BIG);
        ctx.textAlign = 'left';
        ctx.fillStyle = DIM(0.92);
        sh(0);
        ctx.fillText(best, RX, ry);
        ry += step(0.062, DS_BIG, 0.90);
    }
    if (hasRank) {
        lbl(T.worldRank, RX, ry, FNT());
        ry += step(0.075, DS_BIG, 1.02);
        // Shrink to fit kept here on purpose: "#128,455" is a lot wider than "#42" and
        // the column is bounded on both sides.
        const rankStr = `#${worldRank.toLocaleString()}`;
        let rf = DS_BIG;
        num(rf);
        const availW = (R - RX) * 0.62;
        const rankW0 = ctx.measureText(rankStr).width;
        if (rankW0 > availW) { rf = Math.max(rf * availW / rankW0, FS * 0.024); num(rf); }
        sh(5, DAY(0.30));
        ctx.fillStyle = INK();
        ctx.textAlign = 'left';
        ctx.fillText(rankStr, RX, ry);
        const rankW = ctx.measureText(rankStr).width;
        sh(0);
        if (worldRankTotal > 0) {
            font(DS_LBL);
            ctx.fillStyle = FNT(0.70);
            ctx.fillText(`/ ${worldRankTotal.toLocaleString()}`, RX + rankW + W * 0.012, ry);
        }
        // Movement since the previous submit -- what turns a standing into a loop.
        if (worldRankDelta !== 0) {
            font(DS_LBL);
            ctx.fillStyle = worldRankDelta > 0 ? `rgba(127,230,161,${a})` : `rgba(224,142,142,${a})`;
            ctx.fillText(`${worldRankDelta > 0 ? '▲' : '▼'} ${Math.abs(worldRankDelta).toLocaleString()}`,
                         RX + rankW + W * 0.012, ry - DS_BIG * 0.52);
        }
        ry += step(0.062, DS_BIG, 0.90);
    }

    // Today's local list. T.todayTop, not "TOP 5": it is wiped at the UTC day boundary
    // (lifecycle.js), so the old label made it look like lost data every morning.
    // Only rows that EXIST are drawn now. The old layout always drew five, so the
    // common case (median real run ~22, first run of the day) rendered as four
    // placeholder dashes under one number -- an emptied-out full state instead of a
    // designed empty one.
    const myRank = top5.findIndex(s => s === score);
    // Three rows, with or without a world rank. It used to be five whenever no rank was
    // available, and that is the variant that overlapped the button row on a real
    // 17 Pro Max (reported 2026-09-13): five rows plus the BEST block above them is the
    // tallest this column can get, and nothing was stopping it. Three is also simply
    // enough - this is today's local list, not a leaderboard, and the space buys the
    // left column's flight band room to exist.
    const lbStep = step(0.070, DS_ROW, 1.34);
    lbl(T.todayTop, RX, ry, FNT());
    ry += step(0.046, DS_ROW, 1.00);
    // Hard clamp against the button row. Same principle as the band: a column that can
    // grow is measured against the floor it must not cross, never trusted to fit. On a
    // short screen (12 mini, H = 371) the type does not shrink with H, so this is the
    // difference between three rows and two, not a theoretical guard.
    const statsGap  = step(0.008, DS_TXT, 0.30) + DS_TXT * 0.9;
    const rowsRoom  = Math.floor((btnTop - bandGap - statsGap - ry) / lbStep);
    const rowsAvail = Math.max(1, Math.min(3, top5.length, rowsRoom));
    // Which ranks to show. Normally the first `rowsAvail`, but if THIS run landed
    // outside them the last visible row is given to it instead, keeping its real rank
    // number. Cutting the list from five rows to three is what made this necessary: a
    // run that places #4 is exactly the case in the report that prompted the cut, and
    // "where did I land" is the one question this column exists to answer.
    const shownRanks = [];
    for (let i = 0; i < rowsAvail; i++) shownRanks.push(i);
    if (myRank >= rowsAvail) shownRanks[rowsAvail - 1] = myRank;

    for (const idx of shownRanks) {
        const entry = top5[idx];
        hair(RX, ry + H * 0.020, R - RX, 0.05);
        num(DS_TXT, 'normal');
        ctx.textAlign = 'left';
        ctx.fillStyle = FNT(0.75);
        ctx.fillText(`#${idx + 1}`, RX, ry);
        if (entry !== undefined) {
            const isMe = idx === myRank;
            num(DS_ROW);
            ctx.textAlign = 'right';
            sh(isMe ? 6 : 0, DAY(0.45));
            ctx.fillStyle = isMe ? DAY(1) : DIM();
            ctx.fillText(entry, R, ry);
            sh(0);
            if (isMe) { ctx.fillStyle = DAY(0.85); ctx.fillRect(RX - W * 0.013, ry - DS_ROW * 0.70, 2, DS_ROW * 0.92); }
        }
        ry += lbStep;
    }
    ctx.textAlign = 'left';

    // Run stats. These used to carry three separate accent colours (blue powerups,
    // cyan near-misses, orange combo) competing with the score and the rank above
    // them; they are the quietest thing on the screen, so they are now drawn as
    // value + label pairs with no hue of their own.
    {
        const parts = [{ v: String(runCoins), k: runCoins !== 1 ? T.powerups : T.powerup }];
        if (runNearMisses > 0) parts.push({ v: String(runNearMisses), k: T.close });
        if (runMaxCombo  > 1)  parts.push({ v: `x${runMaxCombo}`,     k: T.combo });
        // Same reasoning as the block at the top of this column: if neither the rail
        // nor that block is currently naming the all-time best, it still belongs on
        // the screen, just quietly.
        if (hasRank && best > 0 && target !== best) parts.push({ v: String(best), k: T.best });
        // Drop trailing parts rather than run past the panel edge: this line is
        // left-aligned from RX and grows with every optional stat, and at 808x371 with
        // all of them present it overflowed R by the width of the combo. Powerups is
        // first because it is the one stat every run has.
        const sepW0 = (font(DS_LBL), ctx.measureText('  \u00b7  ').width);
        const widthOf = ps => ps.reduce((t, p, i) => {
            font(DS_TXT); let w = ctx.measureText(p.v).width + W * 0.006;
            font(DS_LBL); w += ctx.measureText(p.k).width;
            return t + w + (i ? sepW0 : 0);
        }, 0);
        while (parts.length > 1 && widthOf(parts) > R - RX) parts.pop();

        let sx = RX;
        ry += step(0.008, DS_TXT, 0.30);
        // Last line of defence: with one row left and a tall button, even the clamp
        // above can leave no room for this line. Dropping it beats drawing it under
        // HOME/SHARE, which is exactly what the 17 Pro Max report showed.
        if (ry + DS_TXT * 0.3 > btnTop - bandGap) parts.length = 0;
        for (let i = 0; i < parts.length; i++) {
            font(DS_TXT);
            ctx.fillStyle = DIM(0.95);
            ctx.fillText(parts[i].v, sx, ry);
            sx += ctx.measureText(parts[i].v).width + W * 0.006;
            font(DS_LBL);
            ctx.fillStyle = FNT();
            ctx.fillText(parts[i].k, sx, ry);
            sx += ctx.measureText(parts[i].k).width;
            if (i < parts.length - 1) {
                const sep = '  ·  ';
                ctx.fillStyle = FNT(0.45);
                ctx.fillText(sep, sx, ry);
                sx += ctx.measureText(sep).width;
            }
        }
    }

    // ── reward chips, placed ─────────────────────────────────────────────────
    // They wrap inside the left column under the rail. The button row is their floor like
    // everyone else's: a 12 mini run that earned nearly everything (2026-10-13 screenshot)
    // wrapped a fifth row straight over MENU, because this loop alone never measured it.
    // What does not fit on the left continues in the right column under the run stats,
    // the card's emptiest corner. If even that runs out, hints go first (`drop` 2), and only
    // then the last reward - never an overlap.
    const chipFloor = btnTop - bandGap;
    const chipGap   = step(0.016, DS_LBL, 0.45);
    const placeChips = list => {
        const out = [];
        let col = 0, x0 = L, maxW = chipMaxW, cx = L, cy = yRailLbl + step(0.020, DS_LBL, 0.75);
        for (const rw of list) {
            const w = chipW(rw.t);
            for (;;) {
                if (cx > x0 && cx + w > x0 + maxW) { cx = x0; cy += chipH + chipGap; }
                // Left, a chip wider than the column keeps its own row as it always did;
                // right, it would run off the card.
                if (cy + chipH <= chipFloor && (col === 0 || w <= maxW)) break;
                if (col === 1) return null;
                col = 1; x0 = RX; maxW = R - RX; cx = RX; cy = ry + step(0.020, DS_LBL, 0.75);
            }
            out.push({ rw: rw, x: cx, y: cy, w: w, col: col });
            cx += w + W * 0.010;
        }
        return out;
    };
    let shown = rewards.slice(), placed = placeChips(shown);
    while (!placed && shown.length) {
        let k = -1;
        for (let i = shown.length - 1; i >= 0; i--) if ((shown[i].drop || 0) > (k < 0 ? 0 : shown[k].drop)) k = i;
        shown.splice(k < 0 ? shown.length - 1 : k, 1);
        placed = placeChips(shown);
    }
    _hudInfoChipRect = null; _deadChipRects = [];
    let leftBottom = yRailLbl;
    for (const p of placed || []) {
        chip(p.rw.t, p.x, p.y, p.rw.c, !p.rw.tap, !!p.rw.tap);
        _deadChipRects.push({ t: p.rw.t, x: p.x, y: p.y, w: p.w, h: chipH });
        if (p.rw.tap === 'hud') _hudInfoChipRect = { x: p.x, y: p.y, w: p.w, h: chipH };
        if (p.col === 0) leftBottom = Math.max(leftBottom, p.y + chipH);
    }

    // ── the run itself ───────────────────────────────────────────────────────
    // A band that belongs to this run alone. It sits in the LEFT column, under the
    // chips, not across the full width. Two reasons, one editorial and one measured.
    // Editorial: this column is the run, while the right column is the world. Measured:
    // a full-width band has to start below BOTH columns, and the right one (rank block +
    // three list rows + stats) reaches H*0.67 at 952x436, which leaves the band 0px.
    // Under the chips it has the whole empty half of the card to itself.
    //
    // The band is placed from the content above it and is the element that YIELDS when
    // space runs out. That is not defensive padding, it is the one structural hazard
    // of this screen: FS is keyed to UI_H, which has a floor of 600 (constants.js), so
    // on a short landscape phone (H = 371 on a 12 mini) every font here stays full size
    // while every H-fraction shrinks by 15%. Three steps: full band, band without its
    // label, no band at all.
    const yBandLbl = leftBottom + step(0.030, DS_LBL, 1.1);
    const bandTop  = yBandLbl + step(0.012, DS_LBL, 0.45);
    const bandW    = RX - W * 0.020 - L;
    const bandH    = Math.min(Math.max(H * 0.145, 30), btnTop - bandGap - bandTop);
    const bandOk   = bandH >= Math.max(H * 0.080, 22);
    if (bandOk && runDeathScene) {
        // Run scenes (constants.js SCENE_* doc): one real frame per sector reached, the
        // frozen death frame last, then a dashed slot naming the next sector. With the
        // depth light the strip goes from the lit mouth into the dark, which says "how
        // deep did I get" faster than any number, and the empty slot is the next goal.
        // Replaced drawRunProfile here (it stays on the share card): the corridor
        // profile answered the same question in a form that needed reading.
        const dk   = runDeathScene.k;
        const fw   = bandH * runDeathScene.cv.width / runDeathScene.cv.height;
        const fgap = W * 0.008;
        const fits = Math.max(1, Math.floor((bandW + fgap) / (fw + fgap)));
        // Short of room, frames go in this order of importance: the death frame, the next
        // sector's slot, the lit mouth (S0), then the deepest sectors reached. Drawn in
        // sector order either way.
        const entries = runScenes.filter(s => s.k < dk);
        const pick = [{ k: dk, cv: runDeathScene.cv, death: true }];
        if (pick.length < fits) pick.push({ k: dk + 1, next: true });
        if (pick.length < fits && entries.length && entries[0].k === 0) pick.push(entries.shift());
        while (pick.length < fits && entries.length) pick.push(entries.pop());
        pick.sort((p, q) => p.k - q.k);

        if (yBandLbl - DS_LBL * 0.8 >= leftBottom) lbl(`${T.flown}  ·  ${T.sector} ${dk}`, L, yBandLbl, FNT());
        const rr = Math.min(5, bandH * 0.08);
        let fx = L;
        for (const s of pick) {
            sh(0);
            if (s.next) {
                ctx.save();
                ctx.setLineDash([4, 4]);
                ctx.strokeStyle = `rgba(255,255,255,${a * 0.18})`;
                ctx.lineWidth   = 1;
                ctx.beginPath(); ctx.roundRect(fx + 0.5, bandTop + 0.5, fw - 1, bandH - 1, rr); ctx.stroke();
                ctx.restore();
                font(DS_TXT);
                ctx.textAlign    = 'center';
                ctx.textBaseline = 'middle';
                ctx.fillStyle    = DAY(0.60);
                ctx.fillText(`S${s.k}`, fx + fw / 2, bandTop + bandH / 2);
                ctx.textAlign    = 'left';
                ctx.textBaseline = 'alphabetic';
            } else {
                ctx.save();
                ctx.beginPath(); ctx.roundRect(fx, bandTop, fw, bandH, rr); ctx.clip();
                ctx.globalAlpha = a;
                ctx.drawImage(s.cv, fx, bandTop, fw, bandH);
                // A scrim under the label only, so the frame itself stays true to the run.
                const sg = ctx.createLinearGradient(0, bandTop + bandH * 0.55, 0, bandTop + bandH);
                sg.addColorStop(0, 'rgba(4,4,14,0)');
                sg.addColorStop(1, 'rgba(4,4,14,0.78)');
                ctx.fillStyle = sg;
                ctx.fillRect(fx, bandTop, fw, bandH);
                ctx.restore();
                lbl(`S${s.k}`, fx + Math.max(4, fw * 0.09), bandTop + bandH - Math.max(4, bandH * 0.11), INK(0.88));
                // Red stays the death marker (rule 2 above): only the frame the run ended in.
                ctx.strokeStyle = s.death ? `rgba(255,86,86,${a * 0.85})` : `rgba(255,255,255,${a * 0.10})`;
                ctx.lineWidth   = s.death ? 1.5 : 1;
                ctx.beginPath(); ctx.roundRect(fx, bandTop, fw, bandH, rr); ctx.stroke();
            }
            fx += fw + fgap;
        }
    } else if (bandOk && lastRunWx > 0 && typeof drawRunProfile === 'function') {
        // Fallback when no death frame was captured: the corridor profile the band held
        // before the scenes.
        // The label is the first thing to go: it is a nicety, the band is the content.
        if (yBandLbl - DS_LBL * 0.8 >= leftBottom) lbl(T.flown, L, yBandLbl, FNT());
        ctx.save();
        ctx.beginPath(); ctx.roundRect(L, bandTop, bandW, bandH, 5); ctx.clip();
        // Inset by a few px: when bestSX is what sets drawRunProfile's own wxMax (a run
        // that died short of the all-time best), the gold PB tick lands exactly on the
        // right edge and the clip above would eat it.
        drawRunProfile(ctx, L + 3, bandTop, bandW - 6, bandH, {
            scale:     Math.max(0.30, bandH / 150),
            alpha:     a * 0.80,
            accent:    day,
            pbLabel:   false,   // no room under the band
            smoothMul: 1.15     // slightly wider window than the card's, not more
        });
        ctx.restore();
        sh(0);
        ctx.strokeStyle = `rgba(255,255,255,${a * 0.09})`;
        ctx.lineWidth   = 1;
        ctx.beginPath(); ctx.roundRect(L, bandTop, bandW, bandH, 5); ctx.stroke();
    }

    // ── buttons, inside the card ──────────────────────────────────────────────
    // Same deadT > 0.95 gate and the same three rects input.js hit-tests; what changed
    // is that the row sits inside the panel and that PLAY AGAIN is filled rather than
    // being a third equally-weighted outline. SHARE only appears on a run worth showing
    // someone (share.js shareWorthy) and only where there is somewhere to send it.
    _shareBtnRect = null; _cardBtnRect = null;
    if (deadT > 0.95) {
        const b    = Math.min(1, (deadT - 0.95) * 6);
        const bh   = bhBtn;
        const byT  = btnTop;
        const gap  = W * 0.016;
        const pw   = Math.max(W * 0.175, DS_TXT * 6.2);
        const gw   = Math.max(W * 0.130, DS_TXT * 4.6);

        const btnLabel = (txt, cxp, cyp, maxW, col, size) => {
            let f = size;
            font(f);
            const tw = ctx.measureText(txt).width;
            // Kept: translations run long (JOGAR DE NOVO, ПОДЕЛИТЬСЯ) and the row is fixed.
            if (tw > maxW) { f = Math.max(f * maxW / tw, FS * 0.015); font(f); }
            ctx.textAlign    = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillStyle    = col;
            ctx.fillText(txt, cxp, cyp);
            ctx.textAlign    = 'left';
            ctx.textBaseline = 'alphabetic';
        };

        // PLAY AGAIN -- primary, filled in the day colour.
        let bx = R - pw;
        _playBtnRect = { x: bx, y: byT, w: pw, h: bh };
        _bakedDraw(`dsPlay|${bx},${byT},${pw},${bh},${DAY(b * 0.45)},${day},${b}`, bx, byT, bx + pw, byT + bh, 14 * 2 + 4, (g) => {
            g.shadowColor = DAY(b * 0.45); g.shadowBlur = 14;
            g.fillStyle = `rgba(${day[0]},${day[1]},${day[2]},${b * 0.92})`;
            g.beginPath(); g.roundRect(bx, byT, pw, bh, 8); g.fill();
        });
        sh(0);
        btnLabel(T.playAgain, bx + pw / 2, byT + bh / 2, pw * 0.84, `rgba(8,10,20,${b * 0.95})`, DS_TXT);

        // SHARE -- gold ghost, the game's reward language. It sends the text with the
        // challenge link (share.js shareRun, "link first"); CARD beside it sends the
        // picture, as quiet as HOME. A recipient answering a challenge sees REMATCH here.
        if (shareWorthy() && shareAvailable()) {
            const copied = k => _shareCopiedT > 0 && _shareCopiedKind === k;
            const reply  = typeof challengeActive === 'function' && challengeActive();
            bx -= gw + gap;
            _shareBtnRect = { x: bx, y: byT, w: gw, h: bh };
            sh(0);
            ctx.strokeStyle = `rgba(255,205,80,${b * 0.55})`;
            ctx.lineWidth   = 1.5;
            ctx.beginPath(); ctx.roundRect(bx, byT, gw, bh, 8); ctx.stroke();
            btnLabel(copied('link') ? T.linkCopied : (reply ? T.challengeReply : T.share), bx + gw / 2, byT + bh / 2,
                     gw * 0.84, `rgba(255,222,130,${b * 0.95})`, DS_TXT);

            bx -= gw + gap;
            _cardBtnRect = { x: bx, y: byT, w: gw, h: bh };
            ctx.strokeStyle = `rgba(255,255,255,${b * 0.16})`;
            ctx.lineWidth   = 1;
            ctx.beginPath(); ctx.roundRect(bx, byT, gw, bh, 8); ctx.stroke();
            btnLabel(copied('card') ? T.linkCopied : T.card, bx + gw / 2, byT + bh / 2,
                     gw * 0.84, `rgba(168,180,212,${b * 0.90})`, DS_TXT);
        }

        // HOME -- quiet ghost.
        bx -= gw + gap;
        _homeBtnRect = { x: bx, y: byT, w: gw, h: bh };
        sh(0);
        ctx.strokeStyle = `rgba(255,255,255,${b * 0.16})`;
        ctx.lineWidth   = 1;
        ctx.beginPath(); ctx.roundRect(bx, byT, gw, bh, 8); ctx.stroke();
        btnLabel(T.home, bx + gw / 2, byT + bh / 2, gw * 0.84, `rgba(168,180,212,${b * 0.90})`, DS_TXT);
    }

    // Leave the context the way the rest of draw() expects to find it.
    ctx.textAlign    = 'center';
    ctx.textBaseline = 'middle';
    sh(0);

    _hudInfoPanelRect = null;
    if (showHudInfo) drawHudInfo();   // opened by the "?" chip, on top of everything
}

// Death freeze frame (constants.js DEATH_REPLAY_SEC, state.js deathHitX/Y/R).
// For the first fraction of a second after a fatal hit the world is already frozen --
// update.js's 'dead' branch advances nothing but deadT -- so this costs no simulation.
// All it adds is a reticle that snaps onto whatever landed the hit, so the player gets
// to SEE the cause before drawDeathScreen fades in over it. deathCause has been tracked
// since the death-marker work but was never shown to the player; through 11.0 the death
// screen's entire message was the word "dead" and a number, which is a poor answer to
// the one question a player has at that moment.
// Screen coords, not world-x: nothing scrolls while phase is 'dead', and a wall hit has
// no world object to key off anyway.
function drawDeathFreeze() {
    if (!deathHitR) return;
    const t    = Math.min(1, deadT / DEATH_REPLAY_SEC);
    const ease = 1 - (1 - t) * (1 - t);                 // snaps in fast, settles
    // Overlap the panel's own fade-in by FREEZE_OUT so the reticle dissolves under it
    // instead of popping out one frame before the overlay appears.
    const FREEZE_OUT = 0.25;
    const fade = Math.min(1, Math.max(0, (DEATH_REPLAY_SEC + FREEZE_OUT - deadT) / FREEZE_OUT));
    const a    = fade * Math.min(1, t * 5);
    if (a <= 0) return;
    const rr   = deathHitR * (4.2 - 3.0 * ease);        // contracts onto the killer

    ctx.save();
    ctx.lineCap = 'round';

    // Contracting lock-on ring and four ticks riding in with it - reads as a reticle rather
    // than a second explosion. Blurred in an offscreen layer (_liveGlow): it changes size
    // every frame.
    const rt = rr * 1.62 + PR * 0.16;
    _liveGlow(2, deathHitX - rt, deathHitY - rt, deathHitX + rt, deathHitY + rt, 16 * 1.6 + 2, (g, glow) => {
        g.lineCap = 'round';
        g.beginPath();
        g.arc(deathHitX, deathHitY, rr, 0, Math.PI * 2);
        g.strokeStyle = `rgba(255,90,60,${a * 0.95})`;
        g.lineWidth   = Math.max(2, PR * 0.16);
        if (glow) { g.shadowColor = `rgba(255,70,40,${a * 0.8})`; g.shadowBlur = 16; }
        g.stroke();
        for (let i = 0; i < 4; i++) {
            const ang = Math.PI / 4 + i * Math.PI / 2;
            const c = Math.cos(ang), sN = Math.sin(ang);
            g.beginPath();
            g.moveTo(deathHitX + c * rr * 1.18, deathHitY + sN * rr * 1.18);
            g.lineTo(deathHitX + c * rr * 1.62, deathHitY + sN * rr * 1.62);
            g.stroke();
        }
        g.shadowBlur = 0;
    });

    // Steady inner ring on the object itself, so the eye lands on it once the outer
    // ring has finished contracting.
    ctx.beginPath();
    ctx.arc(deathHitX, deathHitY, deathHitR * 1.12, 0, Math.PI * 2);
    ctx.strokeStyle = `rgba(255,190,150,${a * 0.55 * ease})`;
    ctx.lineWidth   = Math.max(1.5, PR * 0.10);
    ctx.stroke();

    ctx.restore();
}

function draw() {
    _menuBlurSlot = 0; _menuBlurFrame++;
    // Every frame paints the whole canvas (drawWorld's background first), so the last
    // frame's pixels are never needed. A clearRect of the whole canvas tells Chromium so:
    // it drops the copy of the presented frame it otherwise keeps. Lenovo Tab M10 (PowerVR,
    // native app, 2026-12-03): 27.7 -> 24.0 ms a frame in flight. An opaque full fillRect did
    // not do it.
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, cv.width, cv.height);
    ctx.restore();
    drawWorld();
    drawHUD();
    if (phase === 'title') drawTitleScreen();
    // Above the world, under the panel: the reticle has to sit on the frozen crash, and
    // the panel has to be able to fade in over the reticle.
    if (phase === 'dead')  drawDeathFreeze();
    // continueOfferPending gates which one shows, never both -- see update.js's
    // die()/commitDeath() split and constants.js's CONTINUE_OFFER_SEC doc.
    // webPromoOn (web only) sits in front of both: it stands where a rewarded video
    // stands in the apps, and a video covers the screen. See drawWebContinuePromo.
    if (phase === 'dead')  {
        if (webPromoOn) drawWebContinuePromo();
        else if (continueOfferPending) drawContinueOffer();
        else drawDeathScreen();
    }
    if (phase === 'revive' && interruptPaused) drawInterruptCover();
    if (phase === 'revive') drawReviveCountdown();
}

// Interruption pause (constants.js PAUSE_REVEAL_SEC doc): the cave is covered while the app
// is away and for all but the last PAUSE_REVEAL_SEC of the countdown, then fades back in.
// Drawn under the READY word, which drawReviveCountdown puts on top.
function drawInterruptCover() {
    const a = _pageAway ? 1 : Math.min(1, reviveCountdownT / PAUSE_REVEAL_SEC);
    if (a <= 0) return;
    ctx.fillStyle = `rgba(4,4,14,${a})`;
    ctx.fillRect(0, 0, W, H);
}

// Revive countdown (state.js reviveCountdownT, update.js's phase==='revive' branch).
// The ship is already drawn at its recentered position by the normal Player block
// above (drawWorld) -- this only adds a T.ready flash over it. A numeric 2-1
// count was the first version of this; replaced with a single localized word
// (src/i18n.js, all 15 languages) since the freeze is short enough now
// (REVIVE_COUNTDOWN_SEC) that counting down through more than one number never
// actually happens.
function drawReviveCountdown() {
    const elapsed = REVIVE_COUNTDOWN_SEC - reviveCountdownT;
    const fadeIn  = Math.min(1, elapsed * 10);
    const fadeOut = Math.min(1, reviveCountdownT * 6);
    const a = Math.min(fadeIn, fadeOut);
    if (a <= 0) return;
    const pulse = 1 + 0.12 * Math.sin(elapsed * 14);
    ctx.save();
    ctx.textAlign    = 'center';
    ctx.textBaseline = 'middle';
    ctx.font         = `bold ${FS * 0.075 * pulse}px ${FONT_UI}`;
    ctx.fillStyle    = `rgba(160,230,255,${a})`;
    ctx.shadowColor  = `rgba(120,220,255,${a * 0.75})`;
    ctx.shadowBlur   = 20;
    ctx.fillText(T.ready, PX, py - PR * 3.2);
    ctx.shadowBlur   = 0;
    ctx.restore();
}

// ── Shop cards (the showShop block in drawTitleScreen) ─────────────────
// Value lines, read live: what the purchase saves this player right now.
// Ships: the furthest locked ship's stardust gate is the wait, the same "in N days" the ALL
// SHIPS sheet shows under it; with every gate met only shards are missing, so their sum.
function _shopShipsValue() {
    if (allShipsOwned) return T.shopFuture;
    let left = 0, cost = 0, any = false;
    for (let i = 1; i < SKINS.length; i++) {
        if (unlockedSkins & (1 << i)) continue;
        any = true;
        if (SKINS[i].stardustGate) left = Math.max(left, SKINS[i].stardustGate - stardust);
        cost += SKINS[i].cost || 0;
    }
    if (!any) return T.shopFuture;
    if (left > 0) return T.shopWithout.replace('{when}', left <= 1 ? T.tomorrow : T.inDays.replace('{n}', left));
    return T.shopWorth.replace('{n}', cost);
}
// Paints: the shard price of every part for sale not yet bought ('pc' shares the colour list).
function _shopPaintValue() {
    let n = 0;
    for (const s of PAINT_SLOTS) {
        if (s.key === 'pc') continue;
        s.list.forEach((part, i) => { if (part.cost && !part.earn && !paintPartOwned(s.key, i)) n += part.cost; });
    }
    return n > 0 ? T.shopWorth.replace('{n}', n) : T.shopFuture;
}

// Shrink a single line to fit maxW, never below minF. Returns the font size used.
function _shopFitFont(text, fsz, minF, maxW, bold) {
    ctx.font = `${bold ? 'bold ' : ''}${fsz}px ${FONT_UI}`;
    const w = ctx.measureText(text).width;
    return w > maxW ? Math.max(fsz * maxW / w, minF) : fsz;
}

// Three cards in a row. Font sizes are the smallest any card needs, so names, lines, values
// and buttons sit on the same baselines in every card. Returns each card's rect.
function _shopCards(cards, x0, y, w, h, gap) {
    const pad  = w * 0.055;
    const tw   = w - pad * 2;
    let nameF = FS * 0.022, lineF = FS * 0.0165, valF = FS * 0.0135, ctaF = FS * 0.024;
    for (const cd of cards) {
        nameF = Math.min(nameF, _shopFitFont(cd.name, FS * 0.022, FS * 0.012, tw, true));
        valF  = Math.min(valF,  _shopFitFont(cd.value, FS * 0.0135, FS * 0.009, tw, true));
        const label = cd.owned ? T.shopOwned : (iapPrices[cd.id] || T.shopBuy);
        ctaF  = Math.min(ctaF, _shopFitFont(label, FS * 0.024, FS * 0.012, tw * 0.86, true));
        // The use line wraps to two lines at most; a longer translation shrinks instead.
        let f = FS * 0.0165;
        ctx.font = `${f}px ${FONT_UI}`;
        while (_wrapLines(cd.line, tw).length > 2 && f > FS * 0.010) { f *= 0.92; ctx.font = `${f}px ${FONT_UI}`; }
        lineF = Math.min(lineF, f);
    }
    // Bottom up: button, value, two reserved use lines, name; the picture takes the rest.
    const ctaH    = h * 0.15;
    const ctaY    = y + h - pad - ctaH;
    const valBase = ctaY - pad * 0.95;
    const line2   = valBase - valF * 1.55;
    const line1   = line2 - lineF * 1.25;
    const nameB   = line1 - lineF * 1.30;
    const visH    = Math.max(h * 0.25, nameB - nameF * 1.05 - pad * 0.4 - y);
    const rects = [];
    cards.forEach((cd, k) => {
        const x = x0 + k * (w + gap);
        const [r, g, b] = cd.c;
        const cx = x + w / 2;
        ctx.save();
        ctx.beginPath(); ctx.roundRect(x, y, w, h, 9);
        ctx.fillStyle = 'rgba(15,18,40,0.72)';
        ctx.fill();
        ctx.clip();
        const glow = ctx.createRadialGradient(cx, y + visH * 0.6, 0, cx, y + visH * 0.6, w * 0.6);
        glow.addColorStop(0, `rgba(${r},${g},${b},0.20)`);
        glow.addColorStop(1, `rgba(${r},${g},${b},0)`);
        ctx.fillStyle = glow;
        ctx.fillRect(x, y, w, h);
        cd.vis(x, y, w, visH);
        ctx.restore();

        ctx.beginPath(); ctx.roundRect(x, y, w, h, 9);
        ctx.strokeStyle = `rgba(${r},${g},${b},${cd.owned ? 0.28 : 0.55})`;
        ctx.lineWidth = 1;
        ctx.stroke();

        ctx.textAlign    = 'center';
        ctx.textBaseline = 'alphabetic';
        ctx.shadowColor  = 'rgba(0,0,0,0.85)';
        ctx.shadowBlur   = 4;
        ctx.font      = `bold ${nameF}px ${FONT_UI}`;
        ctx.fillStyle = `rgba(${r},${g},${b},0.97)`;
        ctx.fillText(cd.name, cx, nameB);
        ctx.font      = `${lineF}px ${FONT_UI}`;
        ctx.fillStyle = 'rgba(222,226,245,0.86)';
        const lines = _wrapLines(cd.line, tw).slice(0, 2);
        lines.forEach((ln, i) => ctx.fillText(ln, cx, line1 + i * lineF * 1.25));
        ctx.font      = `bold ${valF}px ${FONT_UI}`;
        ctx.fillStyle = `rgba(${r},${g},${b},0.72)`;
        ctx.fillText(cd.value, cx, valBase);
        ctx.shadowBlur = 0;

        // The button: the price filled in the product's colour, or an outlined "yours".
        ctx.beginPath(); ctx.roundRect(x + pad, ctaY, w - pad * 2, ctaH, 7);
        ctx.textBaseline = 'middle';
        if (cd.owned) {
            ctx.strokeStyle = `rgba(${r},${g},${b},0.60)`;
            ctx.lineWidth = 1.2;
            ctx.stroke();
            ctx.font      = `bold ${ctaF * 0.8}px ${FONT_UI}`;
            ctx.fillStyle = `rgba(${r},${g},${b},0.95)`;
            ctx.fillText(T.shopOwned, cx, ctaY + ctaH / 2 + 1);
        } else {
            ctx.fillStyle = `rgba(${r},${g},${b},0.94)`;
            ctx.fill();
            ctx.font      = `bold ${ctaF}px ${FONT_UI}`;
            ctx.fillStyle = '#0d0f22';
            ctx.fillText(iapPrices[cd.id] || T.shopBuy, cx, ctaY + ctaH / 2 + 1);
        }
        ctx.textBaseline = 'alphabetic';
        rects.push({ x: x, y: y, w: w, h: h });
    });
    return rects;
}

// Remove Ads: the flown ship through an empty cave, an "AD" tag struck out behind it.
// The jag pattern is fixed (no rng: draw-only, same picture every frame).
const _SHOP_JAG = [0.10, 0.55, 0.20, 0.80, 0.35, 0.95, 0.15, 0.70, 0.30, 0.85, 0.05];
function _shopVisAds(x, y, w, h) {
    const rock = lerpClr(getTheme().wallBase, [24, 26, 50], 0.62);
    ctx.fillStyle = rgb(rock, 1);
    const n = _SHOP_JAG.length - 1;
    ctx.beginPath();
    ctx.moveTo(x, y);
    for (let i = 0; i <= n; i++) ctx.lineTo(x + w * i / n, y + h * (0.10 + 0.13 * _SHOP_JAG[i]));
    ctx.lineTo(x + w, y); ctx.closePath(); ctx.fill();
    ctx.beginPath();
    ctx.moveTo(x, y + h);
    for (let i = 0; i <= n; i++) ctx.lineTo(x + w * i / n, y + h * (0.90 - 0.13 * _SHOP_JAG[n - i]));
    ctx.lineTo(x + w, y + h); ctx.closePath(); ctx.fill();

    const tx = x + w * 0.20, ty = y + h * 0.52, tw = w * 0.17, th = h * 0.20;
    ctx.save();
    ctx.globalAlpha = 0.6;
    ctx.strokeStyle = 'rgb(143,188,255)';
    ctx.lineWidth = Math.max(1, w * 0.006);
    ctx.setLineDash([3, 2]);
    ctx.strokeRect(tx - tw / 2, ty - th / 2, tw, th);
    ctx.setLineDash([]);
    ctx.font = `bold ${th * 0.55}px ${FONT_UI}`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillStyle = 'rgb(143,188,255)';
    ctx.fillText('AD', tx, ty + 1);
    ctx.strokeStyle = 'rgb(255,138,138)';
    ctx.lineWidth = Math.max(1.5, w * 0.009);
    ctx.beginPath(); ctx.moveTo(tx - tw * 0.62, ty + th * 0.62); ctx.lineTo(tx + tw * 0.62, ty - th * 0.62); ctx.stroke();
    ctx.globalAlpha = 0.35;
    ctx.setLineDash([2, 3]);
    ctx.beginPath(); ctx.moveTo(tx + tw * 0.75, ty); ctx.lineTo(x + w * 0.46, ty); ctx.stroke();
    ctx.restore();

    const s = SKINS[activeSkin];
    const r = Math.min(w * 0.15, h * 0.24);
    ctx.save();
    drawShip(x + w * 0.66, y + h * 0.52, r, s.color, s.shadow[0], s.shadow[1], s.shadow[2], 10, true, paintOf(activeSkin));
    ctx.restore();
}

// Unlock All Ships: a formation of the paid ships, AMBER in front. Factory paint, they are
// the catalogue, not the player's hangar.
const _SHOP_FLEET = [[7, 0.25, 0.28, 0.75], [5, 0.76, 0.26, 0.75], [4, 0.30, 0.74, 0.88], [3, 0.71, 0.74, 0.88], [1, 0.50, 0.50, 1]];
function _shopVisShips(x, y, w, h) {
    for (const [i, fx, fy, a] of _SHOP_FLEET) {
        const s = SKINS[i];
        const r = a === 1 ? Math.min(w * 0.15, h * 0.24) : Math.min(w * 0.11, h * 0.17);
        ctx.save();
        ctx.globalAlpha = a;
        drawShip(x + w * fx, y + h * fy, r, s.color, s.shadow[0], s.shadow[1], s.shadow[2], 8, true, 0);
        ctx.restore();
    }
}

// Lackiermeister: three ships in kits only the paint shop sells (all parts for sale, none earned).
const _SHOP_PAINT_DEMO = [
    { skin: 3, kit: { c: 3, p: 2, pc: 2, m: 5, fx: 0 }, fx: 0.29, fy: 0.29, a: 0.88 },
    { skin: 1, kit: { c: 7, p: 6, pc: 1, m: 2, fx: 0 }, fx: 0.71, fy: 0.73, a: 0.88 },
    { skin: 0, kit: { c: 4, p: 5, pc: 1, m: 3, fx: 0 }, fx: 0.52, fy: 0.50, a: 1 },
];
function _shopVisPaint(x, y, w, h) {
    for (const d of _SHOP_PAINT_DEMO) {
        const s = SKINS[d.skin];
        const r = d.a === 1 ? Math.min(w * 0.16, h * 0.25) : Math.min(w * 0.13, h * 0.20);
        ctx.save();
        ctx.globalAlpha = d.a;
        drawShip(x + w * d.fx, y + h * d.fy, r, s.color, s.shadow[0], s.shadow[1], s.shadow[2], 8, true, d.kit);
        ctx.restore();
    }
}

// Greedy wrap at whatever font is currently set on ctx. Tokenises CJK/fullwidth
// characters one at a time (they carry no spaces to break on -- a plain split(' ')
// treated a whole ja/ko/zh sentence as a single unbreakable "word" and let it run
// straight off the edge of the panel, unclipped, over whatever sat behind it) while
// keeping Latin/Cyrillic/etc. words whole and breaking only at spaces. Lived inside
// the currency-info panel until the web app pitch below needed the same behaviour.
const _WRAP_TOKEN_RE = /[　-鿿가-힣＀-￯]|[^\s　-鿿가-힣＀-￯]+|\s+/gu;
function _wrapLines(text, maxW) {
    const tokens = text.match(_WRAP_TOKEN_RE) || [text];
    const lines = [];
    let line = '';
    for (const tok of tokens) {
        if (/^\s+$/.test(tok)) {
            if (line) line += tok;
            continue;
        }
        const test = line + tok;
        if (line.trim() && ctx.measureText(test).width > maxW) {
            lines.push(line.trimEnd());
            line = tok;
        } else {
            line = test;
        }
    }
    if (line.trim()) lines.push(line.trimEnd());
    return lines;
}

// ── Web only: "in the app" sheet ─────────────────────────────────────
// Opened from a greyed-out title control that only the apps can back (state.js
// appOnlyKey): the Game Center / Play Games leaderboard, the Game Center challenge, the
// shop (Remove Ads, Unlock All Ships), the Lackiererei and the Missions drawer's shard-ad
// row (while shardsAdAppOnly()). Says what the control is, that it lives in the app, and offers the
// store. Same card language as the title's other panels (drawMenuPanel), content-sized
// and scaled down until it clears a short desktop window, the method
// drawWebContinuePromo documents. The challenge is iOS-only, so it offers the App Store
// alone; otherwise the visitor's own store (web.js webStoreOnly), both when unknown. Never drawn in either app: appOnlyKey is only ever set behind isWeb().
function drawAppOnlySheet() {
    const key  = appOnlyKey;
    const body = { paint: T.appOnlyPaint, challenge: T.appOnlyChallenge, shards: T.appOnlyShards, shop: T.appOnlyShop }[key] || T.appOnlyBoard;
    const iosOnly = key === 'challenge';
    // The store this device installs from (web.js webStoreOnly), '' = both buttons.
    const only = iosOnly ? 'ios' : webStoreOnly();
    const day  = getTheme().wallBase;
    const DAY  = al => rgb(day, al);
    const font = (sz, w) => { ctx.font = `${w || 'bold'} ${sz}px ${FONT_UI}`; };

    drawMenuBackdrop();
    ctx.save();
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign    = 'center';

    const panW = Math.min(W * 0.62, FS * 0.78);
    const padX = panW * 0.08;
    const textW = panW - padX * 2;
    let sc = 1, ttl, txt, lbl, btn, btnH, iconR, lines, contentH, panH;
    for (let i = 0; i < 14; i++) {
        ttl = FS * 0.034 * sc; txt = FS * 0.023 * sc; lbl = FS * 0.017 * sc; btn = FS * 0.022 * sc;
        btnH = btn * 2.1;
        iconR = FS * 0.040 * sc;
        font(txt, '');
        lines = _wrapLines(body, textW);
        contentH = iconR * 2.5            // icon disc and its gap
                 + ttl * 1.05             // headline ink
                 + txt * 1.90             // gap to body
                 + lines.length * txt * 1.45
                 + lbl * 1.80             // GET THE APP label + its gap
                 + btnH;
        panH = contentH + Math.max(18, ttl * 1.1) * 2;
        if (panH <= H * 0.92 || sc <= 0.6) break;
        sc *= 0.93;
    }
    const panX = (W - panW) / 2, panY = (H - panH) / 2;
    _appOnlyPanelRect = { x: panX, y: panY, w: panW, h: panH };
    drawMenuPanel(panX, panY, panW, panH, 14);

    // ── the control itself, as the app shows it ───────────────────────────────
    let y = panY + (panH - contentH) / 2;
    const icx = W / 2, icy = y + iconR;
    ctx.beginPath();
    ctx.arc(icx, icy, iconR, 0, Math.PI * 2);
    ctx.fillStyle = DAY(0.10);
    ctx.fill();
    ctx.strokeStyle = DAY(0.45);
    ctx.lineWidth = 1.2;
    ctx.stroke();
    if (key === 'shards') {
        // The shard glyph in the wallet's gold: the row pays shards, so the sheet shows one.
        font(iconR * 0.95);
        ctx.fillStyle   = 'rgba(255,225,110,0.95)';
        ctx.shadowColor = 'rgba(255,205,60,0.55)';
        ctx.shadowBlur  = 8;
        ctx.fillText('⧫', icx, icy + iconR * 0.33);
        ctx.shadowBlur  = 0;
    } else if (key === 'paint') {
        // The player's own ship: the Lackiererei is about exactly this hull. Top-down, as
        // the hangar draws it.
        const [sr, sg, sb] = SKINS[activeSkin].shadow;
        drawShip(icx, icy, iconR * 0.58, SKINS[activeSkin].color, sr, sg, sb, 10, true, paintOf(activeSkin));
    } else {
        drawRailIcon(key, icx, icy, iconR * 0.62, 'rgba(225,232,250,0.95)', Math.max(1.3, iconR * 0.11));
    }
    y += iconR * 2.5;

    // ── headline + body ───────────────────────────────────────────────────────
    y += ttl * 0.86;
    let tsz = ttl;
    font(tsz);
    const tw = ctx.measureText(T.appOnlyTitle).width;
    if (tw > textW) { tsz = Math.max(tsz * textW / tw, lbl); font(tsz); }
    ctx.fillStyle   = 'rgba(165,190,255,0.96)';
    ctx.shadowColor = 'rgba(0,0,0,0.90)';
    ctx.shadowBlur  = 5;
    ctx.fillText(T.appOnlyTitle, W / 2, y);
    ctx.shadowBlur  = 0;
    y += ttl * 0.19 + txt * 1.90;

    font(txt, '');
    ctx.fillStyle = 'rgba(210,218,240,0.90)';
    for (const ln of lines) { ctx.fillText(ln, W / 2, y); y += txt * 1.45; }

    // ── store buttons ─────────────────────────────────────────────────────────
    y += lbl * 0.35;
    font(lbl);
    try { ctx.letterSpacing = trackPx(Math.max(1, lbl * 0.11)); } catch (e) {}
    ctx.fillStyle = 'rgba(132,146,184,0.70)';
    ctx.fillText(T.getTheApp, W / 2, y);
    try { ctx.letterSpacing = '0px'; } catch (e) {}
    y += lbl * 1.00;

    const gapB = Math.max(8, panW * 0.03);
    const btnW = Math.min((textW - gapB) / 2, FS * 0.26);
    if (only) {
        const one = { x: W / 2 - btnW / 2, y, w: btnW, h: btnH };
        _appOnlyAppleBtnRect = only === 'ios' ? one : null;
        _appOnlyPlayBtnRect  = only === 'android' ? one : null;
    } else {
        _appOnlyAppleBtnRect = { x: W / 2 - gapB / 2 - btnW, y, w: btnW, h: btnH };
        _appOnlyPlayBtnRect  = { x: W / 2 + gapB / 2,        y, w: btnW, h: btnH };
    }
    const storeBtn = (r, label, filled) => {
        ctx.beginPath(); ctx.roundRect(r.x, r.y, r.w, r.h, r.h * 0.30);
        ctx.fillStyle = filled ? DAY(0.92) : 'rgba(255,255,255,0.05)';
        ctx.fill();
        ctx.strokeStyle = filled ? DAY(1) : DAY(0.45);
        ctx.lineWidth = 1.2;
        ctx.stroke();
        let sz = btn;
        font(sz);
        const maxW = r.w * 0.86;
        const lw = ctx.measureText(label).width;
        if (lw > maxW) { sz = Math.max(sz * maxW / lw, lbl * 0.85); font(sz); }
        ctx.fillStyle = filled ? 'rgba(8,8,16,1)' : 'rgba(232,238,255,0.92)';
        ctx.fillText(label, r.x + r.w / 2, r.y + r.h / 2 + sz * 0.35);
    };
    // A single store button is filled, as on the app card: the visitor's own known store,
    // or the challenge's App Store (iOS-only, so one button on every device, desktop too).
    // An unknown device gets both, outlined.
    if (_appOnlyAppleBtnRect) storeBtn(_appOnlyAppleBtnRect, 'APP STORE', !!only);
    if (_appOnlyPlayBtnRect)  storeBtn(_appOnlyPlayBtnRect,  'GOOGLE PLAY', !!only);

    ctx.restore();
}

// ── Web only: today's top list (2026-10-15) ──────────────────────────
// The rail's leaderboard icon opens this on web (input.js); the apps hand that icon to
// Game Center / Play Games. Rows come from state.js webBoard (web.js webFetchBoard):
// rank, pilot name, score. The player's own row is lit in the day colour, and appended
// under a gap when it ranks below the list. Footer: the name pill (web.js
// webOpenNamePanel) and the all-time pitch, which opens the old "in the app" sheet.
// Every size steps down together until the panel fits H, as in drawAppOnlySheet.
function drawWebBoard() {
    const day  = getTheme().wallBase;
    const DAY  = al => rgb(day, al);
    const font = (sz, w, fam) => { ctx.font = `${w ? w + ' ' : ''}${sz}px ${fam || FONT_UI}`; };
    const b    = webBoard && webBoard !== 'err' ? webBoard : null;
    const rows = b ? b.top : [];
    const own  = b && b.me && !rows.some(r => r.me) ? { r: b.me.rank, s: b.me.best, n: b.name || null, me: true } : null;
    const msg  = webBoard === 'err' ? T.boardOffline : !b ? '…' : rows.length === 0 ? T.boardEmpty : '';
    const named = !!webPilotName();

    drawMenuBackdrop();
    ctx.save();
    ctx.textBaseline = 'alphabetic';

    const panW = Math.min(W * 0.62, FS * 0.78);
    const padX = panW * 0.07;
    const innerW = panW - padX * 2;
    let sc = 1, ttl, txt, lbl, rowH, btnH, padY, listH, panH;
    for (let i = 0; i < 14; i++) {
        ttl = FS * 0.030 * sc; txt = FS * 0.023 * sc; lbl = FS * 0.017 * sc;
        rowH = txt * 1.72; btnH = lbl * 2.5; padY = Math.max(14, ttl * 0.85);
        listH = Math.max(rows.length, 3) * rowH + (own ? rowH * 1.45 : 0);
        panH = padY + ttl + lbl * 1.9 + txt * 0.7 + listH + txt * 0.8 + btnH + padY;
        if (panH <= H * 0.92 || sc <= 0.55) break;
        sc *= 0.93;
    }
    const panX = (W - panW) / 2, panY = (H - panH) / 2;
    _webBoardPanelRect = { x: panX, y: panY, w: panW, h: panH };
    drawMenuPanel(panX, panY, panW, panH, 14);

    // ── title + field size ──
    let y = panY + padY + ttl * 0.80;
    ctx.textAlign = 'center';
    font(ttl, 'bold');
    ctx.fillStyle   = 'rgba(165,190,255,0.96)';
    ctx.shadowColor = 'rgba(0,0,0,0.90)';
    ctx.shadowBlur  = 5;
    ctx.fillText(T.boardTitle, W / 2, y);
    ctx.shadowBlur  = 0;
    y += ttl * 0.20 + lbl * 1.55;
    if (b && b.total > 0) {
        font(lbl, 'bold');
        try { ctx.letterSpacing = trackPx(Math.max(1, lbl * 0.11)); } catch (e) {}
        ctx.fillStyle = 'rgba(132,146,184,0.75)';
        ctx.fillText(T.boardPilots.replace('{n}', b.total), W / 2, y);
        try { ctx.letterSpacing = '0px'; } catch (e) {}
    }
    y += lbl * 0.35 + txt * 0.7;

    // ── rows ──
    const listTop = y;
    const x0 = panX + padX, x1 = panX + panW - padX;
    font(txt, 'bold', FONT_NUM);
    const rankW = ctx.measureText('#000').width;
    const scoreW = ctx.measureText('00000').width;
    const nameX = x0 + rankW + txt * 0.8, nameMax = x1 - scoreW - txt * 0.8 - nameX;
    const MEDAL = ['rgba(255,225,110,0.98)', 'rgba(214,224,240,0.95)', 'rgba(232,168,110,0.95)'];
    const drawRow = (row, top) => {
        const base = top + rowH / 2 + txt * 0.36;
        if (row.me) {
            ctx.beginPath(); ctx.roundRect(x0 - txt * 0.45, top + rowH * 0.08, (x1 - x0) + txt * 0.9, rowH * 0.84, rowH * 0.28);
            ctx.fillStyle = DAY(0.16); ctx.fill();
            ctx.strokeStyle = DAY(0.50); ctx.lineWidth = 1; ctx.stroke();
        }
        ctx.textAlign = 'right';
        font(txt, 'bold', FONT_NUM);
        ctx.fillStyle = row.r <= 3 ? MEDAL[row.r - 1] : 'rgba(150,162,196,0.85)';
        ctx.fillText('#' + row.r, x0 + rankW, base);
        ctx.textAlign = 'left';
        font(txt, row.me ? 'bold' : '');
        let name = row.n || (row.me ? T.boardYou : T.boardPilot);
        if (ctx.measureText(name).width > nameMax) {
            while (name.length > 1 && ctx.measureText(name + '…').width > nameMax) name = name.slice(0, -1);
            name += '…';
        }
        ctx.fillStyle = row.me ? 'rgba(240,245,255,0.98)' : row.n ? 'rgba(210,218,240,0.90)' : 'rgba(150,162,196,0.62)';
        ctx.fillText(name, nameX, base);
        ctx.textAlign = 'right';
        font(txt, 'bold', FONT_NUM);
        ctx.fillStyle = row.me ? 'rgba(255,255,255,0.98)' : 'rgba(225,232,250,0.92)';
        ctx.fillText(String(row.s), x1, base);
    };
    if (msg) {
        ctx.textAlign = 'center';
        font(txt);
        ctx.fillStyle = 'rgba(175,190,225,0.80)';
        const lines = _wrapLines(msg, innerW);
        let my = listTop + listH / 2 - (lines.length - 1) * txt * 0.72 + txt * 0.36;
        for (const ln of lines) { ctx.fillText(ln, W / 2, my); my += txt * 1.45; }
    } else {
        rows.forEach((row, i) => drawRow(row, listTop + i * rowH));
        if (own) {
            const gapY = listTop + Math.max(rows.length, 3) * rowH;
            ctx.textAlign = 'center';
            font(txt, 'bold');
            ctx.fillStyle = 'rgba(132,146,184,0.55)';
            ctx.fillText('···', W / 2, gapY + rowH * 0.30);
            drawRow(own, gapY + rowH * 0.45);
        }
    }

    // ── footer: name pill + all-time pitch ──
    // A portal page (web.js webPortal) has no all-time pitch: the name pill takes the row.
    const allTime = !webPortal();
    const by = listTop + listH + txt * 0.8;
    const gapB = Math.max(8, panW * 0.03);
    const bw = allTime ? (innerW - gapB) / 2 : innerW;
    _webBoardNameBtnRect = { x: x0, y: by, w: bw, h: btnH };
    _webBoardAppBtnRect  = allTime ? { x: x0 + bw + gapB, y: by, w: bw, h: btnH } : null;
    const pill = (r, label, filled) => {
        ctx.beginPath(); ctx.roundRect(r.x, r.y, r.w, r.h, r.h * 0.30);
        ctx.fillStyle = filled ? DAY(0.92) : 'rgba(255,255,255,0.05)';
        ctx.fill();
        ctx.strokeStyle = filled ? DAY(1) : DAY(0.45);
        ctx.lineWidth = 1.2;
        ctx.stroke();
        let sz = lbl * 1.05;
        font(sz, 'bold');
        const maxW = r.w * 0.88, lw = ctx.measureText(label).width;
        if (lw > maxW) { sz = Math.max(sz * maxW / lw, lbl * 0.7); font(sz, 'bold'); }
        ctx.textAlign = 'center';
        ctx.fillStyle = filled ? 'rgba(8,8,16,1)' : 'rgba(232,238,255,0.92)';
        ctx.fillText(label, r.x + r.w / 2, r.y + r.h / 2 + sz * 0.35);
    };
    pill(_webBoardNameBtnRect, named ? T.boardChangeName : T.boardSetName, !named);
    if (allTime) pill(_webBoardAppBtnRect, T.boardAllTime, false);

    ctx.restore();
}

// ── Web only: the app card ───────────────────────────────────────────
// Stands where the rewarded video stands in the apps (constants.js WEB_PROMO_DISMISS_SEC
// doc) and grants nothing. Since 2026-09-28 it pitches what a browser player can't have
// there - a reminder for tomorrow's cave, the Lackiererei, the second life - instead of
// "install the app to watch a video", and it no longer behaves like an ad: no draining
// clock, no skip gate, the close mark from the first frame, and one filled button for the
// visitor's own store (web.js webStoreOnly; both, outlined, when the device is unknown).
// Built to the death screen's own rules rather than as a banner -- one accent (the day's
// rock, getTheme().wallBase), type from the same five-step scale, and every vertical step
// max(H-fraction, type-derived), because FS is keyed to UI_H's floor of 600 while H can
// be 371 on a 12 mini (see drawDeathScreen's step() doc).
// The ship is the real one, in the player's own skin and livery: this screen is a
// portrait of what they would be flying, so it uses the top-down drawShip() the hangar
// uses, not the 3/4 flight view (CLAUDE.md "the hangar is a portrait, the flight is a
// flight").
function drawWebContinuePromo() {
    const a = Math.min(1, webPromoT * 5);
    ctx.save();
    ctx.textBaseline = 'alphabetic';

    const day = getTheme().wallBase;
    const DAY = al => `rgba(${day[0]},${day[1]},${day[2]},${a * al})`;
    const INK = al => `rgba(232,238,255,${a * (al === undefined ? 1 : al)})`;
    const DIM = al => `rgba(168,180,212,${a * (al === undefined ? 0.86 : al)})`;
    const FNT = al => `rgba(132,146,184,${a * (al === undefined ? 0.62 : al)})`;
    const font = (sz, w) => { ctx.font = `${w || 'bold'} ${sz}px ${FONT_UI}`; };

    ctx.fillStyle = `rgba(4,4,14,${a * 0.93})`;
    ctx.fillRect(0, 0, W, H);

    // Everything the app has that this browser tab does not, one glyph each.
    const perks = [['bell', T.webPerkReminder], ['drop', T.webPerkPaint], ['heart', T.webPerkRevive]];
    const only = webStoreOnly();
    // On an iPhone opened on a challenge link: the install cannot carry the link into the
    // app (no deferred deep link on iOS, challenge spec phase 3), so say what to do.
    if (only === 'ios' && challengeActive()) perks.push(['link', T.challengeAfterInstall]);

    // ── fit ───────────────────────────────────────────────────────────────────
    // The card is sized by its CONTENT, then the type is scaled down until that
    // content clears the screen -- not laid out on H-fractions. FS is keyed to UI_H's
    // floor of 600 while H is whatever the browser window gives (measured: 277px in a
    // short desktop window, 375 on a 12 mini), so an H-fraction layout puts a 36px
    // button row into a 20px slot and the label ends up under the buttons. Same
    // iterate-the-scale-down method the currency info panel uses, and the same reason.
    const padX  = Math.min(W * 0.07, FS * 0.06);
    const gapB  = Math.max(8, W * 0.02);
    let sc = 1, hero, txt, lbl, btn, btnH, icoW, perkLines, textW, textL, cardW, cardH, contentH, shipR, wide, pad;
    for (let i = 0; i < 14; i++) {
        hero = FS * 0.050 * sc; txt = FS * 0.025 * sc; lbl = FS * 0.019 * sc; btn = FS * 0.027 * sc;
        btnH = btn * 2.1;
        icoW = txt * 1.9;
        cardW = Math.min(W * 0.92, FS * 1.18);
        // The ship column is the first thing to go: below this width the picture would
        // squeeze the perk lines into a column too narrow to read.
        wide  = cardW > FS * 0.80 && H > FS * 0.42;
        shipR = Math.min(cardW * 0.13, H * 0.17);
        // The ship's ring (radius 1.55 shipR around 1.05 shipR in) ends at 2.60 shipR;
        // the text starts a quarter shipR clear of it.
        textL = (W - cardW) / 2 + padX + (wide ? shipR * 2.85 : 0);
        textW = (W + cardW) / 2 - padX - textL;
        font(txt, '');
        perkLines = perks.map(p => _wrapLines(p[1], textW - icoW));
        const nLines = perkLines.reduce((n, l) => n + l.length, 0);
        // Exactly the steps the drawing below takes, top of the headline slot to the
        // button's bottom edge, plus the headline's empty ascent (its ink starts about
        // 0.16 hero into the slot) mirrored under the button so both margins read equal.
        contentH = hero * 0.86        // headline baseline
                 + hero * 0.34 + 2    // accent rule
                 + txt * 1.55         // first perk baseline
                 + (nLines - 1) * txt * 1.40
                 + (perks.length - 1) * txt * 0.45
                 + txt * 2.05         // last baseline to the button's top
                 + btnH
                 + hero * 0.16;       // optical bottom margin
        pad   = Math.max(18, hero * 0.9);
        cardH = Math.min(H * 0.94, contentH + pad * 2);
        if (contentH + pad * 2 <= H * 0.94 || sc <= 0.62) break;
        sc *= 0.93;
    }

    const cardX = (W - cardW) / 2, cardY = (H - cardH) / 2;
    const rad   = Math.min(22, cardH * 0.10);

    ctx.beginPath(); ctx.roundRect(cardX, cardY, cardW, cardH, rad);
    ctx.fillStyle = `rgba(10,11,22,${a * 0.96})`;
    ctx.fill();
    ctx.strokeStyle = DAY(0.40);
    ctx.lineWidth = 1.5;
    ctx.stroke();
    // One soft accent wash from the top edge, the same "light behind, never ahead"
    // restraint the depth light follows -- a flat panel reads as a dialog box.
    const gl = ctx.createLinearGradient(0, cardY, 0, cardY + cardH * 0.55);
    gl.addColorStop(0, DAY(0.13));
    gl.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.beginPath(); ctx.roundRect(cardX, cardY, cardW, cardH, rad);
    ctx.fillStyle = gl; ctx.fill();

    // ── the ship ──────────────────────────────────────────────────────────────
    // No rng(), no gameplay state touched.
    if (wide) {
        const [sr, sg, sb] = SKINS[activeSkin].shadow;
        const sx = cardX + padX + shipR * 1.05, sy = cardY + cardH * 0.46;
        ctx.beginPath();
        ctx.arc(sx, sy, shipR * 1.55, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(${sr},${sg},${sb},${a * 0.26})`;
        ctx.lineWidth = 1.5;
        ctx.stroke();
        drawShip(sx, sy, shipR, SKINS[activeSkin].color, sr, sg, sb, 16, true, paintOf(activeSkin));
    }

    // ── headline, rule ────────────────────────────────────────────────────────
    ctx.textAlign = 'left';
    let y = cardY + (cardH - contentH) / 2 + hero * 0.86;

    // Shrink-to-fit: "ЕЖЕДНЕВНОЕ"-length locales would otherwise run past the card.
    let hsz = hero;
    font(hsz);
    const hw = ctx.measureText(T.webAppTitle).width;
    if (hw > textW) { hsz = Math.max(hsz * textW / hw, lbl * 1.2); font(hsz); }
    ctx.fillStyle = INK();
    ctx.shadowColor = DAY(0.55); ctx.shadowBlur = 16;
    ctx.fillText(T.webAppTitle, textL, y);
    ctx.shadowBlur = 0;

    // Accent rule, measured off the real ink so it never overruns a long locale.
    const hlW = Math.min(ctx.measureText(T.webAppTitle).width, textW);
    y += hero * 0.34;
    ctx.fillStyle = DAY(0.85);
    ctx.fillRect(textL, y, hlW, 2);

    // ── perks ─────────────────────────────────────────────────────────────────
    // Stroked glyphs, not emoji: an emoji font differs per platform and ignores the
    // day accent.
    const glyph = (kind, cx, cy, s) => {
        ctx.strokeStyle = DAY(0.95);
        ctx.lineWidth = Math.max(1.2, s * 0.17);
        ctx.lineJoin = 'round'; ctx.lineCap = 'round';
        ctx.beginPath();
        if (kind === 'bell') {
            ctx.moveTo(cx - s * 0.62, cy + s * 0.45);
            ctx.lineTo(cx - s * 0.62, cy - s * 0.05);
            ctx.arc(cx, cy - s * 0.05, s * 0.62, Math.PI, 0);
            ctx.lineTo(cx + s * 0.62, cy + s * 0.45);
            ctx.moveTo(cx - s * 0.85, cy + s * 0.45);
            ctx.lineTo(cx + s * 0.85, cy + s * 0.45);
            ctx.moveTo(cx - s * 0.2, cy + s * 0.72);
            ctx.lineTo(cx + s * 0.2, cy + s * 0.72);
        } else if (kind === 'drop') {
            // A paint drop: apex, then the two tangents onto the bowl (r 0.6s, centre
            // 1.15s below the apex -> tangent points at -pi/2 +- 1.023 rad).
            const oy = cy + s * 0.25, r = s * 0.6;
            ctx.moveTo(cx, cy - s * 0.9);
            ctx.arc(cx, oy, r, -Math.PI / 2 + 1.023, -Math.PI / 2 - 1.023 + Math.PI * 2);
            ctx.closePath();
        } else if (kind === 'link') {
            // Two chain links, the usual "link" sign: rounded bars crossing on a diagonal.
            ctx.save();
            ctx.translate(cx, cy);
            ctx.rotate(-Math.PI / 4);
            ctx.roundRect(-s * 0.95, -s * 0.30, s * 1.15, s * 0.60, s * 0.30);
            ctx.roundRect(-s * 0.20, -s * 0.30, s * 1.15, s * 0.60, s * 0.30);
            ctx.restore();
        } else {
            ctx.moveTo(cx, cy + s * 0.75);
            ctx.bezierCurveTo(cx - s * 1.1, cy, cx - s * 0.6, cy - s * 0.9, cx, cy - s * 0.35);
            ctx.bezierCurveTo(cx + s * 0.6, cy - s * 0.9, cx + s * 1.1, cy, cx, cy + s * 0.75);
        }
        ctx.stroke();
        ctx.lineCap = 'butt';
    };
    y += 2 + txt * 1.55;
    font(txt, '');
    perks.forEach((p, k) => {
        glyph(p[0], textL + icoW * 0.36, y - txt * 0.36, txt * 0.62);
        ctx.fillStyle = DIM();
        for (const ln of perkLines[k]) {
            ctx.fillText(ln, textL + icoW, y);
            y += txt * 1.40;
        }
        if (k < perks.length - 1) y += txt * 0.45;
    });

    // ── store button(s) ───────────────────────────────────────────────────────
    // The loop left y one line pitch (1.40 txt) under the last baseline; the button's top
    // sits 2.05 txt under that baseline, as contentH counts it - clearly more than the
    // perks' own pitch, so the button reads as its own block (1.30 crowded the list).
    y += txt * 0.65;
    const storeBtn = (r, label, filled, sub) => {
        ctx.beginPath(); ctx.roundRect(r.x, r.y, r.w, r.h, r.h * 0.30);
        ctx.fillStyle = filled ? DAY(0.92) : `rgba(255,255,255,${a * 0.05})`;
        ctx.fill();
        ctx.strokeStyle = filled ? DAY(1) : DAY(0.45);
        ctx.lineWidth = 1.2;
        ctx.stroke();
        // Label plus an optional quieter "FREE", centred as one line and shrunk to fit
        // together: "GOOGLE PLAY" next to a Russian or Hindi label is exactly the kind
        // of string the death screen keeps its own shrink checks for.
        let sz = btn;
        const gap = sub ? btn * 0.6 : 0;
        const measure = s => {
            font(s); const lw = ctx.measureText(label).width;
            font(s * 0.72); const sw = sub ? ctx.measureText(sub).width : 0;
            return { lw, sw, total: lw + (sub ? gap * s / btn + sw : 0) };
        };
        let m = measure(sz);
        const maxW = r.w * 0.86;
        if (m.total > maxW) { sz = Math.max(sz * maxW / m.total, lbl * 0.85); m = measure(sz); }
        const x0 = r.x + (r.w - m.total) / 2, by = r.y + r.h / 2 + sz * 0.35;
        font(sz);
        ctx.fillStyle = filled ? `rgba(8,8,16,${a})` : INK(0.92);
        ctx.fillText(label, x0, by);
        if (sub) {
            font(sz * 0.72);
            ctx.fillStyle = filled ? `rgba(8,8,16,${a * 0.62})` : FNT(0.9);
            ctx.fillText(sub, x0 + m.lw + gap * sz / btn, by);
        }
    };
    if (only) {
        const one = { x: textL, y, w: textW, h: btnH };
        _promoAppleBtnRect = only === 'ios' ? one : null;
        _promoPlayBtnRect  = only === 'android' ? one : null;
        storeBtn(one, only === 'ios' ? 'APP STORE' : 'GOOGLE PLAY', true, T.webFree);
    } else {
        const btnW = Math.min((textW - gapB) / 2, FS * 0.30);
        _promoAppleBtnRect = { x: textL,              y, w: btnW, h: btnH };
        _promoPlayBtnRect  = { x: textL + btnW + gapB, y, w: btnW, h: btnH };
        storeBtn(_promoAppleBtnRect, 'APP STORE', false);
        storeBtn(_promoPlayBtnRect,  'GOOGLE PLAY', false);
    }

    // Close mark, top right, from the first frame -- wordless on purpose (it adds no
    // string to 16 locales) and the universal shape for "this can go away now". A tap
    // anywhere outside the store buttons does it, not just on the mark itself.
    const xr = Math.max(6, lbl * 0.42);
    const xx = cardX + cardW - padX * 0.7, xy = cardY + Math.max(xr * 2.2, cardH * 0.11);
    ctx.strokeStyle = FNT(0.75);
    ctx.lineWidth = 2;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(xx - xr, xy - xr); ctx.lineTo(xx + xr, xy + xr);
    ctx.moveTo(xx + xr, xy - xr); ctx.lineTo(xx - xr, xy + xr);
    ctx.stroke();
    ctx.lineCap = 'butt';

    ctx.restore();
}

// Rewarded continue offer (state.js continueOfferPending). Its own minimal screen
// rather than a button squeezed into drawDeathScreen()'s already-dense, hand-tuned
// layout -- see the "Kritischer Punkt" section of the 8.1 Rewarded Continue concept
// for why declining costs zero extra *tap* versus a run that was never
// continue-eligible. It does cost a few extra seconds of *wait* though
// (constants.js CONTINUE_OFFER_SEC) -- an earlier version matched this window to
// the death screen's own DEATH_INTERACTIVE_SEC beat specifically to avoid that,
// but that made the offer nearly untappable on a real device (confirmed live: not
// enough time to notice the icon, aim, and land a tap right after the hit's own
// shake/flash). The depleting ring below exists so that trade is visible, not a
// silent cliff.
function drawContinueOffer() {
    ctx.save();
    ctx.textAlign    = 'center';
    ctx.textBaseline = 'middle';
    // Same freeze frame as the death panel. update.js's timeout adds DEATH_REPLAY_SEC
    // to CONTINUE_OFFER_SEC for exactly this reason, so the offer is still on screen for
    // the full tuned budget rather than losing 0.4s of it.
    const a = Math.min(1, Math.max(0, deadT - DEATH_REPLAY_SEC) * 8);
    if (a <= 0) { _continueBtnRect = null; return; }

    ctx.fillStyle = `rgba(4,4,14,${a * 0.80})`;
    ctx.fillRect(0, 0, W, H);

    const cx = W * 0.5, cy = H * 0.46;
    const r  = Math.min(W, H) * 0.11;
    // Slightly generous vs. the drawn ring -- an easy target matters more here than
    // pixel-precise hit-testing, this is the one tap in the whole flow that's worth
    // real money if it lands.
    _continueBtnRect = { cx, cy, r: r * 1.15 };

    // Countdown ring: dim full-circle track plus a bright arc that sweeps away
    // clockwise from noon as CONTINUE_OFFER_SEC runs out, so "how long do I have"
    // reads at a glance instead of being a silent timeout.
    const remain = Math.max(0, 1 - (deadT - DEATH_REPLAY_SEC) / CONTINUE_OFFER_SEC);
    ctx.beginPath();
    ctx.arc(cx, cy, r * 1.18, 0, Math.PI * 2);
    ctx.strokeStyle = `rgba(120,220,255,${a * 0.18})`;
    ctx.lineWidth   = 4;
    ctx.stroke();

    // The sweeping arc changes every frame, so its blur is drawn in an offscreen layer
    // (_liveGlow): on the game canvas it was ~19 ms of every frame of the offer on a Redmi A5.
    const ra = r * 1.18 + 2;
    _liveGlow(0, cx - ra, cy - ra, cx + ra, cy + ra, 14 * 1.6 + 2, (g, glow) => {
        g.beginPath();
        g.arc(cx, cy, r * 1.18, -Math.PI / 2, -Math.PI / 2 + remain * Math.PI * 2);
        g.strokeStyle = `rgba(120,220,255,${a * 0.85})`;
        g.lineWidth   = 4;
        g.lineCap     = 'round';
        if (glow) { g.shadowColor = `rgba(120,220,255,${a * 0.6})`; g.shadowBlur = 14; }
        g.stroke();
        g.shadowBlur  = 0;
        g.lineCap     = 'butt';
    });

    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.82, 0, Math.PI * 2);
    ctx.fillStyle   = `rgba(20,40,60,${a * 0.85})`;
    ctx.fill();
    ctx.strokeStyle = `rgba(160,230,255,${a * 0.85})`;
    ctx.lineWidth   = 2;
    ctx.stroke();

    // Play triangle -- wordless on purpose, see the doc comment above drawContinueOffer.
    // On web there is no video behind this ring (constants.js WEB_PROMO_DISMISS_SEC),
    // so a play glyph would be the one thing on the screen that lies: it carries "+1"
    // instead, which is what the app actually gives back.
    const triR = r * 0.34;
    ctx.fillStyle   = `rgba(220,245,255,${a})`;
    ctx.shadowColor = `rgba(160,230,255,${a * 0.7})`;
    ctx.shadowBlur  = 10;
    if (isWeb()) {
        ctx.font = `bold ${r * 0.62}px ${FONT_NUM}`;
        ctx.fillText('+1', cx, cy + r * 0.02);
    } else {
        ctx.beginPath();
        ctx.moveTo(cx - triR * 0.55, cy - triR);
        ctx.lineTo(cx - triR * 0.55, cy + triR);
        ctx.lineTo(cx + triR * 1.05, cy);
        ctx.closePath();
        ctx.fill();
    }
    ctx.shadowBlur  = 0;

    // Caption (src/i18n.js T.watchAdContinue, all 15 languages) -- an earlier
    // version left this as a bare untranslated "AD" badge (the ad industry's own
    // de-facto universal marking), but that only labels the icon as an ad, not what
    // tapping it actually does. Shrink-to-fit since translations range from
    // Chinese's 6 characters to Russian's/German's much wider strings.
    // The web caption says app-only BEFORE the tap, so tapping this ring is never a
    // bait-and-switch (constants.js WEB_PROMO_DISMISS_SEC, second rule).
    const capTxt = isWeb() ? T.secondLifeApp : T.watchAdContinue;
    let capFsz = FS * 0.020;
    ctx.font = `bold ${capFsz}px ${FONT_UI}`;
    const capAvailW = W * 0.86;
    const capW = ctx.measureText(capTxt).width;
    if (capW > capAvailW) {
        capFsz = Math.max(capFsz * capAvailW / capW, FS * 0.012);
        ctx.font = `bold ${capFsz}px ${FONT_UI}`;
    }
    ctx.fillStyle   = `rgba(255,210,90,${a})`;
    ctx.shadowColor = `rgba(255,180,40,${a * 0.5})`;
    ctx.shadowBlur  = 6;
    ctx.fillText(capTxt, cx, cy + r * 1.6);
    ctx.shadowBlur  = 0;

    ctx.restore();
}
