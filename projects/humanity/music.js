/**
 * music.js - Calm ambient music for HUMANITY
 * ------------------------------------------------------
 * A slow, cinematic soundscape designed to leave room for reflection:
 *   - warm, evolving pad chords (detuned band-limited synth voices through a
 *     breathing low-pass filter and slow chorus)
 *   - a soft low root drone
 *   - airy high halo tones with long swells
 *   - a gentle wind texture built from filtered noise
 *   - a lush synthetic hall reverb
 *
 * Everything is synthesised locally with the Web Audio API: no audio file, no
 * network request and no third-party dependency. The music can be turned on or
 * off with the speaker button; the choice is remembered in localStorage.
 *
 * When enabled, playback is attempted immediately on page load. Browsers that
 * block audio before a user gesture keep the context suspended: playback then
 * starts on the first click / key press / touch (or on the speaker button).
 */

(function () {
    'use strict';

    const STORAGE_KEY = 'humanity.music';
    const MASTER_LEVEL = 0.52;
    const FADE_IN = 4.0;
    const FADE_OUT = 1.8;

    // Each chord swells in over 8 s, holds, then releases over 8 s while the
    // next chord is already swelling in: long, floating, equal-power crossfades.
    const CHORD_STEP = 16;
    const ENVELOPE_IN = 8;
    const ENVELOPE_OUT = 8;
    const SCHEDULE_AHEAD = 9;
    const TICK_MS = 1600;

    const REVERB_SECONDS = 6.2;
    const REVERB_DECAY = 2.4;

    // Slow modal cycle in D major. Neighbouring chords share most of their
    // tones (B, D, E, F#, A), so the overlapping 8 second crossfades create
    // luminous, suspended harmonies instead of tension.
    const CHORDS = [
        { bass: 38, pad: [50, 57, 64, 66], halo: [69, 74, 81] },         // Dadd9
        { bass: 35, pad: [47, 54, 57, 62, 64], halo: [66, 71, 78] },     // Bm11
        { bass: 43, pad: [55, 59, 62, 66], halo: [71, 74, 78] },         // Gmaj9
        { bass: 45, pad: [52, 57, 59, 64, 66], halo: [69, 76, 81] }      // Aadd9 (open, no third)
    ];

    const PAD_WEIGHTS = [1.0, 0.95, 0.86, 0.78, 0.72];

    const midiToFreq = (midi) => 440 * Math.pow(2, (midi - 69) / 12);

    // Smooth equal-power fade shapes (quarter sine / cosine), scaled per voice.
    const CURVE_POINTS = 64;
    const buildFadeCurve = (shape) => {
        const curve = new Float32Array(CURVE_POINTS);
        for (let i = 0; i < CURVE_POINTS; i++) {
            curve[i] = shape((i / (CURVE_POINTS - 1)) * Math.PI / 2);
        }
        return curve;
    };
    const CURVE_IN = buildFadeCurve(Math.sin);
    const CURVE_OUT = buildFadeCurve(Math.cos);
    const scaleCurve = (base, peak) => {
        const curve = new Float32Array(base.length);
        for (let i = 0; i < base.length; i++) curve[i] = base[i] * peak;
        return curve;
    };

    /**
     * Tracks the nodes of a single voice and releases them as soon as its last
     * source has ended, so long listening sessions do not accumulate audio nodes.
     */
    const createVoiceGroup = (session) => {
        const nodes = [];
        const cleanups = [];
        let remaining = 0;
        const cleanup = () => {
            cleanups.forEach((fn) => {
                try { fn(); } catch (error) { /* ignore */ }
            });
            cleanups.length = 0;
            nodes.forEach((node) => {
                try { node.disconnect(); } catch (error) { /* ignore */ }
                const index = session.nodes.indexOf(node);
                if (index !== -1) session.nodes.splice(index, 1);
            });
            nodes.length = 0;
        };
        return {
            node(node) {
                session.nodes.push(node);
                nodes.push(node);
                return node;
            },
            onCleanup(fn) {
                cleanups.push(fn);
            },
            source(node) {
                session.nodes.push(node);
                nodes.push(node);
                session.sources.add(node);
                remaining++;
                node.addEventListener('ended', () => {
                    session.sources.delete(node);
                    remaining--;
                    if (remaining <= 0) cleanup();
                });
                return node;
            }
        };
    };

    class HumanityAmbientMusic {
        constructor(button) {
            this.button = button;
            this.ctx = null;
            this.reverbBuffer = null;
            this.noiseBuffer = null;
            this.warmWave = null;
            this.session = null;
            this.timer = null;
            this.nextChordTime = 0;
            this.chordIndex = 0;
            this.enabled = this.readPreference();
            this.playing = false;
            this.activated = false;
            this.supported = Boolean(window.AudioContext || window.webkitAudioContext);
            this.gestureHandler = null;
            this.listeningForGesture = false;

            if (!this.button) return;

            if (!this.supported) {
                this.enabled = false;
                this.button.hidden = true;
                return;
            }

            this.button.addEventListener('click', () => this.handleButtonClick());
            document.addEventListener('visibilitychange', () => this.handleVisibilityChange());
            this.updateButton();

            if (this.enabled) {
                // Try to start as soon as the page opens. When the browser blocks
                // autoplay, the context stays suspended and the first interaction
                // (click, key press or touch) starts the music instead.
                this.startFromGesture();
                if (!this.playing) this.armForGesture();
            }
        }

        /* ------------------------------ Preferences ----------------------------- */

        readPreference() {
            try {
                return localStorage.getItem(STORAGE_KEY) !== '0';
            } catch (error) {
                return true;
            }
        }

        writePreference() {
            try {
                localStorage.setItem(STORAGE_KEY, this.enabled ? '1' : '0');
            } catch (error) { /* storage may be blocked */ }
        }

        updateButton() {
            if (!this.button) return;
            this.button.setAttribute('aria-pressed', String(this.enabled));
            this.button.classList.toggle('is-on', this.enabled);
            this.button.classList.toggle('is-playing', Boolean(this.playing));
        }

        /* ----------------------------- User gestures ---------------------------- */

        armForGesture() {
            if (this.listeningForGesture || !this.enabled || !this.supported) return;
            this.gestureHandler = (event) => {
                // Clicks on the speaker button are handled by its own click listener.
                if (event.target instanceof Element && event.target.closest('#music-toggle')) return;
                this.removeGestureListeners();
                this.startFromGesture();
            };
            ['pointerdown', 'keydown', 'touchstart'].forEach((type) => {
                window.addEventListener(type, this.gestureHandler, { capture: true, passive: true });
            });
            this.listeningForGesture = true;
        }

        removeGestureListeners() {
            if (!this.listeningForGesture || !this.gestureHandler) return;
            ['pointerdown', 'keydown', 'touchstart'].forEach((type) => {
                window.removeEventListener(type, this.gestureHandler, { capture: true });
            });
            this.gestureHandler = null;
            this.listeningForGesture = false;
        }

        handleButtonClick() {
            if (this.enabled) {
                if (!this.playing) {
                    // First interaction: unlock audio and start without turning music off.
                    this.removeGestureListeners();
                    this.startFromGesture();
                    return;
                }
                this.setEnabled(false);
            } else {
                this.setEnabled(true);
            }
        }

        setEnabled(enabled) {
            this.enabled = Boolean(enabled);
            this.writePreference();
            this.updateButton();

            if (this.enabled) {
                this.removeGestureListeners();
                this.startFromGesture();
            } else {
                this.removeGestureListeners();
                this.stopPlayback();
            }
        }

        /* ---------------------------- Audio context ----------------------------- */

        createContext() {
            if (this.ctx) return true;
            const AudioCtor = window.AudioContext || window.webkitAudioContext;
            if (!AudioCtor) {
                this.supported = false;
                if (this.button) this.button.hidden = true;
                return false;
            }
            try {
                this.ctx = new AudioCtor();
            } catch (error) {
                this.supported = false;
                if (this.button) this.button.hidden = true;
                return false;
            }
            this.reverbBuffer = this.createReverbBuffer(REVERB_SECONDS, REVERB_DECAY);
            this.noiseBuffer = this.createNoiseBuffer(8);
            this.warmWave = this.createWarmWave();
            return true;
        }

        /** Band-limited, soft-edged periodic wave: warm strings/choir, never buzzy. */
        createWarmWave() {
            const harmonicCount = 20;
            const real = new Float32Array(harmonicCount);
            const imag = new Float32Array(harmonicCount);
            for (let n = 1; n < harmonicCount; n++) {
                const rolloff = 1 / Math.pow(n, 1.2);
                imag[n] = rolloff * (n % 2 === 0 ? 0.85 : 1);
            }
            return this.ctx.createPeriodicWave(real, imag, { disableNormalization: false });
        }

        /** Synthetic hall impulse: darkening, exponentially decaying stereo noise. */
        createReverbBuffer(seconds, decay) {
            const ctx = this.ctx;
            const rate = ctx.sampleRate;
            const length = Math.max(1, Math.floor(rate * seconds));
            const buffer = ctx.createBuffer(2, length, rate);
            const preDelaySamples = Math.floor(rate * 0.02);
            const fadeInSamples = Math.max(1, Math.floor(rate * 0.012));
            for (let channel = 0; channel < 2; channel++) {
                const data = buffer.getChannelData(channel);
                let low = 0;
                for (let i = 0; i < length; i++) {
                    const t = i / length;
                    const white = Math.random() * 2 - 1;
                    // The tail gets progressively darker, like a real hall.
                    const alpha = 0.42 * Math.pow(1 - t, 1.4) + 0.06;
                    low += alpha * (white - low);
                    let sample = low * Math.pow(1 - t, decay);
                    if (i < fadeInSamples) sample *= i / fadeInSamples;
                    if (i < preDelaySamples) sample = 0;
                    data[i] = sample;
                }
            }
            return buffer;
        }

        /** Seamlessly looping stereo brown-ish noise used as air/wind texture. */
        createNoiseBuffer(seconds) {
            const ctx = this.ctx;
            const rate = ctx.sampleRate;
            const length = Math.max(1, Math.floor(rate * seconds));
            const fade = Math.floor(rate * 0.4);
            const buffer = ctx.createBuffer(2, length, rate);
            for (let channel = 0; channel < 2; channel++) {
                const data = buffer.getChannelData(channel);
                const temp = new Float32Array(length + fade);
                let low = 0;
                for (let i = 0; i < temp.length; i++) {
                    const white = Math.random() * 2 - 1;
                    low += 0.12 * (white - low);
                    temp[i] = low * 0.9;
                }
                // Crossfade the extra tail into the start so the loop is seamless.
                for (let i = 0; i < fade; i++) {
                    const mix = i / fade;
                    data[i] = temp[i] * mix + temp[length + i] * (1 - mix);
                }
                for (let i = fade; i < length; i++) data[i] = temp[i];
            }
            return buffer;
        }

        /** Stereo panner when available, plain gain otherwise. */
        createPan(panValue) {
            const ctx = this.ctx;
            if (typeof ctx.createStereoPanner === 'function') {
                const panner = ctx.createStereoPanner();
                panner.pan.value = panValue;
                return panner;
            }
            return ctx.createGain();
        }

        /** Must be called from a user gesture (click, key press, touch). */
        startFromGesture() {
            if (!this.enabled || !this.supported) return;
            if (!this.createContext()) return;

            const ctx = this.ctx;
            const beginIfRunning = () => {
                if (this.enabled && ctx.state === 'running') this.beginPlayback();
            };

            if (ctx.state === 'running') {
                beginIfRunning();
                return;
            }

            try {
                const result = ctx.resume();
                if (result && typeof result.then === 'function') {
                    result.then(beginIfRunning).catch(() => {
                        if (this.enabled && !this.playing) this.armForGesture();
                    });
                }
            } catch (error) {
                if (this.enabled && !this.playing) this.armForGesture();
                return;
            }
            // Some browsers switch to "running" synchronously.
            beginIfRunning();
        }

        /* ------------------------------ Session graph --------------------------- */

        createSession() {
            const ctx = this.ctx;
            const session = { nodes: [], sources: new Set() };
            const reg = (node) => { session.nodes.push(node); return node; };
            const track = (node) => {
                session.sources.add(node);
                session.nodes.push(node);
                node.addEventListener('ended', () => session.sources.delete(node));
                return node;
            };

            // Fade master -> gentle bus compressor -> speakers
            const master = reg(ctx.createGain());
            master.gain.value = 0.0001;
            const compressor = reg(ctx.createDynamicsCompressor());
            compressor.threshold.value = -14;
            compressor.knee.value = 18;
            compressor.ratio.value = 2.2;
            compressor.attack.value = 0.3;
            compressor.release.value = 1.0;
            master.connect(compressor);
            compressor.connect(ctx.destination);
            session.master = master;
            session.compressor = compressor;

            // Lush hall reverb
            const convolver = reg(ctx.createConvolver());
            convolver.buffer = this.reverbBuffer;
            const reverbReturn = reg(ctx.createGain());
            reverbReturn.gain.value = 1.0;
            convolver.connect(reverbReturn);
            reverbReturn.connect(master);
            session.convolver = convolver;

            // ---- Warm pad bus: voices -> dual low-pass -> dry / chorus / reverb
            const padIn = reg(ctx.createGain());
            padIn.gain.value = 1;
            const low1 = reg(ctx.createBiquadFilter());
            low1.type = 'lowpass';
            low1.frequency.value = 880;
            low1.Q.value = 0.4;
            const low2 = reg(ctx.createBiquadFilter());
            low2.type = 'lowpass';
            low2.frequency.value = 2350;
            low2.Q.value = 0.15;
            padIn.connect(low1);
            low1.connect(low2);
            session.padIn = padIn;

            // Very slow filter breathing movement
            const filterLfo = track(ctx.createOscillator());
            filterLfo.type = 'sine';
            filterLfo.frequency.value = 0.031;
            const filterDepth = reg(ctx.createGain());
            filterDepth.gain.value = 280;
            filterLfo.connect(filterDepth);
            filterDepth.connect(low1.frequency);
            filterDepth.connect(low2.frequency);
            filterLfo.start();

            const padDry = reg(ctx.createGain());
            padDry.gain.value = 0.62;
            low2.connect(padDry);
            padDry.connect(master);

            const padReverbSend = reg(ctx.createGain());
            padReverbSend.gain.value = 0.85;
            low2.connect(padReverbSend);
            padReverbSend.connect(convolver);

            // Slow stereo chorus: two modulated delays, left and right
            const chorusSpecs = [
                { delay: 0.021, depth: 0.0042, rate: 0.083, pan: -0.62, level: 0.3 },
                { delay: 0.028, depth: 0.0050, rate: 0.067, pan: 0.62, level: 0.3 }
            ];
            chorusSpecs.forEach((spec) => {
                const delay = reg(ctx.createDelay(0.08));
                delay.delayTime.value = spec.delay;
                const lfo = track(ctx.createOscillator());
                lfo.type = 'sine';
                lfo.frequency.value = spec.rate;
                const depth = reg(ctx.createGain());
                depth.gain.value = spec.depth;
                lfo.connect(depth);
                depth.connect(delay.delayTime);
                lfo.start();

                const panner = reg(this.createPan(spec.pan));
                const level = reg(ctx.createGain());
                level.gain.value = spec.level;
                const wetSend = reg(ctx.createGain());
                wetSend.gain.value = 0.55;
                low2.connect(delay);
                delay.connect(panner);
                panner.connect(level);
                level.connect(master);
                level.connect(wetSend);
                wetSend.connect(convolver);
            });

            // ---- Slow tape-like pitch drift shared by all pad voices
            const drift = track(ctx.createOscillator());
            drift.type = 'sine';
            drift.frequency.value = 0.047;
            const driftDepth = reg(ctx.createGain());
            driftDepth.gain.value = 3.2; // cents
            drift.connect(driftDepth);
            drift.start();
            session.driftDepth = driftDepth;

            // ---- Wind / air texture (filtered noise, very quiet)
            const airSource = track(ctx.createBufferSource());
            airSource.buffer = this.noiseBuffer;
            airSource.loop = true;
            const airBand = reg(ctx.createBiquadFilter());
            airBand.type = 'bandpass';
            airBand.frequency.value = 820;
            airBand.Q.value = 0.55;
            const airGain = reg(ctx.createGain());
            airGain.gain.value = 0.05;
            const airDry = reg(ctx.createGain());
            airDry.gain.value = 0.3;
            const airWet = reg(ctx.createGain());
            airWet.gain.value = 0.95;
            airSource.connect(airBand);
            airBand.connect(airGain);
            airGain.connect(airDry);
            airDry.connect(master);
            airGain.connect(airWet);
            airWet.connect(convolver);

            const airFreqLfo = track(ctx.createOscillator());
            airFreqLfo.type = 'sine';
            airFreqLfo.frequency.value = 0.026;
            const airFreqDepth = reg(ctx.createGain());
            airFreqDepth.gain.value = 240;
            airFreqLfo.connect(airFreqDepth);
            airFreqDepth.connect(airBand.frequency);
            airFreqLfo.start();

            const airAmpLfo = track(ctx.createOscillator());
            airAmpLfo.type = 'sine';
            airAmpLfo.frequency.value = 0.021;
            const airAmpDepth = reg(ctx.createGain());
            airAmpDepth.gain.value = 0.02;
            airAmpLfo.connect(airAmpDepth);
            airAmpDepth.connect(airGain.gain);
            airAmpLfo.start();

            // A whisper of high air, sent almost entirely to the reverb.
            const shimmerSource = track(ctx.createBufferSource());
            shimmerSource.buffer = this.noiseBuffer;
            shimmerSource.loop = true;
            const shimmerBand = reg(ctx.createBiquadFilter());
            shimmerBand.type = 'bandpass';
            shimmerBand.frequency.value = 2600;
            shimmerBand.Q.value = 0.72;
            const shimmerGain = reg(ctx.createGain());
            shimmerGain.gain.value = 0.10;
            const shimmerWet = reg(ctx.createGain());
            shimmerWet.gain.value = 0.9;
            shimmerSource.connect(shimmerBand);
            shimmerBand.connect(shimmerGain);
            shimmerGain.connect(shimmerWet);
            shimmerWet.connect(convolver);

            const shimmerLfo = track(ctx.createOscillator());
            shimmerLfo.type = 'sine';
            shimmerLfo.frequency.value = 0.017;
            const shimmerDepth = reg(ctx.createGain());
            shimmerDepth.gain.value = 0.035;
            shimmerLfo.connect(shimmerDepth);
            shimmerDepth.connect(shimmerGain.gain);
            shimmerLfo.start();

            // Start looping textures at different points so they feel decorrelated.
            airSource.start(0, 1.1);
            shimmerSource.start(0, 4.2);

            // ---- High halo bus: long, soft swells, mostly reverb
            const haloIn = reg(ctx.createGain());
            haloIn.gain.value = 1;
            const haloDry = reg(ctx.createGain());
            haloDry.gain.value = 0.45;
            const haloWet = reg(ctx.createGain());
            haloWet.gain.value = 0.95;
            haloIn.connect(haloDry);
            haloDry.connect(master);
            haloIn.connect(haloWet);
            haloWet.connect(convolver);
            session.haloIn = haloIn;

            // ---- Sub bass bus (dry, keeps the low end clean)
            const subIn = reg(ctx.createGain());
            subIn.gain.value = 0.9;
            subIn.connect(master);
            session.subIn = subIn;

            return session;
        }

        teardownSession(session) {
            session.sources.forEach((source) => {
                try { source.stop(); } catch (error) { /* already stopped */ }
            });
            session.sources.clear();
            session.nodes.forEach((node) => {
                try { node.disconnect(); } catch (error) { /* ignore */ }
            });
            session.nodes.length = 0;
            if (!this.playing && this.ctx && this.ctx.state === 'running') {
                this.ctx.suspend().catch(() => {});
            }
        }

        /* ------------------------------ Transport ------------------------------- */

        beginPlayback() {
            if (!this.enabled || !this.ctx || this.playing) return;
            if (this.ctx.state !== 'running') {
                this.armForGesture();
                return;
            }

            this.removeGestureListeners();
            this.playing = true;
            this.activated = true;
            this.session = this.createSession();

            const ctx = this.ctx;
            const now = ctx.currentTime;
            const gain = this.session.master.gain;
            gain.cancelScheduledValues(now);
            gain.setValueAtTime(0.0001, now);
            gain.linearRampToValueAtTime(MASTER_LEVEL, now + FADE_IN);

            this.nextChordTime = now + 0.5;
            this.chordIndex = 0;
            this.tick();
            this.timer = setInterval(() => this.tick(), TICK_MS);
            this.updateButton();
        }

        stopPlayback() {
            if (this.timer) {
                clearInterval(this.timer);
                this.timer = null;
            }
            const session = this.session;
            this.session = null;
            this.playing = false;

            if (session && this.ctx) {
                const now = this.ctx.currentTime;
                const gain = session.master.gain;
                if (typeof gain.cancelAndHoldAtTime === 'function') {
                    try { gain.cancelAndHoldAtTime(now); } catch (error) { gain.cancelScheduledValues(now); }
                } else {
                    gain.cancelScheduledValues(now);
                }
                const current = Math.max(gain.value, 0.0001);
                gain.setValueAtTime(current, now);
                gain.linearRampToValueAtTime(0.0001, now + FADE_OUT);
                setTimeout(() => this.teardownSession(session), (FADE_OUT + 0.35) * 1000);
            }
            this.updateButton();
        }

        tick() {
            const session = this.session;
            if (!this.playing || !session || !this.ctx) return;

            const now = this.ctx.currentTime;
            if (this.nextChordTime < now - 0.5) this.nextChordTime = now + 0.5;

            while (this.nextChordTime < now + SCHEDULE_AHEAD) {
                const chord = CHORDS[this.chordIndex];
                this.scheduleChord(session, chord, this.nextChordTime);
                this.chordIndex = (this.chordIndex + 1) % CHORDS.length;
                this.nextChordTime += CHORD_STEP;
            }
        }

        handleVisibilityChange() {
            if (!this.ctx || !this.activated) return;
            if (document.hidden) {
                if (this.ctx.state === 'running') this.ctx.suspend().catch(() => {});
            } else if (this.enabled && this.playing) {
                this.ctx.resume().catch(() => {});
            }
        }

        /* ------------------------------ Composition ----------------------------- */

        scheduleChord(session, chord, startTime) {
            const padCount = chord.pad.length;
            chord.pad.forEach((midi, noteIndex) => {
                const weight = PAD_WEIGHTS[noteIndex] || 1.0;
                const density = padCount <= 4 ? 1.06 : 0.94;
                this.schedulePadNote(session, midi, 0.048 * weight * density, startTime, noteIndex);
            });

            this.scheduleSub(session, chord.bass, startTime);

            const haloOffsets = [1.5, 6.0, 10.0];
            chord.halo.forEach((midi, index) => {
                this.scheduleHalo(session, midi, startTime + haloOffsets[index], index);
            });
        }

        schedulePadNote(session, midi, peak, startTime, voiceIndex) {
            const ctx = this.ctx;
            const frequency = midiToFreq(midi);
            const group = createVoiceGroup(session);
            const noteGain = group.node(ctx.createGain());
            noteGain.gain.value = 0;
            noteGain.connect(session.padIn);

            // Two slightly detuned voices, spread left and right.
            const spread = 0.18 + (voiceIndex % 3) * 0.12;
            const detunes = [-6.5 + (voiceIndex % 2) * 1.5, 6.5 - (voiceIndex % 2) * 1.2];
            [-spread, spread].forEach((pan, layer) => {
                const osc = group.source(ctx.createOscillator());
                osc.setPeriodicWave(this.warmWave);
                osc.frequency.value = frequency;
                osc.detune.value = detunes[layer];
                session.driftDepth.connect(osc.detune);
                group.onCleanup(() => session.driftDepth.disconnect(osc.detune));

                const panner = group.node(this.createPan(pan));
                osc.connect(panner);
                panner.connect(noteGain);

                osc.start(startTime);
                osc.stop(startTime + CHORD_STEP + ENVELOPE_OUT + 0.15);
            });

            noteGain.gain.setValueCurveAtTime(scaleCurve(CURVE_IN, peak), startTime, ENVELOPE_IN);
            noteGain.gain.setValueCurveAtTime(scaleCurve(CURVE_OUT, peak), startTime + CHORD_STEP, ENVELOPE_OUT);
        }

        scheduleSub(session, midi, startTime) {
            const ctx = this.ctx;
            const frequency = midiToFreq(midi);
            const group = createVoiceGroup(session);
            const gain = group.node(ctx.createGain());
            gain.gain.value = 0;
            gain.connect(session.subIn);

            const osc = group.source(ctx.createOscillator());
            osc.type = 'sine';
            osc.frequency.value = frequency;

            // A touch of second harmonic keeps the bass present on small speakers.
            const octave = group.source(ctx.createOscillator());
            octave.type = 'sine';
            octave.frequency.value = frequency * 2;
            const octaveGain = group.node(ctx.createGain());
            octaveGain.gain.value = 0.25;

            osc.connect(gain);
            octave.connect(octaveGain);
            octaveGain.connect(gain);

            const attack = ENVELOPE_IN + 1;
            const release = ENVELOPE_OUT + 1;
            const peak = 0.052;
            gain.gain.setValueCurveAtTime(scaleCurve(CURVE_IN, peak), startTime, attack);
            gain.gain.setValueCurveAtTime(scaleCurve(CURVE_OUT, peak), startTime + CHORD_STEP, release);

            [osc, octave].forEach((source) => {
                source.start(startTime);
                source.stop(startTime + CHORD_STEP + release + 0.2);
            });
        }

        scheduleHalo(session, midi, startTime, index) {
            const ctx = this.ctx;
            const frequency = midiToFreq(midi);
            const group = createVoiceGroup(session);
            const gain = group.node(ctx.createGain());
            gain.gain.value = 0;
            gain.connect(session.haloIn);

            const attack = 9.5;
            const release = 11;
            const peaks = [0.05, 0.04, 0.022];
            const peak = peaks[index] || peaks[peaks.length - 1];
            gain.gain.setValueCurveAtTime(scaleCurve(CURVE_IN, peak), startTime, attack);
            gain.gain.setValueCurveAtTime(scaleCurve(CURVE_OUT, peak), startTime + CHORD_STEP, release);

            // Two pure sines a few cents apart: a soft, singing halo.
            [[-4, -0.5], [5, 0.5]].forEach(([cents, pan]) => {
                const osc = group.source(ctx.createOscillator());
                osc.type = 'sine';
                osc.frequency.value = frequency;
                osc.detune.value = cents;
                const panner = group.node(this.createPan(pan));
                osc.connect(panner);
                panner.connect(gain);

                osc.start(startTime);
                osc.stop(startTime + CHORD_STEP + release + 0.2);
            });
        }
    }

    const init = () => {
        const button = document.getElementById('music-toggle');
        if (!button) return;
        window.HumanityAmbientMusic = new HumanityAmbientMusic(button);
    };

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init, { once: true });
    } else {
        init();
    }
})();
