// ============================================================
// SERPENT HQ — src/radio.js
// The HQ radio. A point object named "radio" on the map's
// "Objects" layer makes the radio interactable (main.ts wires
// the [E] action). E toggles it on/off; while on, music plays as
// AMBIENT audio (constant volume everywhere — HQ's mood system,
// not a positional speaker).
//
// MUSIC SOURCE (best one wins):
//   - Drop tracks at public/assets/audio/track-1.mp3, track-2.mp3,
//     track-3.mp3, ... (auto-detected, up to track-9). The radio
//     plays them as a playlist: each track fades out over its final
//     FADE_SECS seconds before the next one starts.
//   - Legacy: a single looping public/assets/audio/radio-loop.mp3.
//   - Otherwise it synthesizes the in-house SERPENT vamp below
//     (walking bass + vibraphone + brushed hats, A minor, swung
//     104 BPM, 8-bar form). Zero asset files, like the arcade sfx.
// ============================================================
(function () {
  var playing = false;
  var checking = false, fileMode = null; // null = unknown, true/false
  var audioEl = null;
  var TRACKS = []; // discovered /assets/audio/track-*.mp3 files, in order
  var trackIdx = 0;
  var FADE_SECS = 2.0; // fade-out before the next track starts
  var fadeTimer = null;

  // ---------- WebAudio vamp ----------
  var ctx = null, master = null, timer = null, noiseBuf = null;
  var step = 0, nextT = 0;
  var BPM = 104, BEAT = 60 / BPM;
  var midi = function (m) { return 440 * Math.pow(2, (m - 69) / 12); };

  // 8-bar form: Am Am Dm Dm Am Am E7 E7
  var FORM = ["Am", "Am", "Dm", "Dm", "Am", "Am", "E7", "E7"];
  var BASS = { Am: [45, 48, 52, 48], Dm: [50, 53, 57, 53], E7: [52, 56, 59, 56] };
  var STAB = { Am: [57, 60, 64], Dm: [62, 65, 69], E7: [64, 68, 71] };
  // [step, midi] per bar (8 eighth-steps per bar, swing feel)
  var MELODY = [
    [[0, 69], [4, 72], [6, 76]],
    [[0, 76], [2, 74], [4, 72], [6, 71]],
    [[0, 74], [4, 77], [6, 81]],
    [[0, 81], [2, 79], [4, 77], [6, 76]],
    [[0, 76], [4, 72], [6, 69]],
    [[0, 69], [2, 71], [4, 72], [6, 71]],
    [[0, 71], [4, 68], [6, 64]],
    [[0, 68], [2, 71], [4, 74], [6, 79]],
  ];

  function ensureCtx() {
    if (ctx) return;
    var AC = window.AudioContext || window.webkitAudioContext;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = 0.9;
    master.connect(ctx.destination);
    // one shared white-noise buffer for hats + rim
    noiseBuf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 0.2), ctx.sampleRate);
    var d = noiseBuf.getChannelData(0);
    for (var i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }

  // envelope helper: osc + gain, exponential decay, auto-cleanup
  function voice(type, freq, t, dur, vol, filter) {
    var o = ctx.createOscillator();
    o.type = type;
    o.frequency.value = freq;
    var g = ctx.createGain();
    var out = g;
    if (filter) { var f = ctx.createBiquadFilter(); f.type = filter.type; f.frequency.value = filter.freq; if (filter.q) f.Q.value = filter.q; g.connect(f); out = f; }
    o.connect(g);
    out.connect(master);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.start(t);
    o.stop(t + dur + 0.05);
    return o;
  }

  function bass(freq, t, dur) {
    var o = ctx.createOscillator();
    o.type = "triangle";
    o.frequency.setValueAtTime(freq, t);
    var g = ctx.createGain();
    o.connect(g); g.connect(master);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.38, t + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.start(t); o.stop(t + dur + 0.05);
  }

  function vibes(freq, t, dur) {
    var o = ctx.createOscillator();
    o.type = "sine";
    o.frequency.value = freq;
    // gentle vibrato: 5.5Hz LFO wobble on the pitch
    var lfo = ctx.createOscillator();
    lfo.frequency.value = 5.5;
    var lg = ctx.createGain();
    lg.gain.value = freq * 0.006;
    lfo.connect(lg); lg.connect(o.frequency);
    var g = ctx.createGain();
    o.connect(g); g.connect(master);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.3, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.start(t); o.stop(t + dur + 0.05);
    lfo.start(t); lfo.stop(t + dur + 0.05);
  }

  function hat(t, vol) {
    var s = ctx.createBufferSource();
    s.buffer = noiseBuf;
    var f = ctx.createBiquadFilter();
    f.type = "highpass"; f.frequency.value = 7000;
    var g = ctx.createGain();
    s.connect(f); f.connect(g); g.connect(master);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.04);
    s.start(t); s.stop(t + 0.06);
  }

  function rim(t) {
    var s = ctx.createBufferSource();
    s.buffer = noiseBuf;
    var f = ctx.createBiquadFilter();
    f.type = "bandpass"; f.frequency.value = 1800; f.Q.value = 2;
    var g = ctx.createGain();
    s.connect(f); f.connect(g); g.connect(master);
    g.gain.setValueAtTime(0.06, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
    s.start(t); s.stop(t + 0.08);
  }

  // one eighth-step of the vamp (swing: on-beat steps last 2/3
  // of the beat, off-beats 1/3 — lazy triplet feel)
  function scheduleStep(k, t) {
    var bar = Math.floor(k / 8) % FORM.length;
    var pos = k % 8;
    var chord = FORM[bar];
    var stepDur = (pos % 2 === 0 ? 2 / 3 : 1 / 3) * BEAT;
    if (pos % 2 === 0) bass(midi(BASS[chord][pos / 2]), t, BEAT * 0.55);
    for (var i = 0; i < MELODY[bar].length; i++) {
      if (MELODY[bar][i][0] === pos) vibes(midi(MELODY[bar][i][1]), t, stepDur * 1.6);
    }
    // chord stab on the second half of odd bars
    if (pos === 4 && bar % 2 === 1) {
      var st = STAB[chord];
      for (var j = 0; j < st.length; j++) voice("sawtooth", midi(st[j]), t, 0.22, 0.045, { type: "lowpass", freq: 1100 });
    }
    hat(t, pos % 4 === 0 ? 0.05 : 0.028);
    if (pos === 2 || pos === 6) rim(t);
  }

  function startLoop() {
    step = 0;
    nextT = ctx.currentTime + 0.1;
    timer = setInterval(function () {
      while (nextT < ctx.currentTime + 0.2) {
        scheduleStep(step, nextT);
        var pos = step % 8;
        nextT += (pos % 2 === 0 ? 2 / 3 : 1 / 3) * BEAT;
        step++;
      }
    }, 60);
  }

  // ---------- file mode (drop-in playlist) ----------
  function probe(url) {
    return fetch(url, { method: "HEAD" })
      .then(function (r) { return r.ok ? url : null; })
      .catch(function () { return null; });
  }
  function ensureFileMode(cb) {
    if (fileMode !== null) return cb(fileMode);
    if (checking) return;
    checking = true;
    var probes = [];
    for (var i = 1; i <= 9; i++) probes.push(probe("/assets/audio/track-" + i + ".mp3"));
    probes.push(probe("/assets/audio/radio-loop.mp3"));
    Promise.all(probes).then(function (found) {
      TRACKS = found.filter(Boolean); // track-1..n first, radio-loop last
      fileMode = TRACKS.length > 0;
      checking = false;
      cb(fileMode);
    });
  }
  // multi-file playlist? (a lone radio-loop.mp3 stays in legacy loop mode)
  function isPlaylist() { return TRACKS.length > 1 || (TRACKS.length === 1 && TRACKS[0].indexOf("radio-loop") < 0); }
  // smooth volume ramp on the audio element over secs seconds
  function fadeAudio(el, secs, toVol, done) {
    var v0 = el.volume, t0 = performance.now();
    (function tick() {
      var k = Math.min(1, (performance.now() - t0) / (secs * 1000));
      el.volume = v0 + (toVol - v0) * k;
      if (k < 1 && !el.paused) requestAnimationFrame(tick);
      else { el.volume = toVol; if (done) done(); }
    })();
  }
  // fade the current track out over its final FADE_SECS (resumes included)
  function scheduleFade(el) {
    if (fadeTimer) { clearTimeout(fadeTimer); fadeTimer = null; }
    if (!isPlaylist()) return;
    var dur = el.duration;
    if (!isFinite(dur)) return; // metadata not loaded yet
    var wait = Math.max(0, dur - el.currentTime - FADE_SECS);
    fadeTimer = setTimeout(function () { fadeAudio(el, FADE_SECS, 0); }, wait * 1000);
  }
  function playTrack(i) {
    trackIdx = ((i % TRACKS.length) + TRACKS.length) % TRACKS.length;
    audioEl.src = TRACKS[trackIdx];
    audioEl.volume = 0.55;
    audioEl.play().catch(function () { playing = false; });
  }

  function click(on) {
    // little mechanical dial click, same family as the arcade blips
    try {
      ensureCtx();
      var t = ctx.currentTime;
      voice("square", on ? 240 : 180, t, 0.05, 0.06, { type: "lowpass", freq: 2000 });
    } catch (e) { /* radio still toggles silently */ }
  }

  // ---------- public API (main.ts calls these) ----------
  // toggle() -> the new state (true = playing). Called from a user
  // gesture (the [E] key), so AudioContext autoplay policy is happy.
  function toggle() {
    playing = !playing;
    ensureFileMode(function (useFile) {
      if (useFile) {
        if (!audioEl) {
          audioEl = new Audio(TRACKS[0]);
          audioEl.volume = 0.55;
          // playlist: fade out near the end, then roll into the next track
          audioEl.addEventListener("loadedmetadata", function () { if (playing) scheduleFade(audioEl); });
          audioEl.addEventListener("ended", function () {
            if (playing && isPlaylist()) playTrack(trackIdx + 1);
          });
        }
        if (playing) {
          if (isPlaylist()) {
            if (!audioEl.src || audioEl.src === location.href) {
              playTrack(0); // first ever start (loadedmetadata schedules the fade)
            } else {
              // resume mid-track: volume was faded to 0 on pause, bring it
              // back (quick fade-in), then re-time the end-of-track fade
              audioEl.volume = 0;
              audioEl.play().catch(function () { playing = false; });
              fadeAudio(audioEl, 0.3, 0.55);
              scheduleFade(audioEl); // fade relative to remaining time
            }
          } else {
            audioEl.loop = true;
            audioEl.play().catch(function () { playing = false; });
          }
        } else {
          if (fadeTimer) { clearTimeout(fadeTimer); fadeTimer = null; }
          if (isPlaylist()) fadeAudio(audioEl, 0.4, 0, function () { audioEl.pause(); });
          else audioEl.pause();
        }
      } else {
        try {
          ensureCtx();
          if (playing) {
            if (ctx.state === "suspended") ctx.resume();
            master.gain.cancelScheduledValues(ctx.currentTime);
            master.gain.setValueAtTime(0.0001, ctx.currentTime);
            master.gain.exponentialRampToValueAtTime(0.9, ctx.currentTime + 0.4);
            startLoop();
          } else {
            clearInterval(timer);
            timer = null;
            master.gain.cancelScheduledValues(ctx.currentTime);
            master.gain.setValueAtTime(master.gain.value, ctx.currentTime);
            master.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.25);
          }
        } catch (e) { /* audio is a luxury, the game runs on */ }
      }
    });
    click(playing);
    return playing;
  }

  window.SERPENT_RADIO = { toggle: toggle, isPlaying: function () { return playing; } };
})();
