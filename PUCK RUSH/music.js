/* ==========================================================================
   PUCK RUSH — Original soundtrack
   --------------------------------------------------------------------------
   A fully procedural electronic score written for the game. No audio files,
   no libraries: every sound is synthesised live with the Web Audio API.

   Structure (32-bar loop, 112 BPM, A minor):
     bars  1-8   Intro       pads, arpeggio, bass enters
     bars  9-16  Groove A    drums, bass, arpeggio, lead melody
     bars 17-24  Groove B    harmony layer, claps, extra percussion
     bars 25-28  Breakdown   pads and a sparse melody
     bars 29-32  Build       drums, snare roll and riser into the loop

   Public API (window.PuckRushMusic):
     init(audioContext)   optional, reuse the game's AudioContext
     start()              start / resume the score
     stop(fadeSeconds)    fade out and stop
     setVolume(0..1)      music volume
     setDuck(0..1)        temporary mix multiplier (lower during play)
     getVolume()
     isPlaying()
   ========================================================================== */
(function (global) {
  'use strict';

  const BPM = 112;
  const BEAT = 60 / BPM;
  const STEP = BEAT / 4; // 16th note
  const STEPS_PER_BAR = 16;
  const BARS_PER_LOOP = 32;
  const LOOKAHEAD = 0.15; // seconds scheduled ahead
  const TICK_MS = 25;

  let ctx = null;
  let graph = null;
  let noiseBuffer = null;
  let playing = false;
  let timer = null;
  let nextStepTime = 0;
  let stepIndex = 0;
  let volume = 0.55;
  let duck = 1;

  const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

  function num(value, fallback) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : fallback;
  }

  const midi = (note) => 440 * Math.pow(2, (note - 69) / 12);

  function makeNoiseBuffer() {
    const length = Math.floor(ctx.sampleRate * 2);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i += 1) data[i] = Math.random() * 2 - 1;
    return buffer;
  }

  function makeImpulse(seconds, decay) {
    const rate = ctx.sampleRate;
    const length = Math.floor(rate * seconds);
    const impulse = ctx.createBuffer(2, length, rate);
    for (let channel = 0; channel < 2; channel += 1) {
      const data = impulse.getChannelData(channel);
      for (let i = 0; i < length; i += 1) {
        const t = i / length;
        const fadeIn = Math.min(1, i / (rate * 0.012));
        data[i] = (Math.random() * 2 - 1) * Math.pow(1 - t, decay) * fadeIn;
      }
    }
    return impulse;
  }

  function pan(value) {
    if (ctx.createStereoPanner) {
      const node = ctx.createStereoPanner();
      node.pan.value = clamp(value, -1, 1);
      return node;
    }
    return ctx.createGain();
  }

  function connectSend(source, destination, amount) {
    const send = ctx.createGain();
    send.gain.value = amount;
    source.connect(send);
    send.connect(destination);
    return send;
  }

  function buildGraph() {
    if (graph || !ctx) return;

    const master = ctx.createGain();
    master.gain.value = 0.0001;

    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -18;
    compressor.knee.value = 20;
    compressor.ratio.value = 3.5;
    compressor.attack.value = 0.006;
    compressor.release.value = 0.24;

    master.connect(compressor);
    compressor.connect(ctx.destination);

    // Hall reverb built from a generated impulse response.
    const reverb = ctx.createConvolver();
    reverb.buffer = makeImpulse(3.4, 2.4);
    const reverbReturn = ctx.createGain();
    reverbReturn.gain.value = 0.55;
    reverb.connect(reverbReturn);
    reverbReturn.connect(master);

    // Tempo-synced dotted-eighth delay.
    const delay = ctx.createDelay(2);
    delay.delayTime.value = BEAT * 0.75;
    const delayTone = ctx.createBiquadFilter();
    delayTone.type = 'lowpass';
    delayTone.frequency.value = 2600;
    const delayFeedback = ctx.createGain();
    delayFeedback.gain.value = 0.3;
    const delayReturn = ctx.createGain();
    delayReturn.gain.value = 0.45;
    delay.connect(delayTone);
    delayTone.connect(delayFeedback);
    delayFeedback.connect(delay);
    delayTone.connect(delayReturn);
    delayReturn.connect(master);

    // Instrument buses.
    const drums = ctx.createGain();
    drums.gain.value = 0.85;
    drums.connect(master);

    // Bass and keys share a side-chain bus ducked by the kick.
    const sidechain = ctx.createGain();
    sidechain.gain.value = 1;
    sidechain.connect(master);

    const bass = ctx.createGain();
    bass.gain.value = 0.8;
    bass.connect(sidechain);

    const keys = ctx.createGain();
    keys.gain.value = 0.5;
    keys.connect(sidechain);
    connectSend(keys, reverb, 0.5);
    connectSend(keys, delay, 0.16);

    const lead = ctx.createGain();
    lead.gain.value = 0.45;
    lead.connect(master);
    connectSend(lead, reverb, 0.45);
    connectSend(lead, delay, 0.38);

    graph = {
      master,
      compressor,
      reverb,
      delay,
      drums,
      sidechain,
      bass,
      keys,
      lead,
    };

    applyLevel(true);
  }

  /* ------------------------------------------------------------------------
     Drum kit
     ------------------------------------------------------------------------ */
  function sidechainHit(t, amount) {
    if (!graph) return;
    const gain = graph.sidechain.gain;
    gain.setTargetAtTime(1 - 0.5 * amount, t, 0.008);
    gain.setTargetAtTime(1, t + 0.055, 0.09);
  }

  function kick(t, velocity) {
    const vel = clamp(num(velocity, 1), 0, 1);

    const body = ctx.createOscillator();
    const bodyGain = ctx.createGain();
    body.type = 'sine';
    body.frequency.setValueAtTime(150, t);
    body.frequency.exponentialRampToValueAtTime(46, t + 0.12);
    bodyGain.gain.setValueAtTime(0.0001, t);
    bodyGain.gain.exponentialRampToValueAtTime(0.9 * vel, t + 0.005);
    bodyGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.42);
    body.connect(bodyGain);
    bodyGain.connect(graph.drums);
    body.start(t);
    body.stop(t + 0.46);

    // Short click so the kick still reads on small speakers.
    const click = ctx.createOscillator();
    const clickGain = ctx.createGain();
    click.type = 'triangle';
    click.frequency.setValueAtTime(1400, t);
    click.frequency.exponentialRampToValueAtTime(320, t + 0.025);
    clickGain.gain.setValueAtTime(0.12 * vel, t);
    clickGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.035);
    click.connect(clickGain);
    clickGain.connect(graph.drums);
    click.start(t);
    click.stop(t + 0.05);

    sidechainHit(t, vel);
  }

  function snare(t, velocity) {
    const vel = clamp(num(velocity, 1), 0, 1);

    const noise = ctx.createBufferSource();
    noise.buffer = noiseBuffer;
    const band = ctx.createBiquadFilter();
    band.type = 'bandpass';
    band.frequency.value = 1900;
    band.Q.value = 0.9;
    const noiseGain = ctx.createGain();
    noiseGain.gain.setValueAtTime(0.0001, t);
    noiseGain.gain.exponentialRampToValueAtTime(0.5 * vel, t + 0.003);
    noiseGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.2);
    noise.connect(band);
    band.connect(noiseGain);
    noiseGain.connect(graph.drums);
    connectSend(noiseGain, graph.reverb, 0.22);
    noise.start(t, Math.random() * 1.5);
    noise.stop(t + 0.24);

    const osc = ctx.createOscillator();
    const oscGain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(210, t);
    osc.frequency.exponentialRampToValueAtTime(150, t + 0.09);
    oscGain.gain.setValueAtTime(0.28 * vel, t);
    oscGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.13);
    osc.connect(oscGain);
    oscGain.connect(graph.drums);
    osc.start(t);
    osc.stop(t + 0.15);
  }

  function hat(t, velocity, open) {
    const vel = clamp(num(velocity, 1), 0, 1);
    const length = open ? 0.22 : 0.045;

    const noise = ctx.createBufferSource();
    noise.buffer = noiseBuffer;
    const high = ctx.createBiquadFilter();
    high.type = 'highpass';
    high.frequency.value = 7600;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(0.18 * vel, t + 0.002);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + length);
    noise.connect(high);
    high.connect(gain);
    gain.connect(graph.drums);
    noise.start(t, Math.random() * 1.2);
    noise.stop(t + length + 0.02);
  }

  function shaker(t, velocity) {
    const vel = clamp(num(velocity, 0.25), 0, 1);

    const noise = ctx.createBufferSource();
    noise.buffer = noiseBuffer;
    const band = ctx.createBiquadFilter();
    band.type = 'bandpass';
    band.frequency.value = 6200;
    band.Q.value = 1.6;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(0.1 * vel, t + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.07);
    noise.connect(band);
    band.connect(gain);
    gain.connect(graph.drums);
    noise.start(t, Math.random() * 1.5);
    noise.stop(t + 0.09);
  }

  function clap(t, velocity) {
    const vel = clamp(num(velocity, 0.7), 0, 1);
    for (let i = 0; i < 3; i += 1) {
      const when = t + i * 0.011;
      const noise = ctx.createBufferSource();
      noise.buffer = noiseBuffer;
      const band = ctx.createBiquadFilter();
      band.type = 'bandpass';
      band.frequency.value = 1250;
      band.Q.value = 1.3;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, when);
      gain.gain.exponentialRampToValueAtTime(0.2 * vel, when + 0.002);
      gain.gain.exponentialRampToValueAtTime(0.0001, when + 0.085);
      noise.connect(band);
      band.connect(gain);
      gain.connect(graph.drums);
      connectSend(gain, graph.reverb, 0.3);
      noise.start(when, Math.random() * 1.5);
      noise.stop(when + 0.1);
    }
  }

  function crash(t, velocity) {
    const vel = clamp(num(velocity, 1), 0, 1);

    const noise = ctx.createBufferSource();
    noise.buffer = noiseBuffer;
    noise.loop = true;
    const high = ctx.createBiquadFilter();
    high.type = 'highpass';
    high.frequency.value = 4200;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(0.2 * vel, t + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 1.3);
    noise.connect(high);
    high.connect(gain);
    gain.connect(graph.drums);
    connectSend(gain, graph.reverb, 0.4);
    noise.start(t, Math.random() * 0.5);
    noise.stop(t + 1.35);
  }

  function riser(t, duration) {
    const noise = ctx.createBufferSource();
    noise.buffer = noiseBuffer;
    noise.loop = true;
    const band = ctx.createBiquadFilter();
    band.type = 'bandpass';
    band.Q.value = 1.4;
    band.frequency.setValueAtTime(280, t);
    band.frequency.exponentialRampToValueAtTime(7200, t + duration);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(0.16, t + duration * 0.9);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + duration);
    noise.connect(band);
    band.connect(gain);
    gain.connect(graph.drums);
    connectSend(gain, graph.reverb, 0.35);
    noise.start(t, Math.random());
    noise.stop(t + duration + 0.05);
  }

  /* ------------------------------------------------------------------------
     Pitched instruments
     ------------------------------------------------------------------------ */
  function bassNote(note, t, duration, velocity) {
    const vel = clamp(num(velocity, 1), 0, 1);
    const freq = midi(note);

    const saw = ctx.createOscillator();
    saw.type = 'sawtooth';
    saw.frequency.value = freq;

    const sub = ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.value = freq;

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.value = 5;
    filter.frequency.setValueAtTime(240, t);
    filter.frequency.exponentialRampToValueAtTime(820 + freq, t + 0.055);
    filter.frequency.exponentialRampToValueAtTime(240, t + duration);

    const gain = ctx.createGain();
    const peak = 0.26 * vel;
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(peak, t + 0.012);
    gain.gain.setValueAtTime(peak * 0.82, t + Math.max(0.03, duration * 0.55));
    gain.gain.exponentialRampToValueAtTime(0.0001, t + duration);

    saw.connect(filter);
    sub.connect(filter);
    filter.connect(gain);
    gain.connect(graph.bass);

    saw.start(t);
    saw.stop(t + duration + 0.03);
    sub.start(t);
    sub.stop(t + duration + 0.03);
  }

  function padChord(t, bar, velocity) {
    const chord = CHORDS[bar % 8];
    const vel = clamp(num(velocity, 1), 0, 1);
    const duration = BEAT * 4 + 0.8;

    chord.tones.forEach((note, index) => {
      const freq = midi(note);
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.Q.value = 0.8;
      filter.frequency.setValueAtTime(650, t);
      filter.frequency.linearRampToValueAtTime(1650, t + duration * 0.7);

      const gain = ctx.createGain();
      const peak = 0.026 * vel;
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(peak, t + 0.65);
      gain.gain.setValueAtTime(peak, t + duration * 0.62);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + duration);

      const output = pan((index - 1.5) * 0.32);
      filter.connect(gain);
      gain.connect(output);
      output.connect(graph.keys);

      [-7, 0, 7].forEach((detune) => {
        const osc = ctx.createOscillator();
        osc.type = 'sawtooth';
        osc.frequency.value = freq;
        osc.detune.value = detune;
        osc.connect(filter);
        osc.start(t);
        osc.stop(t + duration + 0.05);
      });
    });

    // Root reinforcement one octave down.
    const rootOsc = ctx.createOscillator();
    const rootGain = ctx.createGain();
    rootOsc.type = 'sine';
    rootOsc.frequency.value = midi(chord.root);
    rootGain.gain.setValueAtTime(0.0001, t);
    rootGain.gain.linearRampToValueAtTime(0.03 * vel, t + 0.5);
    rootGain.gain.setValueAtTime(0.03 * vel, t + duration * 0.6);
    rootGain.gain.exponentialRampToValueAtTime(0.0001, t + duration);
    rootOsc.connect(rootGain);
    rootGain.connect(graph.keys);
    rootOsc.start(t);
    rootOsc.stop(t + duration + 0.05);
  }

  function leadNote(note, t, duration, velocity, panValue) {
    const vel = clamp(num(velocity, 1), 0, 1);
    const freq = midi(note);

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.value = 1.1;
    filter.frequency.setValueAtTime(3200, t);
    filter.frequency.linearRampToValueAtTime(5200, t + 0.08);
    filter.frequency.exponentialRampToValueAtTime(2600, t + duration);

    const gain = ctx.createGain();
    const peak = 0.15 * vel;
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.linearRampToValueAtTime(peak, t + 0.02);
    gain.gain.linearRampToValueAtTime(peak * 0.78, t + 0.14);
    gain.gain.setValueAtTime(peak * 0.78, t + Math.max(0.16, duration * 0.7));
    gain.gain.exponentialRampToValueAtTime(0.0001, t + duration);

    const output = pan(panValue || 0);
    filter.connect(gain);
    gain.connect(output);
    output.connect(graph.lead);

    const main = ctx.createOscillator();
    main.type = 'triangle';
    main.frequency.value = freq;

    const edge = ctx.createOscillator();
    edge.type = 'sawtooth';
    edge.frequency.value = freq;
    edge.detune.value = 7;
    const edgeGain = ctx.createGain();
    edgeGain.gain.value = 0.28;

    // Gentle vibrato for a vocal, analog-style lead.
    const vibrato = ctx.createOscillator();
    const vibratoGain = ctx.createGain();
    vibrato.frequency.value = 5.1;
    vibratoGain.gain.value = freq * 0.006;
    vibrato.connect(vibratoGain);
    vibratoGain.connect(main.frequency);
    vibratoGain.connect(edge.frequency);

    main.connect(filter);
    edge.connect(edgeGain);
    edgeGain.connect(filter);

    main.start(t);
    main.stop(t + duration + 0.05);
    edge.start(t);
    edge.stop(t + duration + 0.05);
    vibrato.start(t);
    vibrato.stop(t + duration + 0.05);
  }

  function pluck(note, t, velocity, panValue) {
    const vel = clamp(num(velocity, 1), 0, 1);
    const freq = midi(note);

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(5200, t);
    filter.frequency.exponentialRampToValueAtTime(850, t + 0.22);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(0.1 * vel, t + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.28);

    const output = pan(panValue || 0);
    filter.connect(gain);
    gain.connect(output);
    output.connect(graph.keys);

    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.value = freq;

    const shimmer = ctx.createOscillator();
    shimmer.type = 'sine';
    shimmer.frequency.value = freq * 2;
    const shimmerGain = ctx.createGain();
    shimmerGain.gain.value = 0.22;

    osc.connect(filter);
    shimmer.connect(shimmerGain);
    shimmerGain.connect(filter);

    osc.start(t);
    osc.stop(t + 0.3);
    shimmer.start(t);
    shimmer.stop(t + 0.3);
  }

  /* ------------------------------------------------------------------------
     Composition
     ------------------------------------------------------------------------
     One chord per bar, eight-bar phrase:
       Am9 | Fmaj7 | Cmaj7 | G6 | Am9 | Fmaj7 | Dm7 | E7
     The phrase repeats four times with a different arrangement each time.
     ------------------------------------------------------------------------ */
  const CHORDS = [
    { root: 45, tones: [57, 60, 64, 71], harm: 3 }, // Am9
    { root: 41, tones: [53, 57, 60, 64], harm: 4 }, // Fmaj7
    { root: 48, tones: [55, 60, 64, 71], harm: 4 }, // Cmaj7
    { root: 43, tones: [55, 59, 62, 64], harm: 4 }, // G6
    { root: 45, tones: [57, 60, 64, 71], harm: 3 }, // Am9
    { root: 41, tones: [53, 57, 60, 64], harm: 4 }, // Fmaj7
    { root: 50, tones: [62, 65, 69, 72], harm: 3 }, // Dm7
    { root: 40, tones: [52, 56, 59, 62], harm: 3 }, // E7
  ];

  // Lead melody, written on a 16th-note grid: [beat, duration, midi note].
  const MELODY = [
    // bar 1 — Am
    [[0, 0.5, 69], [0.5, 0.5, 72], [1, 1, 76], [2, 0.5, 74], [2.5, 0.5, 72], [3, 1, 71]],
    // bar 2 — F
    [[0, 0.75, 69], [0.75, 0.25, 72], [1, 1.5, 77], [2.5, 0.5, 76], [3, 1, 72]],
    // bar 3 — C
    [[0, 0.5, 67], [0.5, 0.5, 72], [1, 0.5, 76], [1.5, 1.5, 79], [3, 0.5, 76], [3.5, 0.5, 74]],
    // bar 4 — G
    [[0, 1, 74], [1, 0.5, 71], [1.5, 0.5, 67], [2, 1, 69], [3, 1, 71]],
    // bar 5 — Am
    [[0, 0.5, 76], [0.5, 1, 81], [1.5, 0.5, 79], [2, 0.5, 76], [2.5, 0.5, 74], [3, 1, 72]],
    // bar 6 — F
    [[0, 0.5, 72], [0.5, 1, 77], [1.5, 0.5, 76], [2, 1, 72], [3, 1, 69]],
    // bar 7 — Dm
    [[0, 0.5, 74], [0.5, 0.5, 77], [1, 1, 81], [2, 0.5, 79], [2.5, 0.5, 77], [3, 1, 76]],
    // bar 8 — E7
    [[0, 1, 76], [1, 1, 80], [2, 1.5, 83]],
  ];

  // Bass groove: [beat, semitone offset from root, duration, velocity].
  const BASS_PATTERN = [
    [0, 0, 0.45, 1],
    [0.75, 0, 0.2, 0.65],
    [1.5, 12, 0.25, 0.8],
    [2, 0, 0.45, 0.95],
    [2.75, 7, 0.2, 0.6],
    [3.5, 12, 0.35, 0.85],
  ];

  const ARP_SOFT = [0, 2, 4, 2];
  const ARP_FULL = [0, 1, 2, 3, 4, 5, 4, 3, 2, 1, 2, 3, 4, 3, 2, 1];

  const MELODY_STEPS = MELODY.map((bar) => {
    const map = {};
    bar.forEach(([beat, duration, note]) => {
      const step = Math.round(beat * 4);
      if (!map[step]) map[step] = [];
      map[step].push({ duration, note });
    });
    return map;
  });

  function arrange(bar) {
    if (bar < 4) {
      return { pad: 1, arp: 'soft', bass: 0, drums: null, lead: 0 };
    }
    if (bar < 8) {
      return { pad: 1, arp: 'soft', bass: 0.85, drums: 'lite', lead: bar >= 6 ? 0.6 : 0 };
    }
    if (bar < 16) {
      return { pad: 1, arp: 'full', bass: 1, drums: 'full', lead: 1 };
    }
    if (bar < 24) {
      return { pad: 1, arp: 'full', bass: 1, drums: 'full2', lead: 1, harmony: true };
    }
    if (bar < 28) {
      return {
        pad: 1.2,
        arp: 'soft',
        bass: 0.45,
        drums: null,
        lead: bar >= 26 ? 0.65 : 0,
        harmony: true,
      };
    }
    return { pad: 1, arp: 'full', bass: 1, drums: 'build', lead: 1 };
  }

  /* ------------------------------------------------------------------------
     Sequencer
     ------------------------------------------------------------------------ */
  function scheduleDrums(bar, stepInBar, t, style) {
    if (style === 'lite') {
      if (stepInBar === 0 || stepInBar === 8) kick(t, 0.75);
      if (stepInBar % 4 === 0) hat(t, stepInBar === 0 ? 0.6 : 0.4);
      return;
    }

    if (style === 'full' || style === 'full2') {
      if (stepInBar === 0 || stepInBar === 4 || stepInBar === 8 || stepInBar === 12) {
        kick(t, stepInBar === 0 ? 1 : 0.88);
      }
      if (style === 'full2' && stepInBar === 11) kick(t, 0.5);
      if (stepInBar === 4 || stepInBar === 12) {
        snare(t, 0.85);
        if (style === 'full2') clap(t, 0.6);
      }
      if (stepInBar % 2 === 0) hat(t, stepInBar % 4 === 0 ? 0.55 : 0.34);
      if (stepInBar === 14) hat(t, 0.45, true);
      if (style === 'full2' && stepInBar % 2 === 1) shaker(t, 0.3);
      return;
    }

    if (style === 'build') {
      // Last bar: snare roll and riser straight into the loop.
      if (bar === 31) {
        if (stepInBar === 0) {
          kick(t, 1);
          riser(t, BEAT * 4);
        }
        snare(t, 0.2 + (stepInBar / 15) * 0.75);
        if (stepInBar % 2 === 0) hat(t, 0.4);
        return;
      }

      if (stepInBar === 0 || stepInBar === 4 || stepInBar === 8 || stepInBar === 12) {
        kick(t, stepInBar === 0 ? 1 : 0.9);
      }
      if (stepInBar === 4 || stepInBar === 12) snare(t, 0.85);
      if (stepInBar % 2 === 0) hat(t, stepInBar % 4 === 0 ? 0.55 : 0.34);
      if (bar === 30 && stepInBar >= 8) {
        snare(t, 0.15 + ((stepInBar - 8) / 7) * 0.35);
      }
    }
  }

  function scheduleStep(step, t) {
    const bar = Math.floor(step / STEPS_PER_BAR) % BARS_PER_LOOP;
    const stepInBar = step % STEPS_PER_BAR;
    const barInPhrase = bar % 8;
    const chord = CHORDS[barInPhrase];
    const arrangement = arrange(bar);

    if (stepInBar === 0) {
      padChord(t, bar, arrangement.pad);
      if (bar === 8 || bar === 16 || bar === 28) crash(t, 0.9);
    }

    if (arrangement.bass) {
      BASS_PATTERN.forEach(([beat, offset, duration, velocity]) => {
        if (Math.round(beat * 4) === stepInBar) {
          bassNote(chord.root + offset, t, duration * BEAT, velocity * arrangement.bass);
        }
      });
    }

    if (arrangement.arp) {
      const pool = chord.tones.concat(chord.tones.map((note) => note + 12));
      if (arrangement.arp === 'soft') {
        if (stepInBar % 2 === 0) {
          const index = ARP_SOFT[(stepInBar / 2) % ARP_SOFT.length];
          pluck(pool[index], t, 0.34, stepInBar % 4 === 0 ? -0.25 : 0.25);
        }
      } else if (stepInBar !== 15) {
        const index = ARP_FULL[stepInBar] % pool.length;
        pluck(pool[index], t, stepInBar % 4 === 0 ? 0.5 : 0.3, stepInBar % 2 === 0 ? -0.3 : 0.3);
      }
    }

    if (arrangement.drums) {
      scheduleDrums(bar, stepInBar, t, arrangement.drums);
    }

    if (arrangement.lead) {
      const events = MELODY_STEPS[barInPhrase][stepInBar];
      if (events) {
        events.forEach(({ duration, note }) => {
          leadNote(
            note,
            t,
            Math.max(0.12, duration * BEAT * 0.94),
            arrangement.lead,
            stepInBar % 2 ? 0.14 : -0.14
          );
          if (arrangement.harmony) {
            leadNote(
              note - chord.harm,
              t,
              Math.max(0.1, duration * BEAT * 0.9),
              arrangement.lead * 0.32,
              -0.24
            );
          }
        });
      }
    }
  }

  function scheduler() {
    if (!playing || !ctx) return;
    while (nextStepTime < ctx.currentTime + LOOKAHEAD) {
      scheduleStep(stepIndex, nextStepTime);
      stepIndex = (stepIndex + 1) % (BARS_PER_LOOP * STEPS_PER_BAR);
      nextStepTime += STEP;
    }
  }

  /* ------------------------------------------------------------------------
     Transport
     ------------------------------------------------------------------------ */
  function ensureContext(external) {
    if (external && external.createGain && external.destination) {
      if (external !== ctx) {
        ctx = external;
        graph = null;
        noiseBuffer = null;
      }
    } else if (!ctx) {
      const AudioCtor = global.AudioContext || global.webkitAudioContext;
      if (!AudioCtor) return null;
      ctx = new AudioCtor();
    }

    if (!noiseBuffer) noiseBuffer = makeNoiseBuffer();
    buildGraph();
    return ctx;
  }

  function targetLevel() {
    if (!playing) return 0.0001;
    const shaped = Math.pow(clamp(volume, 0, 1), 1.35) * 0.9;
    return Math.max(0.0001, shaped * clamp(duck, 0, 1));
  }

  function applyLevel(immediate) {
    if (!graph || !ctx) return;
    const gain = graph.master.gain;
    const now = ctx.currentTime;
    gain.cancelScheduledValues(now);
    if (immediate) {
      gain.setValueAtTime(targetLevel(), now);
    } else {
      gain.setTargetAtTime(targetLevel(), now, 0.1);
    }
  }

  function start() {
    ensureContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') ctx.resume();
    buildGraph();

    if (playing) {
      applyLevel();
      return;
    }

    playing = true;
    stepIndex = 0;
    nextStepTime = ctx.currentTime + 0.12;

    const gain = graph.master.gain;
    const now = ctx.currentTime;
    gain.cancelScheduledValues(now);
    gain.setValueAtTime(0.0001, now);
    gain.linearRampToValueAtTime(targetLevel(), now + 1.1);

    clearInterval(timer);
    timer = setInterval(scheduler, TICK_MS);
    scheduler();
  }

  function stop(fadeSeconds) {
    playing = false;
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
    if (!graph || !ctx) return;

    const fade = Math.max(0.05, num(fadeSeconds, 0.6));
    const gain = graph.master.gain;
    const now = ctx.currentTime;
    gain.cancelScheduledValues(now);
    gain.setTargetAtTime(0.0001, now, fade / 4);
  }

  const api = {
    init(context) {
      ensureContext(context);
      return api;
    },
    start,
    stop,
    setVolume(value) {
      volume = clamp(num(value, volume), 0, 1);
      applyLevel();
      return volume;
    },
    getVolume() {
      return volume;
    },
    setDuck(value) {
      duck = clamp(num(value, duck), 0, 1);
      applyLevel();
      return duck;
    },
    isPlaying() {
      return playing;
    },
  };

  global.PuckRushMusic = api;
})(window);
