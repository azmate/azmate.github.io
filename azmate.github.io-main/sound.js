// AZMATE — daş səsləri (WebAudio). Xarici fayl lazım deyil, GitHub Pages-də işləyir.
// Taxta "tıq" üçün qısa küy partlayışı (filtrdən keçmiş) + alçaq vuruş tonu istifadə olunur.
let ctx = null, master = null, noiseBuf = null, muted = false;
export function setMuted(v) { muted = !!v; }

function build(c) {
  ctx = c;
  master = ctx.createGain();
  master.gain.value = 0.6;
  const comp = ctx.createDynamicsCompressor(); // pik səsləri yumşaldır, təhrif olmasın
  comp.threshold.value = -10; comp.knee.value = 20; comp.ratio.value = 6;
  comp.attack.value = 0.002; comp.release.value = 0.1;
  master.connect(comp); comp.connect(ctx.destination);
  const n = Math.floor(ctx.sampleRate * 0.25);
  noiseBuf = ctx.createBuffer(1, n, ctx.sampleRate);
  const d = noiseBuf.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
}
export function __useContext(c) { build(c); } // yalnız sınaq üçün

function ready() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    build(new AC());
  }
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  return true;
}

function env(g, t, peak, dur) {
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(peak, t + 0.003);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
}
function tone(freq, dur, type = 'sine', peak = 0.4, when = 0, endFreq = 0) {
  const t = ctx.currentTime + when, o = ctx.createOscillator(), g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (endFreq) o.frequency.exponentialRampToValueAtTime(endFreq, t + dur);
  env(g, t, peak, dur);
  o.connect(g); g.connect(master);
  o.start(t); o.stop(t + dur + 0.03);
}
function hit(freq, q, dur, peak, when = 0) {
  const t = ctx.currentTime + when, s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
  s.buffer = noiseBuf;
  f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = q;
  env(g, t, peak, dur);
  s.connect(f); f.connect(g); g.connect(master);
  s.start(t); s.stop(t + dur + 0.03);
}
const play = fn => { if (muted) return; try { if (ready()) fn(); } catch { /* səs xətası oyunu pozmasın */ } };

export function unlock() { try { ready(); } catch { /* */ } }

export function move(capture = false, check = false) {
  play(() => {
    if (capture) {
      hit(900, 0.9, 0.10, 0.9);
      tone(150, 0.14, 'triangle', 0.7, 0, 70);
      hit(1800, 1.0, 0.06, 0.45, 0.045);
    } else {
      hit(1500, 1.2, 0.07, 0.65);
      tone(210, 0.09, 'sine', 0.55, 0, 120);
    }
    if (check) { tone(740, 0.10, 'sine', 0.28, 0.08); tone(988, 0.14, 'sine', 0.24, 0.17); }
  });
}
export function castle() {
  play(() => { hit(1500, 1.2, 0.07, 0.6, 0.10); tone(210, 0.09, 'sine', 0.5, 0.10, 120); });
}
export function promotion() {
  play(() => { [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.14, 'triangle', 0.3, 0.08 + i * 0.07)); });
}
export function gameEnd(win = false) {
  play(() => { (win ? [523, 659, 784] : [392, 330, 262]).forEach((f, i) => tone(f, 0.22, 'triangle', 0.32, i * 0.12)); });
}

// Brauzerlər (xüsusilə iPhone/Safari) səsi yalnız toxunuşdan sonra açır: ilk bir neçə toxunuşda aktiv edirik.
const EVS = ['pointerdown', 'pointerup', 'touchstart', 'touchend', 'click', 'keydown'];
const arm = () => {
  try { ready(); } catch { /* */ }
  if (ctx && ctx.state === 'running') EVS.forEach(e => document.removeEventListener(e, arm, true));
};
if (typeof document !== 'undefined') EVS.forEach(e => document.addEventListener(e, arm, true));
