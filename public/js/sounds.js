// All sound effects are synthesized on the fly with the WebAudio API —
// no audio files, no extra dependencies. Falls back to silent no-ops if
// WebAudio isn't available.
(function () {
  const STORAGE_KEY = 'ttl_muted';
  let ctx = null;
  let muted = localStorage.getItem(STORAGE_KEY) === '1';

  function ensureCtx() {
    if (ctx) return ctx;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
    return ctx;
  }

  function tone(freq, startOffset, duration, opts) {
    opts = opts || {};
    const c = ensureCtx();
    if (!c || muted) return;
    if (c.state === 'suspended') c.resume();

    const t0 = c.currentTime + (startOffset || 0);
    const osc = c.createOscillator();
    const gain = c.createGain();
    osc.type = opts.type || 'sine';
    osc.frequency.setValueAtTime(freq, t0);
    if (opts.slideTo) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(1, opts.slideTo), t0 + duration);
    }
    const peak = opts.volume != null ? opts.volume : 0.16;
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.exponentialRampToValueAtTime(peak, t0 + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);

    osc.connect(gain).connect(c.destination);
    osc.start(t0);
    osc.stop(t0 + duration + 0.02);
  }

  const SFX = {
    click() {
      tone(520, 0, 0.07, { type: 'sine', volume: 0.1 });
    },
    join() {
      tone(440, 0, 0.09, { type: 'triangle', volume: 0.12 });
      tone(660, 0.08, 0.12, { type: 'triangle', volume: 0.12 });
    },
    vote() {
      tone(300, 0, 0.05, { type: 'square', volume: 0.08 });
      tone(500, 0.04, 0.08, { type: 'square', volume: 0.08 });
    },
    tick() {
      tone(880, 0, 0.045, { type: 'square', volume: 0.07 });
    },
    tickUrgent() {
      tone(1046, 0, 0.06, { type: 'square', volume: 0.11 });
    },
    truth() {
      tone(523.25, 0, 0.16, { type: 'sine', volume: 0.14 });
      tone(659.25, 0.05, 0.18, { type: 'sine', volume: 0.14 });
      tone(783.99, 0.1, 0.22, { type: 'sine', volume: 0.14 });
    },
    lie() {
      tone(300, 0, 0.22, { type: 'sawtooth', volume: 0.12, slideTo: 120 });
    },
    points() {
      tone(660, 0, 0.08, { type: 'triangle', volume: 0.12 });
      tone(880, 0.07, 0.08, { type: 'triangle', volume: 0.12 });
      tone(1100, 0.14, 0.12, { type: 'triangle', volume: 0.12 });
    },
    start() {
      tone(392, 0, 0.1, { type: 'triangle', volume: 0.13 });
      tone(523.25, 0.1, 0.1, { type: 'triangle', volume: 0.13 });
      tone(659.25, 0.2, 0.16, { type: 'triangle', volume: 0.13 });
    },
    gameover() {
      [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => {
        tone(f, i * 0.12, 0.28, { type: 'triangle', volume: 0.13 });
      });
    },
    error() {
      tone(220, 0, 0.18, { type: 'sawtooth', volume: 0.1, slideTo: 110 });
    },
  };

  function play(name) {
    if (SFX[name]) SFX[name]();
  }

  function isMuted() { return muted; }
  function setMuted(val) {
    muted = !!val;
    localStorage.setItem(STORAGE_KEY, muted ? '1' : '0');
  }
  function toggleMuted() {
    setMuted(!muted);
    return muted;
  }

  window.Sounds = { play, isMuted, setMuted, toggleMuted };
})();
