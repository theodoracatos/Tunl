// TUNL. Copyright (c) 2026 Theodoracatos. All rights reserved. https://flytunl.ch
// ── Update ────────────────────────────────────────────────────────────

let prev = 0;

// One trapezoid step of the ship's vertical motion (see the physics block in update()).
function shipStep(thrust, dt) {
    const v0 = vy;
    vy += (thrust ? -THRUST + GRAVITY : (hasHeldThisRun ? GRAVITY : 0)) * dt;
    vy  = Math.max(-MAX_VY, Math.min(MAX_VY, vy));
    py += (v0 + vy) * 0.5 * dt;
}

function update(dt) {
    // A star's smash holds the whole frame for FRENZY_HITSTOP_SEC (constants.js doc): no
    // clock moves, so the picture freezes on the impact and everything resumes as it was.
    if (frenzyHitStopT > 0 && phase === 'play') { frenzyHitStopT = Math.max(0, frenzyHitStopT - dt); return; }
    gtime += dt;

    // Blue-coin "Zeitblase" (constants.js SLOW_FX doc): eased intensity, the slowed visual
    // clock, the pickup-ring timer and the ripple phase. Presentation only.
    {
        const fxTarget = (slowTime > 0 && slowTimeMax > 0) ? Math.min(slowTime / slowTimeMax, 1) : 0;
        slowFxVis += (fxTarget - slowFxVis) * Math.min(dt * SLOW_FX_EASE, 1);
        if (slowFxVis < 0.001) slowFxVis = 0;
        if (slowFxPulseT >= 0) { slowFxPulseT += dt; if (slowFxPulseT > SLOW_PULSE_SEC) slowFxPulseT = -1; }
        slowFxRipPh = (slowFxRipPh + dt * lerp(SLOW_RIPPLE_HZ_MAX, SLOW_RIPPLE_HZ_MIN, slowFxVis)) % 1;
    }
    const vScale = 1 - SLOW_FX_TIME_SCALE * slowFxVis;
    const vdt    = dt * vScale;
    vtime += vdt;

    // Level intro banner decay -- counts down real elapsed time from run start,
    // independent of the launch-ramp/physics sub-phases below.
    if (phase === 'play') levelIntroT = Math.max(0, levelIntroT - dt);

    // Particles (always running)
    for (let i = parts.length - 1; i >= 0; i--) {
        const p = parts[i];
        // Hull smoke (systems.js emitHullSmoke) drifts on and lingers; debris stops short.
        p.x += p.vx*vdt; p.y += p.vy*vdt; const d0 = (p.smoke ? 0.985 : 0.90) ** (vdt * 60); p.vx *= d0; p.vy *= d0;
        if (p.spin) p.rot += p.spin * vdt;   // crystal shards tumble; round debris has no spin
        p.life -= vdt * (p.smoke ? 1.0 : 2.0);
        if (p.life <= 0) parts.splice(i, 1);
    }

    // Thruster particles
    for (let i = thrustParts.length - 1; i >= 0; i--) {
        const p = thrustParts[i];
        p.x += p.vx*vdt; p.y += p.vy*vdt; const d1 = 0.88 ** (vdt * 60); p.vx *= d1; p.vy *= d1;
        p.life -= vdt * 3.2;
        if (p.life <= 0) thrustParts.splice(i, 1);
    }
    if (thrusting() && (phase === 'play' || phase === 'title')) {
        for (const ns of [-1, 1]) {
            const ey = py + PR * shipNozzleDY(ns);
            for (let i = 0; i < 4; i++) {
                if (Math.random() > vScale) continue;   // slowed particles live longer: thin the spawn to keep the count flat
                const spread = (Math.random() - 0.5) * PR * 0.13;
                const blue   = Math.random() < 0.35;
                thrustParts.push({
                    x:    PX + PR * SHIP_NOZZLE_X,
                    y:    ey + spread,
                    vx:   -(280 + Math.random() * 480),
                    vy:   spread * 1.8 + (Math.random() - 0.5) * 8,
                    life: 0.35 + Math.random() * 0.45,
                    r:    1.8 + Math.random() * 3.0,
                    h:    blue ? 215 + Math.random() * 35 : 15 + Math.random() * 45,
                });
            }
        }
    }
    // On-fire ember trickle: a light, continuous stream distinct from the thrust burst
    // above -- it has to read during BOTH hold and release (releasing is half the
    // control scheme), so it can't be gated by `holding` the way the burst is. Spawned
    // from the same exhaust nozzle points as the burst (SHIP_NOZZLE_X/Y in constants.js,
    // one nozzle picked at random each particle) rather than a generic point behind the
    // ship, so it reads as coming out of the ship, not just trailing near it. Sparse
    // (one particle/frame) on purpose: it's ambient texture behind the recolored player
    // trail (draw.js), not the main effect. Hue capped at 22 (hotter/redder than the
    // thrust burst's 15-60 orange range) so it still reads as "extra" next to it.
    if (onFire && phase === 'play') {
        const ns = Math.random() < 0.5 ? -1 : 1;
        const ey = py + PR * shipNozzleDY(ns);
        thrustParts.push({
            x:    PX + PR * SHIP_NOZZLE_X + (Math.random() - 0.5) * PR * 0.15,
            y:    ey + (Math.random() - 0.5) * PR * 0.15,
            vx:   -(60 + Math.random() * 90),
            vy:   ns * (10 + Math.random() * 20) + (Math.random() - 0.5) * 10,
            life: 0.45 + Math.random() * 0.35,
            r:    1.4 + Math.random() * 2.2,
            h:    Math.random() * 22,
            fire: true, // draw.js gives these a glow the plain thrust burst doesn't get
        });
    }

    // Floating notifs (always running)
    for (let i = notifs.length - 1; i >= 0; i--) {
        const n = notifs[i];
        n.y  -= 38 * dt;
        n.life -= dt * 1.1;
        if (n.life <= 0) notifs.splice(i, 1);
    }

    if (phase === 'dead') {
        // Frozen while native has a rewarded ad on screen (continueAdPending) so a
        // slow load or a long watch can't let the timeout below fire out from under
        // a decision the player already made by tapping the offer.
        // The web app pitch (constants.js WEB_PROMO_DISMISS_SEC) stands exactly where
        // the rewarded video stands in the apps, so it freezes deadT for the same reason.
        if (!continueAdPending && !webPromoOn) deadT += dt;
        if (webPromoOn) webPromoT += dt;
        flashA      = Math.max(0, flashA  - dt * 2.5);
        shake       = Math.max(0, shake   - dt * 30);
        if (_shareCopiedT > 0) _shareCopiedT -= dt;
        // Continue offer timed out with no tap (constants.js CONTINUE_OFFER_SEC doc --
        // longer than DEATH_INTERACTIVE_SEC on purpose, 0.9s wasn't enough to land a
        // tap on a real device).
        // The offer only becomes visible/tappable after the DEATH_REPLAY_SEC freeze
        // frame (draw.js), so its tuned budget is offset by that -- otherwise 12.0 would
        // have silently shortened a window that a real-device pass already found too
        // short once. CONTINUE_OFFER_SEC keeps meaning "seconds the offer is on screen".
        if (continueOfferPending && !continueAdPending && !webPromoOn && deadT >= CONTINUE_OFFER_SEC + DEATH_REPLAY_SEC) {
            continueOfferPending = false;
            continueOfferLost('timeout');
            commitDeath();
        }
        return;
    }

    // Revive countdown (constants.js REVIVE_COUNTDOWN_SEC doc, grantRevive() above):
    // world stays frozen -- returning early here means scrollX, physics, and
    // collision are all untouched for the duration, same as the launch-ramp branch
    // below does for a fresh run. Once it runs out, play actually resumes and only
    // then does the post-revive grace window start.
    if (phase === 'revive') {
        // Interruption pause: hold the count full until the page is back (input.js).
        if (interruptPaused && _pageAway) { reviveCountdownT = REVIVE_COUNTDOWN_SEC; return; }
        reviveCountdownT = Math.max(0, reviveCountdownT - dt);
        if (reviveCountdownT <= 0) {
            phase = 'play';
            // A rewarded continue earns the grace window; an interruption does not.
            if (!interruptPaused) invulnT = HIT_INVULN_SEC;
            interruptPaused = false;
            // input.js only starts the thrust engine loop from an onDown while
            // phase === 'play' -- if the player is already holding through the
            // countdown (nothing to do but wait), sync it here so thrust force
            // doesn't silently start applying with no engine sound behind it.
            if (holding) thrustOn();
        }
        return;
    }

    if (phase === 'title') {
        titleT  += dt;
        // The day's arrival card fades itself out (constants.js DAY_GRANT_SEC). `dayGrant`
        // itself stays for the death screen's chip on the first run of the day.
        if (dayGrantT > 0) dayGrantT = Math.max(0, dayGrantT - dt);
        // The challenge inbox card waits for the arrival card, then runs its own clock.
        else if (challengeInboxT > 0) challengeInboxT = Math.max(0, challengeInboxT - dt);
        flushReviewAsk(dt);
        scrollX += 110 * dt;
        refreshWave();
        const { top: _tTop, bot: _tBot } = boundsAt(scrollX + PX);
        const prevPy = py;
        py += (_tTop + (_tBot - _tTop) * 0.65 - py) * dt * 2.5;
        const demoVy = dt > 0 ? (py - prevPy) / dt : 0;
        holding = demoVy < -4;
        const MAX_PITCH = 0.70;
        const pitchTarget = Math.max(-MAX_PITCH, Math.min(MAX_PITCH, Math.atan2(demoVy, 110)));
        shipPitch += (pitchTarget - shipPitch) * Math.min(dt * 14, 1);
        stepShipRoll(dt, demoVy);
        maintainStalactites();
        approachTitleTick(dt);   // the title screen is the city (approach.js)
        const aTSpd = 110 * 0.18;
        for (const p of ambParts) {
            p.x -= aTSpd * p.par * dt;
            p.y += p.vy * dt;
            if (p.x < -4) p.x += W + 8;
            if (p.y < 0)  p.y = H;
            if (p.y > H)  p.y = 0;
        }
        return;
    }

    // Launch animation: ship rises from below and rotates to horizontal over 1.3s
    if (startRamp < 1) {
        startRamp = Math.min(startRamp + dt / START_RAMP_SEC, 1);
        const et  = startRamp * startRamp * (3 - 2 * startRamp); // smoothstep
        py        = lerp(H + PR * 4, H / 2, et);
        vy        = 0;
        // The ramp drives the ship, so a tap here is not a hop (it would fire at the ramp's end).
        if (tapBurstT > 0) { tapBurstT = 0; if (!holding) thrustOff(); }
        shipPitch = lerp(-Math.PI / 2, 0, et);
        // Exhaust particles firing downward (ship is pointing up)
        for (let i = 0; i < 3; i++) {
            const sp = (Math.random() - 0.5) * PR * 1.4;
            thrustParts.push({
                x: PX + sp,  y: py + PR * 0.85 + (Math.random() - 0.5) * PR * 0.4,
                vx: sp * 3.5 + (Math.random() - 0.5) * 25,  vy: 90 + Math.random() * 170,
                life: 0.6 + Math.random() * 0.3,  r: 1.0 + Math.random() * 2.4,
                h: 18 + Math.random() * 38,
            });
        }
        // Tunnel starts scrolling only in the last 15% of launch - unless the run opens with
        // the approach (approach.js), where the camera flies over the city under the launch
        // and scrollX stays 0 until the ship is in the cave.
        const lf = Math.max(0, (startRamp - 0.85) / 0.15);
        if (approachLeft > 0) approachStep(dt);
        else scrollX += scrollSpd() * lf * lf * dt;
        refreshWave();
        score = Math.floor(scrollX / 60) + bonusScore;
        // maintainBoulders too, for completeness with the main path below. A no-op in
        // practice (the ramp covers ~100 world-px and the first boulder sits at 5100,
        // far outside the spawn horizon), but leaving it out was only safe while
        // boulders started at 84000 -- don't reintroduce that coupling.
        maintainStalactites(); maintainCoins(); maintainMines(); maintainCannons(); maintainBoulders(); maintainPortals();
        return;
    }

    // Tap tutor (approach.js): plans the next tap and slows time while a due tap is late.
    // Everything below, physics and clocks alike, runs on the scaled step.
    dt = tutorStep(dt);

    // Physics
    // Gravity is withheld entirely until the player's first hold input of this run
    // (see hasHeldThisRun in state.js) -- otherwise a run that starts with holding
    // already false plummets from a centered launch into the tunnel wall in under a
    // second, with no obstacle to blame and no time to react. That grace expires on
    // its own past HOLD_GATE_MAX_SEC (constants.js) even with zero input, so a player
    // who never presses at all can't ride a risk-free straight glide indefinitely --
    // gravity engages exactly as if the gate had never existed.
    // A tutor run holding over the city keeps the gate shut until the first press (approach.js tutorWaiting).
    if (!hasHeldThisRun && idleHoldTimer > HOLD_GATE_MAX_SEC && !tutorWaiting()) hasHeldThisRun = true;
    // Trapezoidal integration: move by the AVERAGE of the old and new velocity, not by
    // the new one. `py += vy * dt` after the velocity update silently pretends the ship
    // spent the whole frame already at its end-of-frame speed, which overshoots by
    // 0.5*a*dt^2 every frame - an error that scales with FRAME LENGTH, so the ship flew
    // a measurably different trajectory on every refresh rate. Measured over 0.5s of
    // held thrust: 228px at 144Hz, 232px at 60Hz, 240px at 30Hz, against an exact
    // 225px; in real runs (decision rate pinned at 60Hz so only the physics varied)
    // that was a median of 118 at 144Hz vs 67 at 60Hz vs 41 at 30Hz. Everyone flies the
    // same daily cave into the same leaderboard, so that gap was bigger than anything
    // _FEEL_SCALE and the W cap exist to equalise. The average is exact for constant
    // acceleration, which this is between clamps, and costs one extra local.
    // A tap burst (constants.js TAP_BURST_SEC) that runs out inside this frame is split at
    // that instant, each part integrated on its own: rounding the end to a frame edge gave
    // every refresh rate a different hop height.
    const _burstPart = !holding && tapBurstT > 0 && tapBurstT < dt ? tapBurstT : 0;
    if (_burstPart > 0) { shipStep(true, _burstPart); shipStep(false, dt - _burstPart); }
    else shipStep(thrusting(), dt);
    if (tapBurstT > 0) {
        tapBurstT = Math.max(0, tapBurstT - dt);
        if (tapBurstT <= 0 && !holding) thrustOff();
    }
    // Idle-hold hint timer (draw.js IDLE_HINT_DELAY) -- only worth counting up before
    // the player's first press; irrelevant forever after, so don't bother once true.
    if (!hasHeldThisRun) idleHoldTimer += dt;

    // Approach over the city (approach.js): camera, soft bumps, pitch and trail only.
    // Returning here keeps every clock, hazard, score and ghost step at the cave's world-x 0.
    if (approachLeft > 0) { approachUpdate(dt); return; }

    // Gap bonus / slow / magnet decay
    // TOXIC trades faster gap-bonus decay for its 2x-per-coin buff (systems.js) --
    // has to keep collecting to hold the wider corridor, not just bank it once. Mastery
    // eases the decay rate back down (never fully to baseline -- see masteryLerp doc).
    //
    // Deep-run decay ramp: past the _prog2 plateau every corridor geometry knob is
    // frozen and gold coins are abundant (chicanes), so a maxed gapBonus used to sit
    // there permanently -- a maxed absolute bonus more than cancelled the whole
    // 0.34->0.163 narrowing, making the deep corridor effectively wider than a
    // beginner's and flattening the difficulty curve exactly where it should bite.
    // Scaling the DECAY up to 2.5x by score ~2400 means holding the bonus wide deep
    // needs a steady coin stream, and any lapse narrows the wall back toward its
    // frozen geometry. Inert until score 233 (_prog2 == 0).
    //
    // 12.0 note: this ramp used to be the ONLY thing pushing back on a maxed bonus
    // deep, because the magnitudes themselves were absolute px. They are now
    // fractions of the corridor (constants.js GAP_*_FRAC), so "a maxed gapBonus
    // cancels the whole 0.34->0.163 narrowing" is no longer possible by
    // construction, and this ramp is a second-order tightener on top of that rather
    // than the load-bearing fix. Its peak multiplier was re-measured against the new
    // scaling rather than inherited on faith - see DEEP_DECAY_PEAK.
    //
    // Re-validated 2026-09-11 and deliberately LEFT ALONE. This ramp never actually
    // got to do its job before, because chicane gold was pouring in at a measured
    // ~2/s deep and simply outran any decay rate. With that supply re-gated at the
    // source (systems.js CHICANE_GOLD_GAP_SEC) the ramp as written is exactly enough:
    // measured across 8 day-seeds at a 50/70% collection rate, the median free
    // channel at a stalactite now falls 9.3 -> 7.2 -> 6.6 -> 5.3 -> 3.9 -> 2.0 player
    // diameters across the score bands, against a flat ~6-7 before. A steeper ramp
    // (2.8x by score ~1180) was tried and rejected - it cancelled the coin bonus deep
    // almost entirely, which is the opposite failure to the one being fixed.
    const _deepDecay = lerp(1, DEEP_DECAY_PEAK, Math.min(_prog2 / 3, 1));
    // TOXIC's decay-rate drawback re-tuned down 2026-09-16 (ship audit: 1.6x measured
    // as a wash against its 2x-per-coin buff, since coin supply refills the bar faster
    // than decay drains it - see DEEP_DECAY_PEAK doc above). ELECTRIC's own decay now
    // also rides slowScrollFactor(): while its own slow-time buff is live the corridor
    // scrolls slower, so the bonus built up during it shouldn't bleed off at the same
    // real-time rate as everyone else's - ties the drawback fix to the buff itself
    // instead of adding an unrelated number. 1.0 (no slow active) is a no-op.
    gapBonus   = Math.max(0, gapBonus   - gapDecay() * _deepDecay
                 * (activeSkin === 4 ? masteryLerp(4, 1.3, 1.1) : 1.0)
                 * (activeSkin === 3 ? slowScrollFactor() : 1.0) * dt);
    // The cap tracks the corridor, so a bonus banked in a wide stretch has to give
    // ground as the corridor narrows under it. Continuous (the base curve moves
    // slowly) and gapBonusVisual's easing smooths whatever is left.
    gapBonus   = Math.min(gapBonus, gapBonusMax());
    // Opening flight: the ceiling closes to 0 at SAFE_START_WX (constants.js SAFE_GOLD_DRAIN_WX).
    if (scrollX < SAFE_START_WX) {
        gapBonus = Math.min(gapBonus, gapBonusMax() * Math.min(1, (SAFE_START_WX - scrollX) / SAFE_GOLD_DRAIN_WX));
    }
    // gapBonusVisual chases the instant-jump gapBonus target at a constant rate
    // instead of snapping to it (constants.js GAP_EASE_RATE doc) - this is the
    // value collision/rendering actually use, so the wall visibly widens rather
    // than teleporting.
    gapBonusVisual += Math.max(-GAP_EASE_RATE * dt, Math.min(GAP_EASE_RATE * dt, gapBonus - gapBonusVisual));
    const _slowWas = slowTime > 0, _magWas = magnetTime > 0;
    slowTime   = Math.max(0, slowTime   - dt);
    magnetTime = Math.max(0, magnetTime - dt);
    // Falling-edge only: the pickups turn these audio states ON from systems.js (so a
    // top-up mid-effect can't retrigger the ramp-in), and the frame the timer runs out
    // turns them back OFF here.
    if (_slowWas && slowTime <= 0)   bgmSetSlow(false);
    if (_magWas  && magnetTime <= 0) magnetLoopOff();

    // Warp portal ("Sog", constants.js "Warp portal" doc): warpTime counts down in
    // real seconds like slowTime/magnetTime above, not world-px - see the doc for
    // why that's safe here despite scrollX being the one thing every player's cave
    // has to agree on. warpWidenVisual chases its target through the exact same
    // GAP_EASE_RATE-style channel gapBonusVisual already uses (WARP_GAP_EASE_RATE
    // is just a faster rate, since the whole window is ~1.5s), so the corridor
    // widens/narrows smoothly instead of snapping either way.
    const _warpWas = warpTime > 0;
    warpTime = Math.max(0, warpTime - dt);
    if (_warpWas && warpTime <= 0) {
        warpLoopOff();
        bgmSetWarp(false);
        // Coming out of a warp drops the player back into full collision at
        // whatever speed/position the surge left them at, with the corridor still
        // easing back in from WARP_GAP_MULT-wide (warpWidenVisual above) - a real
        // hazard could already be uncomfortably close by the time hazards solidify
        // again. Same grace window HIT_INVULN_SEC already grants after a shield
        // absorb or a revive (constants.js doc, "a future rewarded continue reuses
        // the same timer" - this is that same reuse), not a new constant: clamp
        // instead of kill on the wall, pass harmlessly through everything else for
        // one HIT_INVULN_SEC. Math.max, not an overwrite, so this never SHORTENS a
        // grace window already running for an unrelated reason.
        invulnT = Math.max(invulnT, HIT_INVULN_SEC);
        // Release a blue coin banked during the warp (state.js slowPending, systems.js
        // blue branch), and re-arm the music for a slow that was ALREADY running when
        // the warp ended. The second half is a plain bug fix: bgmSetSlow and bgmSetWarp
        // both drive _bgmNode.playbackRate and each calls cancelScheduledValues first,
        // so the bgmSetWarp(false) above wipes a live sag and ramps back to 1.0 - the
        // game then genuinely slowed down for the remaining ~2.5-3.5s with the music at
        // normal speed, which is exactly what a player reported. Ordered after the
        // release so one bgmSetSlow call covers both cases.
        if (slowPending > 0) {
            slowTime    = Math.max(slowTime, slowPending);
            slowTimeMax = slowTime;
            slowPending = 0;
            slowFxPulseT = 0;
        }
        if (slowTime > 0) bgmSetSlow(true, slowTime);
    }
    {
        const warpTarget = warpTime > 0 ? _halfGap * (WARP_GAP_MULT - 1) : 0;
        warpWidenVisual += Math.max(-WARP_GAP_EASE_RATE * dt, Math.min(WARP_GAP_EASE_RATE * dt, warpTarget - warpWidenVisual));
    }

    // Frenzy, the star (constants.js FRENZY_* doc): its clock pauses in a warp, and a star
    // that filled inside one starts here, the first frame after the warp's end. Its end
    // grants HIT_INVULN_SEC like a warp's, for the same reason: collision solidifies
    // with a hazard possibly right on the ship.
    frenzyGrindT = Math.max(0, frenzyGrindT - dt);
    frenzyGrindTickT = Math.max(0, frenzyGrindTickT - dt);
    if (frenzyChargeT > 0) {
        const wasC = frenzyChargeT;
        frenzyChargeT = Math.max(0, frenzyChargeT - dt);
        // The charge tightens in the hand: a light tap at two thirds and one third left.
        for (const k of [2 / 3, 1 / 3]) if (wasC > FRENZY_CHARGE_SEC * k && frenzyChargeT <= FRENZY_CHARGE_SEC * k) frenzyHaptic('light');
        if (frenzyChargeT <= 0) { if (warpTime > 0) frenzyPending = true; else frenzyBegin(); }
    } else if (frenzyTime > 0) {
        frenzyLoopDuck(warpTime > 0);
        if (warpTime <= 0) {
            const was = frenzyTime;
            frenzyTime = Math.max(0, frenzyTime - dt);
            if (was > FRENZY_WARN_SEC && frenzyTime <= FRENZY_WARN_SEC) frenzyLoopWarn();
            // The star's pulse (constants.js FRENZY_HAPTIC_BEAT_SEC): quarters, 8ths in the warning.
            frenzyBeatT -= dt;
            if (frenzyTime > 0 && frenzyBeatT <= 0) {
                frenzyHaptic('light');
                frenzyBeatT += frenzyTime <= FRENZY_WARN_SEC ? FRENZY_HAPTIC_BEAT_SEC / 2 : FRENZY_HAPTIC_BEAT_SEC;
                if (frenzyBeatT <= 0) frenzyBeatT = FRENZY_HAPTIC_BEAT_SEC / 2;   // a long frame never machine-guns
            }
            if (frenzyTime <= 0) {
                frenzyHaptic('medium');
                invulnT = Math.max(invulnT, HIT_INVULN_SEC);
                frenzyLoopOff(); frenzyGrind(false);
                // The held play track comes back. After the baked star music it carries the running
                // slow glide itself (audio.js _musRateCarry); after the live generator it comes back
                // at rate 1 and a time bubble still running sags it again.
                if (bgmSetFrenzy(false) && slowTime > 0) bgmSetSlow(true, slowTime);
            }
        }
    } else if (frenzyPending || frenzyMeter >= frenzyCost) frenzyTryStart();

    // Scroll + score
    const prevPlayerWx = scrollX + PX;   // pre-advance world-x, for the portal x-crossing test below
    const spd = scrollSpd() * slowScrollFactor() * warpScrollFactor();
    scrollX += spd * dt;
    const playerWx = scrollX + PX;       // post-advance world-x, same test
    refreshWave();
    // Math.max(0, ...): bonusScore can now go negative (drain coin debits it, see
    // systems.js checkCoinCollection). The %-based drain math can't actually reach a
    // negative total, but clamp anyway so nothing downstream ever sees score < 0.
    score = Math.max(0, Math.floor(scrollX / 60) + bonusScore);

    // On fire: fires once, the frame live score first overtakes the bar it has to beat.
    // That bar is today's daily best, EXCEPT on the day's first run where dailyBest is
    // still 0 -- there it falls back to the all-time best so a strong first run of the
    // day still catches fire when it passes into record territory (the alternative,
    // `dailyBest > 0` alone, left the day's first run unable to ignite at all no matter
    // how far it flew). `_fireBar > 0` still guards the very first run a new player ever
    // starts, where both are 0 and `score > 0` would otherwise light this up at score 1.
    // (dailyRuns > 0 looks like the same gate but isn't: it's incremented in startPlay()
    // before the run's first frame, so it's already >=1 by the time this code runs at
    // all and never actually blocks anything.) Monotonic within a run (score only grows),
    // so no un-set path needed -- draw.js and the ember spawn below just read the flag
    // for the rest of the run.
    const _fireBar = dailyBest || best;
    if (!onFire && _fireBar > 0 && score > _fireBar) {
        onFire = true;
        onFireFlash = 1.0;
        pushNotif(PX + PR * 3, py - H * 0.07, 1.4, T.onFire, [255, 140, 30]);
        sfxOnFire();
        onFireLoopOn();
        window.webkit?.messageHandlers?.haptic?.postMessage('light');
        window.webkit?.messageHandlers?.gameCenter?.postMessage({ action: 'achievement', id: 'tunl_ach_on_fire' });
    }

    // New all-time record: fires once, the frame live score first overtakes the true
    // all-time best (`best`), same score-based comparison as onFire above -- not a
    // position check. Used to fire on physically passing bestSX (the previous best run's
    // death point) instead, but score already includes bonusScore (coin combos,
    // near-misses) on top of pure distance, so a coin-heavy run could overtake the old
    // best *score* well before reaching the old best's *distance* -- onFire and this beat
    // disagreeing on which happened "first" read as a bug (score-record reached, still
    // short of the line) rather than the two distinct signals they are. Merged onto score
    // per explicit request 2026-09-01: the game already only ever settles records by
    // score (death screen, daily best, all-time best), so the in-flight beat should too.
    // Distinct from onFire (daily best): onFire has usually already fired earlier in the
    // run, but on the day's first run it is suppressed entirely, so this is the only
    // in-flight marker there.
    if (!pbPassed && best > 0 && score > best) {
        pbPassed = true;
        pbFlash = 1.0;
        pushNotif(PX + PR * 3, py - H * 0.12, 1.4, T.pbPassed, [255, 210, 50]);
        sfxPbPassed();
        window.webkit?.messageHandlers?.haptic?.postMessage('light');
        window.webkit?.messageHandlers?.gameCenter?.postMessage({ action: 'achievement', id: 'tunl_ach_new_legend' });
    }

    // (The coin-cadence clocks that used to be ticked here are gone: they are world-x
    // cursors now, advanced in makeCoin() itself - see state.js nextPoisonWx.)

    // Flight-duration achievements (constants.js FLIGHT_ACHIEVEMENTS doc): a plain
    // forward walk, since flightClock only ever increases within a run.
    flightClock += dt;
    while (flightAchIdx < FLIGHT_ACHIEVEMENTS.length && flightClock >= FLIGHT_ACHIEVEMENTS[flightAchIdx].at) {
        window.webkit?.messageHandlers?.gameCenter?.postMessage({ action: 'achievement', id: FLIGHT_ACHIEVEMENTS[flightAchIdx].id });
        flightAchIdx++;
    }

    // ── Ghost (constants.js GHOST_STEP) ──────────────────────────────
    // Record this run, and replay today's best alongside it. Both are indexed by
    // scrollX rather than elapsed time so the ghost stays locked to the corridor even
    // though a blue coin can halve the scroll speed for 4 seconds -- indexing by time
    // would desync the ghost from the tunnel the moment either run used slow-time.
    {
        const gi = Math.floor(scrollX / GHOST_STEP);
        if (gi < GHOST_MAX_SAMPLES) {
            const q = Math.max(0, Math.min(255, Math.round(py / H * 255)));
            // while, not if: a big dt (or a slow frame) can skip an index outright, and
            // the array index has to stay equal to scrollX/GHOST_STEP or playback drifts.
            while (ghostTrack.length <= gi) ghostTrack.push(q);
        }
        if (ghostPlay && ghostPlay.length > 1) {
            const gp  = scrollX / GHOST_STEP;
            const gi0 = Math.floor(gp);
            if (gi0 < ghostPlay.length - 1) {
                const f  = gp - gi0;
                const y0 = ghostPlay[gi0] / 255 * H, y1 = ghostPlay[gi0 + 1] / 255 * H;
                ghostY = y0 + (y1 - y0) * f;
                // The live ship pitches by atan2(vy, scrollSpd()) -- which is just the
                // arctangent of dy/dx -- so the recorded track's slope gives the ghost
                // the same angle without needing vy stored. Same MAX_PITCH cap as the
                // player (see the ship-pitch block below).
                ghostPitch = Math.max(-0.70, Math.min(0.70, Math.atan((y1 - y0) / GHOST_STEP)));
            } else {
                // Player has outlasted today's best run. Fire once, then stop drawing --
                // this is the payoff the whole feature exists for, so it gets a notif and
                // a sound rather than the ghost just quietly vanishing.
                ghostY = null;
                if (!ghostPassed) {
                    ghostPassed = true;
                    pushNotif(PX + PR * 3, py - H * 0.07, 1.4, T.ghostPassed, [150, 200, 255]);
                    sfxCombo(4);
                    window.webkit?.messageHandlers?.haptic?.postMessage('light');
                    window.webkit?.messageHandlers?.gameCenter?.postMessage({ action: 'achievement', id: 'tunl_ach_ghost_hunter' });
                }
            }
        }
    }

    // On a player's first few runs, say it out loud as the ship enters the tunnel: the walls
    // are lethal from the first metre (no soft walls since 2026-09-19, the hull scratches
    // cover the first mistakes). Veterans know, so it stays quiet for them. It waits for the
    // world banner to fold away (levelIntroT): the notif rises from above the ship straight
    // through the banner's planet line, which is still up when the cave arrives (2026-09-29).
    if (totalRuns <= WALLS_LIVE_HINT_RUNS && !wallsLiveShown && scrollX > 0 && levelIntroT <= 0) {
        wallsLiveShown = true;
        pushNotif(PX + PR * 3, py - H * 0.10, 1.8, T.wallsLive, [255, 120, 70]);
        window.webkit?.messageHandlers?.haptic?.postMessage('medium');
    }
    // The hull row's first-contact tag (constants.js HUD_TAG_* doc) at the same moment: from
    // here a wall costs a plate. Counted on its own, so a player past WALLS_LIVE_HINT_RUNS
    // who never had the tag still gets it.
    if (!hudTags.hull && scrollX > 0 && levelIntroT <= 0 && HULL_SCRATCHES > 0) {
        hudTag('hull', `${T.hull} · ${T.hudLeft.replace('{n}', hullScratches)}`);
    }

    // Flight plan: announce each new sector from sector 2 on (sector 1 already has the
    // walls-live hint). Keyed to the player's world-x, so it fires at the same spot for
    // everyone - it is the sector boundary, not a score.
    {
        const sec = sectorAt(scrollX + PX);
        if (sec > lastSectorShown) {
            lastSectorShown = sec;
            // A sector motif (world.js SECTOR_MOTIFS) is named with it: "SECTOR 6 · MINEFIELD".
            const motif = sectorMotif(sec);
            pushNotif(PX + PR * 3, py - H * 0.12, motif.name ? 2.2 : 1.6,
                motif.name ? `${T.sector} ${sec} · ${T[motif.name]}` : `${T.sector} ${sec}`, [170, 150, 255]);
            bgmSetSector(sec);   // intensity step: audio.js "Music follows the flight plan"
        }
    }

    // Milestone check
    if (score >= milestoneNext) {
        triggerMilestone(milestoneNext);
        milestoneNext += milestoneStep(milestoneNext);
    }

    // Skill achievements (constants.js doc comments above each _ACH_ const): all three
    // are live/per-frame checks with a one-shot guard, since their conditions (score
    // rising, flightClock rising) would otherwise stay true and re-fire every frame.
    if (!sprintAchFired && score >= SPRINT_ACH_SCORE && flightClock <= SPRINT_ACH_MAX_SEC) {
        sprintAchFired = true;
        window.webkit?.messageHandlers?.gameCenter?.postMessage({ action: 'achievement', id: SPRINT_ACH_ID });
    }
    if (!noHitAchFired && score >= NO_HIT_ACH_SCORE && runHitCount === 0) {
        noHitAchFired = true;
        window.webkit?.messageHandlers?.gameCenter?.postMessage({ action: 'achievement', id: NO_HIT_ACH_ID });
    }
    if (!noBonusAchFired && score >= NO_BONUS_ACH_SCORE && runCoinsByType.gold === 0) {
        noBonusAchFired = true;
        window.webkit?.messageHandlers?.gameCenter?.postMessage({ action: 'achievement', id: NO_BONUS_ACH_ID });
    }

    // Near-miss bonus (wall proximity)
    nearMissTimer = Math.max(0, nearMissTimer - dt);
    if (nearMissTimer <= 0) {
        const nmB = boundsAt(scrollX + PX);
        const nmC = Math.min(py - PR - nmB.top, nmB.bot - (py + PR));
        if (nmC >= 0 && nmC < PR * nearMissWindowPR()) {
            bonusScore++;
            hudBump = 1;   // no spark to wait for: the score swallows the point at once
            nearMissTimer = 1.5;
            runNearMisses++;
            pushNotif(PX + W*0.07, py - H*0.05, 1.0, T.notifClose, [255,160,60]);
            sfxNearMiss();
        }
    }
    grazeChainT = Math.max(0, grazeChainT - dt);
    if (grazeChainT <= 0) grazeChain = 0;

    // Coin combo timer decay
    coinComboTimer = Math.max(0, coinComboTimer - dt);
    if (coinComboTimer <= 0) coinCombo = 0;

    // HUD coin sparks (constants.js HUD_SPARK_*): an arrival triggers the score's pulse.
    for (let i = hudSparks.length - 1; i >= 0; i--) {
        hudSparks[i].t += dt;
        if (hudSparks[i].t >= HUD_SPARK_SEC) { hudSparks.splice(i, 1); hudBump = 1; }
    }
    hudBump = Math.max(0, hudBump - dt / HUD_BUMP_SEC);
    // Energy console (draw.js drawEnergyConsole): lane sparks fly as long as score sparks.
    for (let i = hudLaneSparks.length - 1; i >= 0; i--) {
        hudLaneSparks[i].t += dt;
        if (hudLaneSparks[i].t >= HUD_SPARK_SEC) hudLaneSparks.splice(i, 1);
    }
    while (hudAmmoEjects.length && gtime - hudAmmoEjects[0].t > 0.5) hudAmmoEjects.shift();

    // Milestone flash decay
    milestoneFlash = Math.max(0, milestoneFlash - dt * 1.6);

    // On-fire ignition pop decay -- faster than milestoneFlash, a single quick punch
    // rather than a lingering banner (onFire itself, not this, carries the rest of the run).
    onFireFlash = Math.max(0, onFireFlash - dt * 3.0);

    // PB-crossing pop decay -- same shape as onFireFlash, a single quick gold ring.
    pbFlash = Math.max(0, pbFlash - dt * 3.0);

    // Per-skin effects - only spawn while holding, clear timer when released
    if (phase === 'play') {
        if (thrusting()) {
            skinFxT += dt;
            // AMBER (1): small embers from engine
            if (activeSkin === 1 && Math.random() < dt * 4) {
                skinFx.push({ t: 0, x: PX - PR*(0.5+Math.random()*0.5), y: py+(Math.random()-0.5)*PR*0.8,
                              vx: -(10+Math.random()*30), vy: -(8+Math.random()*20), life: 1, r: 0.7+Math.random()*1.1 });
            }
            // CRIMSON (2): small shockwave ring every ~0.45s
            if (activeSkin === 2 && skinFxT > 0.45) {
                skinFxT = 0;
                skinFx.push({ t: 1, x: PX, y: py, r: PR * 0.8, life: 1 });
            }
            // ELECTRIC (3): short crackle bolt every ~0.10s
            if (activeSkin === 3 && skinFxT > 0.10) {
                skinFxT = 0;
                skinFx.push({ t: 2, life: 1, s0: Math.random(), s1: Math.random(), s2: Math.random(), s3: Math.random() });
            }
            // TOXIC (4): small drips from belly
            if (activeSkin === 4 && Math.random() < dt * 3) {
                skinFx.push({ t: 3, x: PX+(Math.random()-0.5)*PR*1.0, y: py+PR*0.4,
                              vx: (Math.random()-0.5)*10, vy: 40+Math.random()*55, life: 1, r: 1.0+Math.random()*1.2 });
            }
            // VOID (5): dark motes drawn inward from a ring, opposite of AMBER's outward embers
            if (activeSkin === 5 && Math.random() < dt * 5) {
                const ang = Math.random() * Math.PI * 2;
                skinFx.push({ t: 4, ang, dist: PR * (2.2 + Math.random()*0.8), life: 1 });
            }
            // NOVA (6): brief radial starburst every ~0.6s
            if (activeSkin === 6 && skinFxT > 0.6) {
                skinFxT = 0;
                skinFx.push({ t: 5, life: 1, seed: Math.random() });
            }
            // SOLARIS (7): solar sparks streaming from the nose
            if (activeSkin === 7 && Math.random() < dt * 7) {
                skinFx.push({ t: 6, x: PX + PR*(0.65 + Math.random()*0.45),
                               y: py + (Math.random()-0.5)*PR*0.7,
                               vx: PR*(3 + Math.random()*4), vy: (Math.random()-0.5)*PR*2,
                               r: 1.0 + Math.random()*0.8, life: 1 });
            }
        } else {
            skinFxT = 0;
        }
        // Advance existing particles
        for (let i = skinFx.length-1; i >= 0; i--) {
            const f = skinFx[i];
            const decay = f.t === 1 ? 3.5 : f.t === 2 ? 14 : f.t === 5 ? 4.5 : 2.8;
            f.life -= vdt * decay;
            if (f.t === 0) { f.x += f.vx*vdt; f.y += f.vy*vdt; f.vy += 30*vdt; }
            if (f.t === 1) { f.r  += PR * 6 * vdt; }
            if (f.t === 3) { f.x += f.vx*vdt; f.y += f.vy*vdt; }
            if (f.t === 4) { f.dist = Math.max(0, f.dist - PR * 3.2 * vdt); }
            if (f.t === 6) { f.x += f.vx*vdt; f.y += f.vy*vdt; }
            if (f.life <= 0) skinFx.splice(i, 1);
        }
    }

    // Ship pitch - velocity vector angle, capped at ~40 deg, smoothed
    {
        const MAX_PITCH = 0.70;
        const target = phase === 'play'
            ? Math.max(-MAX_PITCH, Math.min(MAX_PITCH, Math.atan2(vy, scrollSpd())))
            : 0;
        shipPitch += (target - shipPitch) * Math.min(dt * 14, 1);
        stepShipRoll(dt, phase === 'play' ? vy : 0);
    }

    // Trail
    trailY.push(py);
    if (trailY.length > 10) trailY.shift();

    // Maintain lists
    maintainStalactites();
    updateFallingStals(dt);   // detach + drop + shatter flagged stalactites
    maintainCoins();
    maintainMines();
    maintainCannons();
    maintainBoulders();
    maintainPortals();

    // Fade coins that are blocked by a stalactite or have scrolled off the left edge
    for (const arr of [coins, chicaneCoins]) for (const coin of arr) {
        if (coin.collected || coin.fade <= 0) continue;
        const csx = coin.wx - scrollX;
        if (csx < 0) {
            coin.fade = Math.max(0, coin.fade - dt * 8);
        }
        // Poison coins visibly ooze while they sit in the corridor -- a continuous
        // cue (not just color/shape, see draw.js) that this one is actively
        // dangerous, not a static decoration like every legitimate coin.
        if (coin.type === 'poison' && csx > -40 && csx < W + 40 && Math.random() < dt * 2.5) {
            parts.push({ x: csx, y: coin.y + COIN_R * 0.6, vx: (Math.random()-0.5)*8, vy: 30+Math.random()*35,
                         life: 0.6+Math.random()*0.3, r: 1.0+Math.random()*1.6, h: 95+Math.random()*20 });
        }
        // Drain coins shed dark wine motes that fall and drift inward -- same "this
        // one is a live hazard" tell as poison's ooze, its own colour (h ~ -10 wraps
        // to deep red) and inward pull so it doesn't just read as more poison.
        if (coin.type === 'drain' && csx > -40 && csx < W + 40 && Math.random() < dt * 2.2) {
            parts.push({ x: csx + (Math.random()-0.5)*COIN_R*1.4, y: coin.y - COIN_R*0.4,
                         vx: (csx < PX ? 12 : -12) + (Math.random()-0.5)*10, vy: 18+Math.random()*26,
                         life: 0.5+Math.random()*0.35, r: 1.0+Math.random()*1.5, h: 348+Math.random()*16 });
        }
    }

    // Wall + stalactite collision. CRIMSON has a slimmer hitbox (its buff); AMBER
    // trades a slightly larger one away for its bigger coin-collection radius. Mastery
    // pushes CRIMSON's slimmer further and eases AMBER's back toward neutral.
    // Re-tuned 2026-09-16 (ship audit): AMBER's coin-reach buff scaled far harder than
    // its hitbox drawback (measured +17-40% score at every tier vs. PEARL - the
    // cheapest ship was strictly the best one), and CRIMSON/SOLARIS's slim/wide
    // hitboxes were too small to matter until mastery 3 healed them. See constants.js
    // SKINS doc + skinPerkValue for the matching perk-text numbers.
    const cPR = activeSkin === 2 ? PR * masteryLerp(2, 0.78, 0.72)
              : activeSkin === 1 ? PR * masteryLerp(1, 1.10, 1.06)
              : activeSkin === 7 ? PR * masteryLerp(7, 1.06, 1.03)
              : PR;
    for (const dx of [-cPR * 0.7, 0, cPR * 0.7]) {
        const b = boundsAt(scrollX + PX + dx);
        if (py - cPR < b.top || py + cPR > b.bot) {
            // Mid-grace-window OR mid-warp: the wall is solid geometry, not a hazard,
            // so simply skipping the check (like stalactites/mines below) would let
            // the ship drift into the rock for the rest of the window. Clamp back
            // inside instead. Warp shares this rather than getting its own dedicated
            // safety margin because the warp's own faster corridor drift can in
            // theory outrun MAX_VY for a moment at the wave's peak slope (constants.js
            // WARP_GAP_MULT doc) - the clamp is what actually guarantees "the reward
            // never kills you," the widened corridor is just breathing room on top.
            if (invulnT > 0 || warpTime > 0 || wallGraceT > 0 || frenzyTime > 0) {
                // A star grinds along the rock: sparks where hull meets wall (constants.js FRENZY_* doc).
                if (frenzyTime > 0 && Math.random() < 0.7) burst(PX + dx, py - cPR < b.top ? b.top : b.bot, 2, 30, 55);
                frenzyGrindT = frenzyTime > 0 ? 0.08 : 0;
                if (frenzyTime > 0 && frenzyGrindTickT <= 0) { frenzyHaptic('light'); frenzyGrindTickT = FRENZY_GRIND_TICK_SEC; }
                clampShipToWall(b.top, b.bot, cPR); break;
            }
            // Flight plan: wall mistakes cost a scratch, not the run (constants.js HULL_SCRATCHES).
            // A shield goes first (die() spends it), the hull only scratches once it is gone.
            if (hullScratches > 0 && shieldCount === 0) { hullScratch(b.top, b.bot, cPR); break; }
            deathCause = (py - cPR < b.top) ? 'wallTop' : 'wallBot'; deathWhat = 'wall';
            markDeathHit(PX + dx, (py - cPR < b.top) ? b.top : b.bot, cPR);
            if (die()) return;
            break;
        }
    }
    if (py - cPR < 0 || py + cPR > H) {
        if (invulnT > 0 || warpTime > 0 || wallGraceT > 0 || frenzyTime > 0) clampShipToWall(0, H, cPR);
        else if (hullScratches > 0 && shieldCount === 0) hullScratch(0, H, cPR);
        else {
            deathCause = (py - cPR < 0) ? 'wallTop' : 'wallBot'; deathWhat = 'edge';
            markDeathHit(PX, (py - cPR < 0) ? 0 : H, cPR);
            if (die()) return;
        }
    }
    // Stalactites/mines/boulders/cannon shots all phase through harmlessly while a
    // warp is live (constants.js "Warp portal" doc) - same convention HIT_INVULN_SEC
    // already uses for a shield-absorbed hit (solid terrain still blocks above,
    // hazards just don't hurt you). Skipped outright rather than passed through
    // die()'s shield-absorb branch, since none of them should be destroyed or
    // trigger the "blocked" feedback either - the player never touched them.
    const gzR = cPR + PR * GRAZE_HAZARD_PR * nearMissWindowPR() / 2.0;   // constants.js GRAZE_*
    if (warpTime <= 0) for (const s of stalactites) {
        if (s.dying) continue;
        if (stalHit(s, cPR)) {
            if (frenzyTime > 0) {   // the star shatters it (constants.js FRENZY_* doc)
                s.dying = true; s.fade = 1.0;
                const sb = boundsAt(s.wx), sx = s.wx - scrollX;
                const tipY = s.isTop ? sb.top + s.length + stalFallY(s) : sb.bot - s.length;
                burstStalCrack(sx, tipY, crystalShardHue());
                if (CRYSTAL_STALS) burstCrystalShards(PX, py, crystalShardHue(), 16);
                (CRYSTAL_STALS ? sfxCrystalCrack : sfxStalCrack)(sx);
                frenzySmash('stal', PX, py);
                continue;
            }
            s.gz = 2;
            deathCause = s.isTop ? 'wallTop' : 'wallBot'; deathWhat = 'stal';
            const sb = boundsAt(s.wx), sfy = stalFallY(s);
            markDeathHit(s.wx - scrollX, s.isTop ? sb.top + s.length + sfy : sb.bot - s.length, s.width);
            if (die()) {
                // Flying into a crystal is by far the most common way a player
                // touches one, and until 16.0 it was the one contact that did not
                // shatter: the bullet, the bomb-clear behind a shield and the
                // break-off all threw shards, the fatal hit threw only dust. They
                // land in the death freeze frame, exactly where drawDeathFreeze()'s
                // reticle is contracting, and the world is frozen there, so they
                // hang as a starburst instead of animating - which reads better
                // than motion would. No sound: sfxDie owns frame 0 and is 8 dB
                // louder than the crack, which would just be masked.
                if (CRYSTAL_STALS) burstCrystalShards(PX, py, crystalShardHue(), 22);
                return;
            }
            break;
        }
        if (frenzyTime <= 0) trackGraze(s, stalHit(s, gzR));
    }

    // Warp portal ring: an x-crossing test (constants.js "Warp portal" doc), not a
    // circle-overlap test - a fast-scrolling frame can jump the player's world-x
    // past a thin ring in a single step (same reasoning FALL_LEAD's landed-spike
    // check and the cannon fire-lead already rely on), and that risk only grows
    // once warpScrollFactor() itself can be live.
    //
    // The tolerance is the ring's OWN DRAWN RADIUS (2026-09-12, was a flat PR*3.2).
    // PR*3.2 is 55px at the W cap while the ring draws at halfGap*PORTAL_R_FRAC =
    // ~39px deep, so the window was wider than the picture: you could take a warp
    // while visibly outside the ring, and `accuracy` below measured off a phantom
    // circle rather than the one on screen - a rim graze still scored ~0.7. Keying
    // it to p.r makes the hit window exactly the drawn ring and makes the accuracy
    // gradient span it honestly. Deliberately NOT a balance change: the ring's own
    // placement jitter is capped at 0.25*halfGap (systems.js _makePortalAt) against
    // a 0.40*halfGap radius, so a player on the corridor centreline still clears
    // every ring either way - forcing a real aim would need a smaller ring plus a
    // much wider jitter, which is a look-and-feel redesign for a playtest, not an
    // audit fix. Floored at PR*1.6 so the window can never be tighter than a fair
    // shot on a short screen (a no-op at every shipped H, where p.r already exceeds
    // it - a safety net, not the active value).
    for (const p of portals) {
        if (p.used || p.wx <= prevPlayerWx || p.wx > playerWx) continue;
        const portalHitTol = Math.max(p.r, PR * 1.6);
        const offCentre = Math.abs(py - p.y);
        if (offCentre < portalHitTol) {
            p.used = true;
            // Reward threading the middle: a dead-centre flythrough (offCentre 0)
            // gets the full-length warp, a graze along the tolerance's edge gets
            // the shortest one (systems.js triggerWarp() doc) - flying the ring
            // well is worth more than just clipping it.
            triggerWarp(1 - offCentre / portalHitTol);
        }
        break; // at most one portal wx per frame in practice; keeps this O(1) typical
    }
    // A used ring fades out over ~0.5s (draw.js) rather than vanishing outright, so
    // the moment reads as "consumed". maintainPortals() (systems.js) culls it once
    // usedFade reaches 0, same pattern as a coin's own fade-then-cull.
    for (const p of portals) { if (p.used) p.usedFade = Math.max(0, p.usedFade - dt * 2); }

    // Mine collision (same trade-off hitbox as walls/stalactites above)
    const mineHitR2 = (cPR + MINE_R) * (cPR + MINE_R);
    const mineGzR2  = (gzR + MINE_R) * (gzR + MINE_R);
    if (warpTime <= 0) for (let mi = 0; mi < mines.length; mi++) {
        const m  = mines[mi];
        const sx = m.wx - scrollX;
        if (sx < -80 || sx > W + 80) continue;
        const my = m.baseY + m.bobAmp * Math.sin(gtime * 1.8 + m.phase);
        const dx = PX - sx, dy = py - my;
        if (dx*dx + dy*dy < mineHitR2) {
            if (frenzyTime > 0) {   // the star sets it off harmlessly
                mines.splice(mi, 1); mi--;
                burst(sx, my);
                sfxMineExplode(sx, FRENZY_MINE_GAIN);
                frenzySmash('mine', sx, my);
                continue;
            }
            deathCause = 'open'; deathWhat = 'mine';
            markDeathHit(sx, my, MINE_R);
            // The mine detonates whatever happens next (death, shield, grace window), so
            // it gets the same boom as a shot-down mine, layered under die()'s own cue.
            sfxMineExplode(sx);
            if (die()) return;
            // Shield absorbed - destroy the mine so it can't immediately re-hit
            mines.splice(mi, 1);
            shake += 12;
            burst(sx, my);
            pushNotif(sx, my - H*0.06, 1.1, T.blocked, [255, 90, 40]);
            window.webkit?.messageHandlers?.haptic?.postMessage('heavy');
            break;
        }
        if (frenzyTime <= 0) trackGraze(m, dx*dx + dy*dy < mineGzR2);
    }

    // Boulder collision (circle vs the island outline, systems.js boulderHit - same
    // trade-off hitbox + shield-absorb as a mine).
    if (warpTime <= 0) for (let bi = 0; bi < boulders.length; bi++) {
        const bo = boulders[bi];
        const sx = bo.wx - scrollX;
        if (sx < -bo.hl - 40 || sx > W + bo.hl + 40) continue;
        const dx = PX - sx, dy = py - bo.y;
        if (boulderHit(bo, dx, dy, cPR)) {
            if (frenzyTime > 0) {   // the star breaks the island, the laser's burst
                boulders.splice(bi, 1); bi--;
                burstBoulder(bo);
                sfxBoulderBurst(sx);
                frenzySmash('boulder', sx, bo.y);
                continue;
            }
            bo.gz = 2;
            deathCause = 'open'; deathWhat = 'boulder';
            markDeathHit(Math.max(sx - bo.hl, Math.min(sx + bo.hl, PX)), bo.y, bo.r);
            if (die()) return;
            // Shield absorbed - shove the ship clear of the rock, out over whichever
            // face of the island is closer, so it can't re-hit.
            const span = boulderSpan(bo, dx - cPR, dx + cPR);
            const upY = bo.y - span.up - cPR - 2, dnY = bo.y + span.dn + cPR + 2;
            py = (py - upY) < (dnY - py) ? upY : dnY;
            vy = 0;
            shake += 12;
            burst(sx, bo.y);
            pushNotif(sx, bo.y - H*0.06, 1.1, T.blocked, [255, 90, 40]);
            window.webkit?.messageHandlers?.haptic?.postMessage('heavy');
            break;
        }
        if (frenzyTime <= 0) trackGraze(bo, boulderHit(bo, dx, dy, gzR));
        // "Boulder Meister" (constants.js BOULDER_MEISTER_TARGET/ID doc): the first
        // frame this boulder's screen-x reaches the player's fixed PX without a
        // collision above having fired, credit a clean pass if it was the narrow side -
        // same x-crossing idiom the warp portal ring uses.
        if (!bo.scored && sx <= PX) {
            bo.scored = true;
            if ((py < bo.y) === bo.narrowTop) {
                runBoulderNarrowPasses++;
                if (runBoulderNarrowPasses === BOULDER_MEISTER_TARGET) {
                    window.webkit?.messageHandlers?.gameCenter?.postMessage({ action: 'achievement', id: BOULDER_MEISTER_ID });
                }
            }
        }
    }

    // Cannon shot collision (same trade-off hitbox as walls/mines above). Firing +
    // movement live in updateCannonShots below, called after this so a shot that
    // fires this frame can't also hit the player on the same frame it spawns.
    const cannonHitR2 = (cPR + CANNON_SHOT_R) * (cPR + CANNON_SHOT_R);
    const cannonGzR2  = (gzR + CANNON_SHOT_R) * (gzR + CANNON_SHOT_R);
    if (warpTime <= 0) for (let ci = 0; ci < cannonShots.length; ci++) {
        const s  = cannonShots[ci];
        const sx = s.wx - scrollX;
        if (sx < -100 || sx > W + 100) continue;
        const dx = PX - sx, dy = py - s.y;
        if (dx*dx + dy*dy < cannonHitR2) {
            if (frenzyTime > 0) {   // the star swats the shell
                cannonShots.splice(ci, 1); ci--;
                burst(sx, s.y);
                sfxRockHit(sx);
                frenzySmash('shot', sx, s.y);
                continue;
            }
            deathCause = 'open'; deathWhat = 'shot';
            markDeathHit(sx, s.y, CANNON_SHOT_R);
            if (die()) return;
            // Shield absorbed - destroy the shot so it can't immediately re-hit
            cannonShots.splice(ci, 1);
            shake += 10;
            burst(sx, s.y);
            pushNotif(sx, s.y - H*0.06, 1.1, T.blocked, [255, 90, 40]);
            window.webkit?.messageHandlers?.haptic?.postMessage('heavy');
            break;
        }
        if (frenzyTime <= 0) trackGraze(s, dx*dx + dy*dy < cannonGzR2);
    }

    // Magnet: pull visible uncollected coins toward the player. The two hazard coins
    // (poison, drain) are exempt -- they're hazards, not pickups, and magnet is a
    // reward the player earned; pulling one in would turn a power-up into a trap the
    // instant one's on screen, punishing exactly the players who worked for the buff.
    if (magnetTime > 0) {
        const playerWx = scrollX + PX;
        const pullSpeed = W * 1.4;
        for (const arr of [coins, chicaneCoins]) for (const coin of arr) {
            if (coin.collected || coin.fade <= 0 || coin.type === 'poison' || coin.type === 'drain') continue;
            const csx = coin.wx - scrollX;
            if (csx < -20 || csx > W + 60) continue;
            const dx = playerWx - coin.wx, dy = py - coin.y;
            const dist = Math.sqrt(dx*dx + dy*dy);
            if (dist > 1) {
                const move = Math.min(pullSpeed * dt, dist);
                coin.wx += (dx / dist) * move;
                coin.y  += (dy / dist) * move;
            }
        }
    }

    frenzyGrind(frenzyGrindT > 0 && frenzyTime > 0);   // the star's grind sound follows the sparks

    // Coin collection
    checkCoinCollection();

    // Bullets
    updateBullets(dt);
    // Laser beam (constants.js LASER_* doc), after the bullets so both see the same hazards
    updateLaser(dt);
    // Repair kits the bullets just dropped (constants.js REPAIR_KIT_PTS doc)
    updateRepairKits(dt);
    emitHullSmoke(dt);

    // Cannons: trigger any that the player has now closed within range of, and
    // advance every shot already in flight
    updateCannonShots(dt);

    shake         = Math.max(0, shake         - dt * 30);
    shieldFlash   = Math.max(0, shieldFlash   - dt * 5);
    flashA        = Math.max(0, flashA        - dt * 5);
    invulnT       = Math.max(0, invulnT       - dt);
    wallGraceT    = Math.max(0, wallGraceT    - dt);

    // Ambient motes drift at ~18% of play scroll speed (parallax)
    const aSpd = spd * 0.18;
    for (const p of ambParts) {
        p.x -= aSpd * p.par * dt;
        p.y += p.vy * dt;
        if (p.x < -4) p.x += W + 8;
        if (p.y < 0)  p.y = H;
        if (p.y > H)  p.y = 0;
    }
}

// Records where the fatal hit landed so draw.js's DEATH_REPLAY_SEC freeze frame can
// ring it (constants.js DEATH_REPLAY_SEC doc). Called at the same sites that already set
// deathCause, and like deathCause it also fires on hits a shield or invulnT absorbs --
// harmless, since it is only ever read once phase is 'dead'. The radius is the KILLER's
// size, not the ship's, so the ring reads as "this is what got you" rather than as a
// second ship outline; for a wall hit there is no object, so the ship radius is passed.
// Hull (constants.js HULL_SCRATCHES): a lethal-wall contact while scratches remain and no
// shield is up (a shield is spent first), at any depth. Clamp and bounce, plus WALL_GRACE_SEC in which only the wall is harmless, so
// the ship cannot scrape the same wall twice in a row - hazards stay lethal (no invulnT,
// no blink). It counts as a hit for the No-Hit achievement like every other absorbed collision.
function hullScratch(top, bot, r) {
    hullScratches--;
    runScrapes++;
    markRunSector(runHitSectors);
    hudHullHitT = gtime;   // the HUD plate breaks (draw.js drawEnergyConsole)
    runHitCount++;
    wallGraceT = WALL_GRACE_SEC;
    const hitTop = py - r < top;
    py = Math.max(top + r, Math.min(bot - r, py));
    if (hitTop ? vy < 0 : vy > 0) vy = -vy * 0.35;
    burst(PX, hitTop ? top : bot, 22);
    shake = Math.max(shake, 8);
    // What is left, said where the eye is (HUD legibility concept B, 2026-10-11).
    pushNotif(PX + PR * 3, py - H * 0.08, 1.3, `${T.notifScratch} · ${T.hudLeft.replace('{n}', hullScratches)}`, [255, 170, 90]);
    hudTag('hull', `${T.hull} · ${T.hudLeft.replace('{n}', hullScratches)}`);
    if (hullScratches === 0) hudTag('hull0', T.hudLastWall, '', 0.3);
    sfxHullScratch();
    window.webkit?.messageHandlers?.haptic?.postMessage('medium');
}

// Holds the ship inside [top + r, bot - r] where the wall is solid rather than lethal
// (grace windows, warp, frenzy, the approach's mouth) and drops the part of vy that
// points into the wall it rests on. Clamping py alone let vy keep integrating to MAX_VY
// while pinned, so leaving the floor first had to burn off MAX_VY / (THRUST - GRAVITY)
// of stored fall speed (and the ceiling MAX_VY / GRAVITY) with the ship stuck in place.
function clampShipToWall(top, bot, r) {
    const y = Math.max(top + r, Math.min(bot - r, py));
    if (y > py && vy < 0) vy = 0;
    if (y < py && vy > 0) vy = 0;
    py = y;
}

function markDeathHit(x, y, r) {
    deathHitX = x; deathHitY = y; deathHitR = Math.max(r, PR * 0.9);
}

// The ship's near-miss window in ship radii, shared by the wall near-miss and the hazard
// graze zone. VOID trades a smaller window for its extra shield capacity (systems.js) -
// it tanks hits instead of skimming past them for bonus. Mastery eases the window
// toward, but deliberately never all the way to, the 2.0x baseline (see the "never
// fully erase the drawback" doc above SKINS in constants.js).
function nearMissWindowPR() {
    return activeSkin === 5 ? masteryLerp(5, 1.5, 1.8)
         : activeSkin === 7 ? masteryLerp(7, 4.0, 5.0)
         : 2.0;
}

// Hazard graze tracking (constants.js GRAZE_* doc). `o.gz`: 0 never inside the zone,
// 1 inside it, 2 settled (paid, or touched for real). `inZone` is the hazard's own hit
// test run with the widened radius; call only when the real hit test came back false.
function trackGraze(o, inZone) {
    if (inZone) { if (!o.gz) o.gz = 1; return; }
    if (o.gz !== 1) return;
    o.gz = 2;
    grazeChain = grazeChainT > 0 ? Math.min(grazeChain + 1, GRAZE_CHAIN_MAX) : 1;
    grazeChainT = GRAZE_CHAIN_SEC;
    bonusScore += GRAZE_PTS * grazeChain;
    hudBump = 1;
    runNearMisses++;
    const txt = grazeChain > 1 ? `${T.notifClose} ×${grazeChain}` : T.notifClose;
    pushNotif(PX + W*0.07, py - H*0.11, 1.0, txt, [255, 160 - grazeChain * 16, 60]);
    sfxNearMiss(grazeChain);
    window.webkit?.messageHandlers?.haptic?.postMessage('light');
}

// Notes the sector the ship is in for the share text's bar (state.js runHitSectors doc).
// Statistics only: sectorAt() reads the flight-plan table, never rng().
function markRunSector(list) {
    const k = sectorAt(Math.max(0, scrollX));
    if (list.indexOf(k) < 0) list.push(k);
}

function die(bypassShield = false) {
    if (DEV_INVINCIBLE) return false;
    // "No-Hit Run" (constants.js NO_HIT_ACH_ID doc): counts every real collision this
    // run, including one a shield or the post-hit grace window goes on to absorb -- the
    // ship still got hit, so it still costs the achievement.
    runHitCount++;
    // Mid-grace-window: absorb silently, no reposition/clear -- that already happened
    // once, at the hit that started the window (see the shield branch below). A second
    // shield charge is never spent on a hit that lands inside someone else's window.
    if (invulnT > 0) return false;
    if (!bypassShield && shieldCount > 0) {
        shieldCount--;
        markRunSector(runHitSectors);
        shieldFlash = 1.0; shake = 10;
        burst(PX, py, 26);
        // Push to corridor center so the next frame passes collision
        const b = boundsAt(scrollX + PX);
        py = (b.top + b.bot) / 2;
        vy = 0;
        // Grace window (constants.js HIT_INVULN_SEC doc): a bare reposition only fixes
        // the instant of this hit -- without a timed follow-up, a stalactite or mine
        // sitting near the recentered spot could kill on literally the next frame.
        invulnT = HIT_INVULN_SEC;
        // Clear anything sitting at the recenter point itself, same radius-clear the
        // bomb pickup uses, so the reposition doesn't just trade one collision for another.
        triggerBombExplosion(PX, py);
        sfxShieldBreak();
        window.webkit?.messageHandlers?.haptic?.postMessage('medium');
        return false;
    }
    thrustOff();
    onFireLoopOff();
    magnetLoopOff();
    laserLoopOff(); laserTime = 0;   // no beam over the death screen or after a revive
    frenzyTime = 0; frenzyPending = false; frenzyChargeT = 0;   // no star over the death screen or after a revive
    frenzyLoopOff(true); frenzyGrind(false); bgmSetFrenzy(false, true);   // _fadeBgMusic below collapses the star's excerpt
    warpLoopOff();
    approachWindOff();
    sfxBulletFireStop();
    bgmSetSlow(false);
    bgmSetWarp(false);
    phase = 'dead'; deadT = 0; flashA = 1.0; shake = 14; holding = false; tapBurstT = 0;
    _shareCopiedT = 0;
    _homeBtnRect = null; _playBtnRect = null; _shareBtnRect = null; _cardBtnRect = null; _continueBtnRect = null;
    _promoAppleBtnRect = null; _promoPlayBtnRect = null;
    // Impact feedback fires now, unconditionally -- a hit should always feel like a
    // hit, whether or not a rewarded continue ends up saving the run a moment later
    // (same principle the shield-absorb branch above already follows).
    burst(PX, py, 46);
    sfxDie();
    if (_fadeBgMusic()) _playBgmOutro();   // the song's own ending on the death screen (audio.js)
    window.webkit?.messageHandlers?.haptic?.postMessage('heavy');

    // Rewarded continue (constants.js CONTINUE_MIN_SCORE doc): offered at most once
    // per run, only when native already has a rewarded ad loaded (rewardedAdReady --
    // never show a button that leads nowhere) and the run cleared the same score
    // floor the interstitial uses. When offered, the real bookkeeping below is held
    // until either the offer resolves to a decline (update.js's phase==='dead'
    // branch, at CONTINUE_OFFER_SEC) or grantRevive() undoes this hit entirely.
    // On web there is no rewarded video to be ready (constants.js WEB_PROMO_DISMISS_SEC):
    // the same slot opens anyway and carries the app pitch instead, so the one moment a
    // player most wants what the app has is not silent there. A web landing page may
    // lower that floor for the pitch (window._tunlWebPitchFloor, set only by
    // flytunl-site/tt/tt-tail.js, for a first run); the apps never read it.
    // A portal page (web.js webPortal) may not pitch the app, so it has no such slot.
    const offerFloor = (isWeb() && typeof window._tunlWebPitchFloor === 'number')
        ? window._tunlWebPitchFloor : CONTINUE_MIN_SCORE;
    // Second route, by runs (constants.js CONTINUE_RUN_FROM doc): apps only, tunnel only.
    const earlyOffer = score < offerFloor && continueRunTurn();
    if (continuesUsedThisRun < MAX_CONTINUES_PER_RUN && (score >= offerFloor || earlyOffer)
        && (rewardedAdReady || (isWeb() && !webPortal()))) {
        continueOfferPending = true;
        continueOfferEarly = earlyOffer;
        appEvent('ad_offer', { format: 'continue', score: score, early: earlyOffer ? 1 : 0, day_run: dailyRuns });
        return true;
    }
    commitDeath();
    return true;
}

// The run route to the continue offer (constants.js CONTINUE_RUN_FROM doc): this run of
// the day may offer it at any score. Never on web, never over the city or in the rock
// mouth (approachLeft > 0), where a revive has no corridor to recentre into.
function continueRunTurn() {
    if (isWeb() || approachLeft > 0 || dailyRuns < CONTINUE_RUN_FROM) return false;
    return (dailyRuns - CONTINUE_RUN_FROM) % CONTINUE_RUN_EVERY === 0;
}

// The continue offer ended without a revive: 'timeout' (no tap), 'tap' (a tap off an early
// offer's ring), 'failed' (native could not show or reward the ad). One event per offer.
function continueOfferLost(how) {
    appEvent('ad_result', { format: 'continue', granted: 0, how: how, early: continueOfferEarly ? 1 : 0 });
}

// Store rating prompt (constants.js REVIEW_* doc blocks). Two independent halves,
// and both are load-bearing (constants.js REVIEW_MIN_STARDUST doc block has the
// measured argument for why the old single-condition gate produced zero Play ratings):
//  - the MOMENT, queued where it happens and fired on the next calm title
//    (REVIEW_TITLE_CALM_SEC): a beaten record of REVIEW_MIN_SCORE or more, all-time or
//    today's (commitDeath), a ship just unlocked (commitDeath), a completed 7-day
//    streak (lifecycle.js dayRollover). Today's best is included so an engaged player
//    who is nowhere near their all-time best still has a reachable celebration.
//  - `stardust` is the COMMITMENT: calendar days this player has opened the
//    game. It replaces the old `hadPriorBest` check outright rather than sitting
//    next to it - returning on REVIEW_MIN_STARDUST separate days already implies
//    a prior completed run, and it is the condition the old one was standing in
//    for badly.
// The cooldown lives in localStorage rather than being re-derived from
// `best`/`stardust` so it survives independently of either -- a player who never
// beats a record again should still only ever see this once.
// Queue a moment; the strongest one waiting wins (a new ship over a streak over a record).
const _REVIEW_RANK = { record: 1, week: 2, ship: 3 };
function queueReviewAsk(why) {
    if (isWeb()) return;
    if (!reviewPending || _REVIEW_RANK[why] > _REVIEW_RANK[reviewPending]) reviewPending = why;
}
// Fired from the title branch of update(): only once the title has had nothing over it
// (no arrival card, challenge card or panel) for REVIEW_TITLE_CALM_SEC in a row, so
// closing a panel never drops the sheet straight onto the player's next tap.
let _reviewCalmT = 0;
function flushReviewAsk(dt) {
    const busy = dayGrantT > 0 || challengeInboxT > 0 || appOnlyKey || showNotifPrompt
        || showSettings || showShop || showMissions || showShipPicker || showCurrencyInfo || showStardustPath || showHudInfo;
    _reviewCalmT = busy ? 0 : _reviewCalmT + dt;
    if (reviewPending && _reviewCalmT >= REVIEW_TITLE_CALM_SEC) maybeRequestReview(reviewPending);
}
// `sent` goes out as text: as a number it reached GA4 as "(not set)" (read 2026-12-21).
function maybeRequestReview(why) {
    reviewPending = '';
    if (stardust < REVIEW_MIN_STARDUST && totalRuns < REVIEW_MIN_RUNS) {
        appEvent('review_ask', { why: why, sent: '0', stardust: stardust, best: best, runs: totalRuns });
        return;
    }
    let lastAskMs = 0;
    try { lastAskMs = parseInt(localStorage.getItem('tunnel_review_last_ts') || '0'); } catch (e) { /* ignore */ }
    if (Date.now() - lastAskMs < REVIEW_COOLDOWN_MS) return;
    try { localStorage.setItem('tunnel_review_last_ts', String(Date.now())); } catch (e) { /* ignore */ }
    appEvent('review_ask', { why: why, sent: '1', stardust: stardust, best: best, runs: totalRuns });
    window.webkit?.messageHandlers?.review?.postMessage({ action: 'request' });
}

// The actual bookkeeping half of a death: score submit, shard banking, ship
// unlocks, missions, ghost save, death markers. Split out of die() so a rewarded
// continue can hold this off entirely rather than having to undo it -- see the
// continue-offer branch above and update.js's phase==='dead' handling.
function commitDeath() {
    prevRunScore = lastRunScore;
    lastRunScore = score;
    newBest = score > best;
    // Capture whether a *prior* best existed before this run overwrites it below --
    // maybeRequestReview() needs to tell "beat an existing record" from "this is
    // literally the player's first completed run" (best still 0 going in), which
    // must never trigger a rating prompt.
    const _hadPriorBest = best > 0;
    if (!_hadPriorBest) window.webkit?.messageHandlers?.gameCenter?.postMessage({ action: 'achievement', id: 'tunl_ach_first_flight' });
    // "Pacifist" (constants.js PACIFIST_ACH_SCORE/PACIFIST_ACH_ID): reached the
    // difficulty plateau this run without collecting a single coin.
    if (score >= PACIFIST_ACH_SCORE && runCoins === 0) {
        window.webkit?.messageHandlers?.gameCenter?.postMessage({ action: 'achievement', id: PACIFIST_ACH_ID });
    }
    if (newBest) { best = score; localStorage.setItem('tunnel_best', best); }
    // Referral reward (constants.js REFERRAL_REWARD doc block): the inverse of
    // the review gate below - fires only on what reads as this player's
    // own first real run (no prior best going in), which is also the one
    // point in a player's lifetime this condition can ever be true, so this
    // naturally never re-submits on a later run. Reuses CONTINUE_MIN_SCORE
    // rather than a fresh constant (REVIEW_MIN_SCORE stopped sharing that floor
    // on 2026-09-14, see its doc block) - the worker re-checks this
    // independently regardless (never trust the client on something that
    // grants value).
    if (!_hadPriorBest && score >= CONTINUE_MIN_SCORE && typeof submitReferral === 'function') {
        submitReferral(score);
    }
    // Web analytics: the other half of the /play funnel. Sent from commitDeath
    // rather than die() so a rewarded continue does not count as a finished run,
    // matching every other end-of-run bookkeeping here. `run` is the lifetime run
    // count, which is what separates "bounced after one go" from "kept playing".
    // Inert outside the web build - see startPlay's run_start hook. `cause` (deathWhat) and `wx`
    // (world-x of the ship, negative in the rock mouth) say what killed the run and where
    // (2026-10-01: web players' daily bests sat at score 5-27, before any hazard).
    // The apps' half of the same (state.js appEvent; no-op on web), with the same cause and
    // wx plus the day's run count, the all-time best after this run and its length in seconds.
    appEvent('run_end', {
        score: score, run: totalRuns, day_run: dailyRuns, best: best, new_best: newBest ? 1 : 0,
        sec: Math.round((performance.now() - _webRunStartMs) / 1000),
        cause: deathWhat || '', wx: Math.round(scrollX + PX - approachLeft),
        stars: runFrenzies, scrapes: runScrapes,   // did the HUD tags teach the star and the hull (2026-10-11)
    });
    if (typeof window !== 'undefined' && window._tunlGA) {
        window._tunlGA('run_end', { score: score, run: totalRuns, cause: deathWhat || '', wx: Math.round(scrollX + PX - approachLeft) });
    }
    runsWithoutPB = newBest ? 0 : runsWithoutPB + 1;
    newDailyBest = score > dailyBest;
    if (newDailyBest) { dailyBest = score; localStorage.setItem('tunnel_daily_best', dailyBest); }
    // Rating prompt: deliberately sits AFTER newDailyBest is resolved, since a
    // daily best is half of what now counts as a moment worth asking on.
    // Queued, not fired: it goes out on the next calm title (flushReviewAsk).
    if ((newBest || newDailyBest) && score >= REVIEW_MIN_SCORE) queueReviewAsk('record');
    // Ghost: today's best run becomes the thing the next run races. Keyed to the day the
    // run was actually played (recomputed here, not read from state.js's page-load
    // _initToday) so a session left open across UTC midnight can't file a run under the
    // wrong day's corridor. Wrapped because localStorage can throw when the quota is
    // full or storage is blocked -- a failed ghost save must never cost the player the
    // rest of die()'s bookkeeping (shards, unlocks, missions).
    if (newDailyBest && score > 0 && ghostTrack.length > 1) {
        try {
            // Keyed to the cave actually flown (world.js _tunlActiveDayInt): normally
            // today, but the web ?d= replay flies a past day's corridor, and tagging it
            // with that day keeps state.js from loading it back as today's ghost.
            localStorage.setItem('tunnel_ghost', JSON.stringify({
                day:   _tunlActiveDayInt(),
                score,
                data:  ghostEncode(ghostTrack),
            }));
            ghostPlay  = Uint8Array.from(ghostTrack);
            ghostScore = score;
        } catch (e) { /* ghost is a nice-to-have; never break the death flow over it */ }
    }
    localStorage.setItem('tunnel_no_pb', runsWithoutPB);
    // Lifetime distance: raw world-px flown this run, added to the all-time total
    // (state.js lifetimeDist, backs DIST_ACHIEVEMENTS). Pure distance, not score -
    // no coin/near-miss bonus. The title screen's FLOWN figure is lifetimeScore below.
    if (scrollX > 0) {
        const _distBefore = Math.floor((lifetimeDist) / 60);
        lifetimeDist += scrollX;
        localStorage.setItem('tunnel_lifetime_dist', String(Math.round(lifetimeDist)));
        // Lifetime-distance achievements (constants.js DIST_ACHIEVEMENTS): the run
        // that crosses each mark fires it once. A single run can't span a tier, so
        // the crossing is always a clean single-threshold pass.
        const _distNow = Math.floor(lifetimeDist / 60);
        for (const da of DIST_ACHIEVEMENTS) {
            if (_distBefore < da.at && _distNow >= da.at) {
                window.webkit?.messageHandlers?.gameCenter?.postMessage({ action: 'achievement', id: da.id });
            }
        }
    }
    // Lifetime near-misses ("Ausweichen"): this run's near-miss count, added to the
    // all-time total (state.js lifetimeNearMisses). Mirrors the lifetimeDist crossing
    // check above; runNearMisses is the same per-run tally dailyMissionStats.nearMisses
    // reads below.
    if (runNearMisses > 0) {
        const _dodgeBefore = lifetimeNearMisses;
        lifetimeNearMisses += runNearMisses;
        localStorage.setItem('tunnel_lifetime_near_misses', String(lifetimeNearMisses));
        for (const dga of DODGE_ACHIEVEMENTS) {
            if (_dodgeBefore < dga.at && lifetimeNearMisses >= dga.at) {
                window.webkit?.messageHandlers?.gameCenter?.postMessage({ action: 'achievement', id: dga.id });
            }
        }
    }
    if (score > 0) {
        // Lifetime score ("Sechs Stellen" / tunl_ach_score_100000): summed across every
        // run, since a single run can no longer reach a six-digit score at all -- see
        // the lifetimeScore doc in state.js. Mirrors the lifetimeDist crossing check
        // above; unlike that one there's only one tier, so no loop.
        const _scoreBefore = lifetimeScore;
        lifetimeScore += score;
        localStorage.setItem('tunnel_lifetime_score', String(Math.round(lifetimeScore)));
        if (_scoreBefore < 100000 && lifetimeScore >= 100000) {
            window.webkit?.messageHandlers?.gameCenter?.postMessage({ action: 'achievement', id: 'tunl_ach_score_100000' });
        }
        top5 = [...top5, score].sort((a, b) => b - a).slice(0, 5);
        localStorage.setItem('tunnel_top5', JSON.stringify(top5));
        window.webkit?.messageHandlers?.gameCenter?.postMessage({ action: 'submit', score });
        // Web build: submit to the daily leaderboard worker (no-op without an API
        // set). Reuses the native world-rank state path (main.js _tunlNativeUpdate).
        if (typeof webSubmitScore === 'function') {
            const _nowMs = (typeof performance !== 'undefined' ? performance.now() : Date.now());
            webSubmitScore(score, (_nowMs - _webRunStartMs) / 1000);
            // Challenge link (web.js challengeRunDone): this run against the challenge the
            // page was opened on. totalRuns already counts this run (startPlay), so 1 means
            // it was the player's first.
            challengeRunDone(score, (_nowMs - _webRunStartMs) / 1000, totalRuns === 1);
        }
    }
    // Bank this run's collected coins into the persistent shard balance, capped per day so
    // unlocks track days played, not just a single grind session (DAILY_SHARD_CAP).
    runShardsBanked = Math.max(0, Math.min(runCoins, DAILY_SHARD_CAP - dailyShardsEarned));
    if (runShardsBanked > 0) {
        shards += runShardsBanked;
        dailyShardsEarned += runShardsBanked;
        localStorage.setItem('tunnel_daily_shards', dailyShardsEarned);
    }
    // Auto-unlock the next affordable ship (cheapest-first, one per run/death) once its
    // requirements are met. Capped at one unlock per run so a single marathon run can't
    // clear several tiers at once -- that was the old score-gate problem this replaces.
    // Every paid tier needs BOTH its `cost` in shards AND its `stardustGate` in days
    // played (constants.js Stardust block). `stardust` itself is never decremented here:
    // it's a monotonically increasing lifetime counter, and a gate is just a threshold
    // check against it, not a purchase -- see that same comment for why (consuming it
    // would stack each tier's gate on top of the next one's).
    //
    // Strictly sequential: a tier can't unlock before SKINS[i-1] has, even if its own
    // requirements are independently met. `cost` and `stardustGate` both climb
    // tier-over-tier today, so in practice this never fires -- but it's cheap insurance
    // against a future re-tuning breaking that ordering (e.g. a tier priced heavier in
    // one currency than the next one up, letting a player with lopsided income jump it).
    // A concrete case that used to actually happen here: an earlier version left SOLARIS
    // with no shard cost at all, so a slow player's stardust could cross its gate before
    // their shards caught up to VOID/NOVA, unlocking SOLARIS first and skipping ships
    // that are supposed to come before "the last ship." SOLARIS carries a shard cost now
    // too, but the guard stays -- it's what made that bug impossible instead of just
    // fixed for the numbers of the day.
    skinUnlockIdx = -1;
    for (let i = 1; i < SKINS.length; i++) {
        if (unlockedSkins & (1 << i)) continue;
        if (!(unlockedSkins & (1 << (i - 1)))) break;
        const sk = SKINS[i];
        if (sk.cost && shards < sk.cost) continue;
        if (sk.stardustGate && stardust < sk.stardustGate) continue;
        if (sk.cost) shards -= sk.cost;
        unlockedSkins |= (1 << i);
        skinUnlockIdx = i;
        break;
    }
    localStorage.setItem('tunnel_shards', shards);
    if (skinUnlockIdx >= 0) {
        localStorage.setItem('tunnel_skins', unlockedSkins);
        window.webkit?.messageHandlers?.gameCenter?.postMessage({ action: 'achievement', id: SHIP_ACHIEVEMENTS[skinUnlockIdx] });
        // A new ship is the strongest moment the game has: days banked, shards saved.
        queueReviewAsk('ship');
    }
    // Ship mastery: did flying this run's ship cross a new XP threshold (constants.js
    // MASTERY_XP_THRESHOLDS)? Compared against the level snapshotted at startPlay() since
    // skinXP[activeSkin] was already incremented live during play (systems.js).
    skinMasteryUpIdx = masteryLevel(activeSkin) > runStartMasteryLevel ? activeSkin : -1;
    localStorage.setItem('tunnel_skin_xp', JSON.stringify(skinXP));
    // Achievements: "Ace Pilot" fires the run a ship first reaches max mastery; "Master
    // of the Fleet" fires the run that maxing THIS ship happens to complete the set
    // across ALL 8 ships in the roster (not just the ones currently owned - the name
    // promises the whole fleet, and a player who owns only a few maxed ships is not
    // "master of the fleet"). Checked here rather than only at unlock time, since
    // owning all 8 and mastering the last one can happen in either order.
    if (skinMasteryUpIdx >= 0 && masteryLevel(skinMasteryUpIdx) === MASTERY_XP_THRESHOLDS.length - 1) {
        window.webkit?.messageHandlers?.gameCenter?.postMessage({ action: 'achievement', id: 'tunl_ach_ace_pilot' });
        let _allMastered = true;
        for (let i = 0; i < SKINS.length; i++) {
            if (!(unlockedSkins & (1 << i)) || masteryLevel(i) < MASTERY_XP_THRESHOLDS.length - 1) { _allMastered = false; break; }
        }
        if (_allMastered) window.webkit?.messageHandlers?.gameCenter?.postMessage({ action: 'achievement', id: 'tunl_ach_master_fleet' });
    }
    // Daily missions: fold this run's stats into today's cumulative totals, then check
    // today's 3 active missions (constants.js MISSION_DEFS via state.js dailyMissionIdx)
    // for newly-met targets. Rewards are granted once per mission per day.
    dailyMissionStats.gold       += runCoinsByType.gold;
    dailyMissionStats.blue       += runCoinsByType.blue;
    dailyMissionStats.red        += runCoinsByType.red;
    dailyMissionStats.green      += runCoinsByType.green;
    dailyMissionStats.orange     += runCoinsByType.orange;
    dailyMissionStats.bomb       += runCoinsByType.bomb || 0;
    dailyMissionStats.dist       += score;
    dailyMissionStats.nearMisses += runNearMisses;
    dailyMissionStats.bestCombo   = Math.max(dailyMissionStats.bestCombo, runMaxCombo);
    dailyMissionStats.bestScore   = Math.max(dailyMissionStats.bestScore, score);
    dailyMissionStats.runs        = dailyRuns;
    missionRewardWon = 0;
    for (let m = 0; m < dailyMissionIdx.length; m++) {
        if (dailyMissionsClaimed[m]) continue;
        const def = MISSION_DEFS[dailyMissionIdx[m]];
        if (dailyMissionStats[def.stat] >= def.target) {
            dailyMissionsClaimed[m] = true;
            const rew = MISSION_REWARD_BY_TIER[def.tier];
            shards += rew;
            missionRewardWon += rew;
        }
    }
    // A completed mission is the whole reason to care about the block, so it gets its
    // own death-screen banner (draw.js) + chime rather than silently topping up shards.
    if (missionRewardWon > 0) sfxMissionDone();
    localStorage.setItem('tunnel_daily_mission_stats', JSON.stringify(dailyMissionStats));
    localStorage.setItem('tunnel_daily_missions_claimed', JSON.stringify(dailyMissionsClaimed));
    localStorage.setItem('tunnel_shards', shards);
    // Record a death marker. Only wx + which side it hangs on is stored -- draw.js
    // recomputes the y from the live corridor every frame so the ring rides the wave
    // and stays glued to the wall as gapBonus decays (see deathMarkers in state.js).
    const _dmWx = scrollX + PX;
    // Exact death point for the share card's run profile (share.js), kept separate from
    // the wall-snapped marker below.
    lastRunWx = _dmWx; lastRunY = py;
    const _dmB = boundsAt(_dmWx);
    const _dmSide = deathCause === 'open'    ? 'mid'
                  : deathCause === 'wallTop' ? 'top'
                  : deathCause === 'wallBot' ? 'bot'
                  : py < (_dmB.top + _dmB.bot) / 2 ? 'top' : 'bot';
    deathMarkers.push({ wx: _dmWx, side: _dmSide });
    if (deathMarkers.length > MAX_DEATH_MARKERS) deathMarkers.shift();
    if (newBest) {
        bestMarker = { wx: _dmWx, side: _dmSide };
        bestSX = _dmWx;
        localStorage.setItem('tunnel_best_sx', bestSX);
    }
    // "Flew this world" achievements (constants.js PLANET_ACHIEVEMENTS): the first
    // finished run of a real length (CONTINUE_MIN_SCORE, the same floor the review
    // and referral gates use) on each of the 7 weekday worlds flips that world's
    // bit in the persistent `planetsFlown` mask and fires its one-shot achievement;
    // filling the mask fires the grand-tour capstone. Keyed to
    // weekdayIndex(_tunlActiveDate()) -- the world actually shown this run
    // (draw.js) -- not the real date, so a web ?d= replay of a past day's cave
    // still counts for that day's world. Native-only in effect (the bridge is a
    // no-op on web); the localStorage write is harmless there.
    if (score >= CONTINUE_MIN_SCORE) {
        const _planetIdx = weekdayIndex(_tunlActiveDate());
        if (!(planetsFlown & (1 << _planetIdx))) {
            planetsFlown |= (1 << _planetIdx);
            localStorage.setItem('tunnel_planets_flown', planetsFlown);
            window.webkit?.messageHandlers?.gameCenter?.postMessage({ action: 'achievement', id: PLANET_ACHIEVEMENTS[_planetIdx] });
            if (planetsFlown === PLANET_ALL_FLOWN_MASK) {
                window.webkit?.messageHandlers?.gameCenter?.postMessage({ action: 'achievement', id: PLANET_GRAND_TOUR_ACH });
            }
        }
    }
    // No title music here: the death screen keeps playing the song's own ending (started
    // in die(), audio.js _playBgmOutro) and then stays quiet. The title screen starts its
    // own track when the player goes home (lifecycle.js).
}

// Rewarded continue succeeded (native's userDidEarnReward callback, see main.js
// window._tunlReviveGranted). Undoes the fatal hit outright rather than reversing
// commitDeath()'s bookkeeping, because commitDeath() never ran for this hit --
// die() held it behind continueOfferPending instead of committing then undoing.
function grantRevive() {
    appEvent('ad_result', { format: 'continue', granted: 1, how: 'watched', early: continueOfferEarly ? 1 : 0 });
    continueOfferPending = false;
    continueAdPending = false;
    continuesUsedThisRun++;
    // scrollX is still where the run died: that sector reads as a crash survived.
    markRunSector(runReviveSectors);
    // The run goes on, so its frozen death frame is not the last scene any more.
    dropDeathScene();
    const b = boundsAt(scrollX + PX);
    py = (b.top + b.bot) / 2;
    vy = 0;
    // The hull is repaired with the run (2026-09-19, on request): a rewarded continue
    // hands back the full HULL_SCRATCHES, not just the one life. A revive used to drop
    // the player back into the deep cave with whatever scratches were left -- usually
    // zero, since spending them is what got them here -- so the ad bought a few seconds
    // at the hardest point of the run. Restoring them makes the watch worth it and
    // costs nothing anyone else can see: scratches are wall-only, run-scoped, and no
    // placement, rng() or leaderboard number reads them (constants.js HULL_SCRATCHES).
    // Deliberately NOT given by the web app pitch, which grants nothing at all.
    hullScratches = HULL_SCRATCHES;
    wallGraceT = 0;
    // The star meter starts empty again; the price of the next star stays (constants.js FRENZY_* doc).
    frenzyMeter = 0;
    // Said out loud, in the same colour the SCRAPE! notif uses, so the repair is a
    // visible part of the reward and not just two diamonds quietly refilling in the
    // corner. Zero new strings: '+' + T.hull, the notif vocabulary the game already
    // speaks (+SLOW, +SHIELD, +CLOSE).
    pushNotif(PX + PR * 3, py - H * 0.10, 1.4, '+' + T.hull, [255, 170, 90]);
    triggerBombExplosion(PX, py);
    // Not straight back into 'play' -- phase='revive' freezes the world (scrollX
    // untouched, no physics/collision) with the ship parked here for
    // REVIVE_COUNTDOWN_SEC while a localized "READY" flashes (see the phase==='revive'
    // branch below and drawReviveCountdown), then invulnT starts fresh once play
    // actually resumes. See constants.js's doc comment for why the invuln window
    // doesn't start ticking during this freeze.
    phase = 'revive';
    interruptPaused = false;   // a real continue: it earns the grace window at the end
    reviveCountdownT = REVIVE_COUNTDOWN_SEC;
    _startBgMusic();
    sfxRevive();   // its own cue since 2026-09-19 (audio.js sfxRevive); it used to reuse sfxShieldBreak
    // Same "engine warming back up" cue startPlay() opens every run with (~1.3s,
    // fits inside the 2s countdown) -- the ship visibly sat dead a second ago, so
    // it reads as literally spooling back up to fly again, not just a generic sfx.
    sfxEngineSpoolUp(REVIVE_COUNTDOWN_SEC);
    window.webkit?.messageHandlers?.haptic?.postMessage('success');
}

// Native reports the rewarded ad couldn't be shown/rewarded after the player already
// tapped the offer (see main.js window._tunlReviveDeclined) -- e.g. a stale
// rewardedAdReady flag, or the ad failed mid-presentation. Falls through to the same
// commitDeath() the CONTINUE_OFFER_SEC timeout would have run anyway; there's no
// separate "declined" bookkeeping path.
function declineRevive() {
    if (!continueOfferPending) return; // already resolved (timeout or a second callback)
    if (!isWeb()) continueOfferLost('failed');
    continueOfferPending = false;
    continueAdPending = false;
    commitDeath();
}

// Web only: the app pitch is over (the player dismissed it past WEB_PROMO_DISMISS_SEC).
// It never grants anything, so it resolves down exactly the path an ad that could not
// be shown does - see constants.js WEB_PROMO_DISMISS_SEC.
function closeWebPromo() {
    if (!webPromoOn) return;
    webPromoOn = false;
    webPromoT  = 0;
    _promoAppleBtnRect = null;
    _promoPlayBtnRect  = null;
    declineRevive();
}

// 3/4 side view (constants.js SHIP_VIEW_3D): the hull rolls a little with the
// climb rate - climbing turns the back toward the camera, falling the belly. A damped
// spring in degrees, no overshoot, so it reads as weight rather than wobble. Ratio of
// MAX_VY, never a px/s literal (CLAUDE.md "Screen-independent feel").
function stepShipRoll(dt, vyNow) {
    if (!SHIP_VIEW_3D) return;
    const target = SHIP3D_ROLL_BASE + SHIP3D_ROLL_AMP * Math.max(-1, Math.min(1, -vyNow / (MAX_VY * 0.7)));
    const K = 55, damp = 2 * 0.85 * Math.sqrt(K);
    const h = Math.min(dt, 1 / 30);
    shipRollV += (K * (target - shipRoll) - damp * shipRollV) * h;
    shipRoll  += shipRollV * h;
    // Swing wing (user's call, 2026-09-22): the wings say how fast the ship is going, in
    // three states. Normal flight sits at SHIP3D_SWEEP_CRUISE, between the two extremes.
    // A WARP folds them all the way back, a BLUE COIN swings them all the way forward, and
    // each of those eases back to cruise with its own timer - linear in warpTime/warpMax
    // and slowTime/slowTimeMax, the same clocks the speed itself rides. A warp beats a blue
    // coin: the ship is actually flying fast then, whatever the pill says.
    let sweepT = SHIP3D_SWEEP_CRUISE;
    if (phase === 'play') {
        if (warpTime > 0 && warpMax > 0) {
            // Held fully back for the first part of the warp, then gliding home over its
            // last SWEEP_WARP_EASE - a warp is short, so a purely linear ramp would start
            // giving the wings back while the ship is still being pulled along.
            const k = Math.min(1, (warpTime / warpMax) / SHIP3D_SWEEP_WARP_EASE);
            sweepT = SHIP3D_SWEEP_CRUISE + (1 - SHIP3D_SWEEP_CRUISE) * k;
        } else if (slowTime > 0 && slowTimeMax > 0) {
            sweepT = SHIP3D_SWEEP_CRUISE * (1 - slowTime / slowTimeMax);
        }
    }
    // Swinging forward is fast (a coin is a moment) and so is a warp's fold (the portal is a
    // surge); easing back to cruise is slow, so an effect wearing off reads as a glide.
    const snap = sweepT < shipSweep || (phase === 'play' && warpTime > 0);
    shipSweep += (sweepT - shipSweep) * Math.min(dt * (snap ? 12 : 4), 1);
    if (shipBarrelT >= 0) {
        shipBarrelT += dt;
        if (shipBarrelT >= SHIP3D_BARREL_SEC) shipBarrelT = -1;
    }
}

// Roll the 3D ship is drawn at, in degrees: the sprung roll plus the portal barrel roll,
// two full turns (smoothstep over SHIP3D_BARREL_SEC, so it starts and lands without a jolt).
function shipRollDeg() {
    if (shipBarrelT < 0) return shipRoll;
    const u = Math.min(shipBarrelT / SHIP3D_BARREL_SEC, 1);
    return shipRoll + 720 * u * u * (3 - 2 * u);
}
