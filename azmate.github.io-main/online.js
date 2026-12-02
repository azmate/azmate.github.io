import { Net } from './network.js';
import { t } from './i18n.js';

const SQ = /^[a-h][1-8]$/;
const RESULTS = new Set(['resigned', 'timeout', 'agreed', 'checkmate', 'stalemate', 'insufficient', 'repetition', 'fifty']);
const other = c => (c === 'w' ? 'b' : 'w');
const rid = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), b => (b % 36).toString(36)).join('');

/**
 * Onlayn sessiya: protokol, doğrulama və UI. Şahmat məntiqi x (main.js) vasitəsilə işləyir.
 * Şəbəkədən gələn heç nə etibar olunmur: hər gediş chess.js ilə yoxlanır.
 */
export function createOnline(x) {
  const { $ } = x;
  const dlg = $('dlg-online');
  const o = { active: false, color: 'w', canMove: () => o.active && !!net?.open && x.game.turn() === o.color };
  let net = null, role = null, guestKey = null, myKey = null, lastCode = null;
  const SKEY = 'azmate:session';
  const saveSes = () => { try { sessionStorage.setItem(SKEY, JSON.stringify({ code: lastCode, key: myKey, match: o.matchId || null })); } catch { /* yaddaş yoxdur */ } };
  const clearSes = () => { try { sessionStorage.removeItem(SKEY); } catch { /* yaddaş yoxdur */ } };
  let tc = { min: 5, inc: 0 }, mineR = false, theirR = false, offerPly = -1, first = true;
  let oppUid = null, gn = 0;
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
  const sendIdent = () => { const u = window.__azmate?.auth?.user?.(); if (u?.id) net?.send('ident', { uid: u.id }); };

  const view = id => { for (const v of ['on-menu', 'on-live']) $(v).hidden = v !== id; };
  const showCode = code => { $('on-code').textContent = code || ''; $('on-room').hidden = !code; };
  const setDot = s => {
    for (const c of 'wb') x.bars[c].dot.removeAttribute('data-s');
    if (s && o.active) x.bars[other(o.color)].dot.dataset.s = s;
  };
  const status = (key, dot) => { $('on-status').textContent = t(key); setDot(dot); };
  const mode = on => { o.active = on; x.mode(on); };

  function startRematch() {
    mineR = theirR = false;
    gn++;
    o.color = other(o.color);
    x.setFlip(o.color === 'b');
    x.newGame(tc);
    setDot('ok');
  }

  // Yalnız görünüş effektləri: oyunun nəticəsinə, gedişlərə və saata təsir etmir.
  const FX = new Set(['flip', 'disco', 'boo', 'shake', 'shuffle']);
  let fxBusy = false, pendingFx = null;
  let fxCss = false;
  function ensureFxCss() {
    if (fxCss) return;
    fxCss = true;
    const s = document.createElement('style');
    s.textContent = '@keyframes az-shake{0%{transform:translate(0,0) rotate(0)}25%{transform:translate(-3%,1%) rotate(-5deg)}50%{transform:translate(3%,-1%) rotate(4deg)}75%{transform:translate(-1%,-3%) rotate(-4deg)}100%{transform:translate(0,0) rotate(0)}}'
      + '.fx-shake .pc svg{animation:az-shake .13s linear infinite}'
      + '.fx-shake .pc:nth-child(2n) svg{animation-delay:-.05s;animation-duration:.11s}'
      + '.fx-shake .pc:nth-child(3n) svg{animation-delay:-.09s;animation-duration:.15s}'
      + '@media (prefers-reduced-motion:reduce){.fx-shake .pc svg{animation:none}}';
    document.head.append(s);
  }
  function runFx(name) {
    if (typeof name !== 'string' || !FX.has(name)) return;
    if (name === 'boo') { x.toast('👻 BOO!'); return; }
    if (fxBusy) return;
    fxBusy = true;
    const root = document.documentElement;
    const finish = (ms, fn) => setTimeout(() => { fn(); fxBusy = false; }, ms);
    if (name === 'flip') {
      const base = o.color === 'b';
      x.setFlip(!base);
      finish(5000, () => x.setFlip(base));
    } else if (name === 'disco') {
      const themes = ['green', 'brown', 'blue', 'dark', 'neon', 'classic'];
      let i = 0;
      const iv = setInterval(() => { root.dataset.theme = themes[i++ % themes.length]; }, 400);
      finish(5000, () => { clearInterval(iv); root.dataset.theme = x.S.get().theme; });
    } else if (name === 'shake') {
      ensureFxCss();
      const b = x.board;
      b.root.classList.add('fx-shake');
      finish(4000, () => b.root.classList.remove('fx-shake'));
    } else if (name === 'shuffle') {
      // Fiqurlar yalnız görünüşdə qarışır; oyun vəziyyəti dəyişmir. 3 saniyə lövhə kilidlənir.
      const b = x.board;
      const els = [...b.pcs.values()];
      if (els.length < 2) { fxBusy = false; return; }
      const sqs = [...b.pcs.keys()];
      for (let i = sqs.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [sqs[i], sqs[j]] = [sqs[j], sqs[i]];
      }
      const wasLocked = b.lock;
      b.lock = true;
      b.clear();
      els.forEach((e, i) => b.place(e, sqs[i]));
      x.toast('🎲');
      finish(3000, () => {
        for (const [sq, e] of b.pcs) b.place(e, sq);
        b.lock = wasLocked;
      });
    }
  }

  function onMsg(d) {
    const over = x.isOver();
    switch (d.t) {
      case 'hello': {
        const ok = (d.color === 'w' || d.color === 'b') && typeof d.key === 'string'
          && Number.isInteger(d.min) && d.min >= 1 && d.min <= 180
          && Number.isInteger(d.inc) && d.inc >= 0 && d.inc <= 60
          && (d.gn == null || (Number.isInteger(d.gn) && d.gn >= 0 && d.gn < 1000))
          && Array.isArray(d.moves) && d.moves.length <= 1000
          && d.moves.every(s => typeof s === 'string' && s.length < 12)
          && d.ms && [d.ms.w, d.ms.b].every(v => Number.isFinite(v) && v >= 0)
          && (d.res == null || (RESULTS.has(d.res.reason) && [null, 'w', 'b'].includes(d.res.winner)));
        if (!ok) return;
        myKey = d.key;
        gn = d.gn || 0;
        saveSes();
        tc = { min: d.min, inc: d.inc };
        o.color = d.color;
        mode(true);
        if (!x.loadState(d.moves, d.ms, d.inc * 1000)) { x.toast(t('netError')); return; }
        if (d.res && !x.isOver()) x.end(d.res.reason, d.res.winner, true);
        x.setFlip(o.color === 'b');
        view('on-live');
        status('connected', 'ok');
        dlg.close();
        sendIdent();
        return;
      }
      case 'ident':
        if (typeof d.uid === 'string' && UUID.test(d.uid)) oppUid = d.uid;
        return;
      case 'move': {
        if (over || x.game.turn() === o.color) return; // yanlış sıra
        if (!SQ.test(d.from) || !SQ.test(d.to) || (d.promo !== undefined && !/^[qrbn]$/.test(d.promo))) return;
        if (d.ply !== x.game.history().length + 1) return; // köhnə/gələcək vəziyyət
        const m = x.play(d.from, d.to, d.promo);
        if (!m) return; // qeyri-qanuni gediş
        const cap = tc.min * 60000 + d.ply * tc.inc * 1000;
        if (Number.isFinite(d.ms)) x.clock.ms[m.color] = Math.min(cap, Math.max(0, d.ms));
        $('dlg-draw').close();
        return;
      }
      case 'draw':
        if (!over && !$('dlg-draw').open) $('dlg-draw').showModal();
        return;
      case 'drawAccept':
        if (!over && offerPly === x.game.history().length) x.end('agreed', null, true);
        return;
      case 'drawDecline':
        if (!over) x.toast(t('drawDeclined'));
        return;
      case 'end':
        if (!over && (d.reason === 'resigned' || d.reason === 'timeout')) x.end(d.reason, o.color, true);
        return;
      case 'rematch':
        if (!over) return;
        theirR = true;
        if (mineR) startRematch(); else x.toast(t('rematchAsk'));
        return;
      case 'fx':
        // Qarışdırma effekti gedişi sənin sıranda olsa, saatına təsir etməsin deyə gedişindən sonraya saxlanılır.
        if (d.name === 'shuffle' && !over && x.game.turn() === o.color) { pendingFx = 'shuffle'; return; }
        runFx(d.name);
        return;
      case 'chat':
        if (typeof d.text !== 'string' || !d.text.trim() || d.text.length > 300) return;
        addChat(d.text.trim(), false);
        return;
      default:
    }
  }

  const handlers = {
    onJoin: key => {
      if (!guestKey) { guestKey = rid(); first = true; return true; }
      if (key !== guestKey) return false;
      first = false;
      return true;
    },
    onReady: () => {
      mode(true);
      if (first) { x.newGame(tc); x.setFlip(o.color === 'b'); }
      net.send('hello', { key: guestKey, color: other(o.color), min: tc.min, inc: tc.inc, gn,
        moves: x.game.history(), ms: x.clock.read(), res: x.result() });
      sendIdent();
      view('on-live');
      status('connected', 'ok');
      dlg.close();
    },
    onClose: () => {
      status('oppLeft', 'off');
      x.toast(t('oppLeft'));
      $('on-rejoin').hidden = role !== 'guest';
    },
    onError: type => { if (type === 'peer-unavailable') clearSes(); x.toast(t(type === 'peer-unavailable' ? 'notFound' : 'netError')); },
    onMsg
  };

  function teardown() {
    net?.leave();
    net = null; role = null; guestKey = null; myKey = null; oppUid = null; gn = 0;
    mineR = theirR = false; offerPly = -1; pendingFx = null;
    mode(false);
    setDot(null);
    showCode('');
  }

  const mk = r => { role = r; net = new Net(r, handlers); return net; };

  function join(code) {
    if (!/^\d{6}$/.test(code)) { x.toast(t('badCode')); return; }
    const key = code === lastCode ? myKey : null; // eyni kodla qayıdış: sessiya açarı ilə
    teardown();
    myKey = key;
    lastCode = code;
    saveSes();
    mk('guest').join(code, key);
    status('connecting', null);
    showCode(code);
    $('on-rejoin').hidden = false;
    view('on-live');
  }

  async function create(opts) {
    teardown();
    clearSes();
    const n = mk('host');
    n.gid = rid();
    o.color = Math.random() < 0.5 ? 'w' : 'b';
    tc = opts && opts.min ? { min: opts.min, inc: opts.inc || 0 } : { min: x.S.get().min, inc: x.S.get().inc };
    status('waiting', null);
    try {
      const code = await n.host();
      if (net !== n) return null;
      showCode(code);
      $('on-rejoin').hidden = true;
      view('on-live');
      return code;
    } catch {
      if (net === n) { x.toast(t('netError')); teardown(); }
      return null;
    }
  }
  $('on-create').addEventListener('click', () => { o.matchId = null; create(); });
  $('on-join').addEventListener('click', () => { o.matchId = null; join($('on-input').value); });
  $('on-rejoin').addEventListener('click', () => join(lastCode));
  $('on-input').addEventListener('input', e => { e.target.value = e.target.value.replace(/\D/g, '').slice(0, 6); });
  $('on-input').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); join(e.target.value); } });
  $('on-copy').addEventListener('click', () => {
    navigator.clipboard?.writeText($('on-code').textContent).then(() => x.toast(t('copied')), () => {});
  });
  function addChat(text, mine) {
    const el = $('chat-list');
    const row = document.createElement('div');
    row.className = 'chat-msg ' + (mine ? 'mine' : 'theirs');
    row.textContent = text;
    el.append(row);
    el.scrollTop = el.scrollHeight;
  }
  function sendChat() {
    const input = $('chat-input');
    const text = input.value.trim();
    if (!text) { x.toast(t('messageEmpty')); return; }
    if (!net?.open) return;
    net.send('chat', { text: text.slice(0, 300) });
    addChat(text.slice(0, 300), true);
    input.value = '';
    input.focus();
  }
  $('chat-send').addEventListener('click', sendChat);
  $('chat-input').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); sendChat(); } });
  $('on-leave').addEventListener('click', () => {
    o.matchId = null;
    teardown();
    lastCode = null;
    clearSes();
    x.setFlip(false);
    x.newGame();
    $('on-status').textContent = '';
    view('on-menu');
  });
  $('d-yes').addEventListener('click', () => {
    if (x.isOver() || !net?.open) return;
    net.send('drawAccept');
    x.end('agreed', null, true);
  });
  $('d-no').addEventListener('click', () => net?.send('drawDecline'));

  o.sendMove = m => {
    net?.send('move', { from: m.from, to: m.to, promo: m.promotion,
      ply: x.game.history().length, ms: Math.round(x.clock.ms[m.color]) });
    if (pendingFx) { const n = pendingFx; pendingFx = null; setTimeout(() => runFx(n), 400); }
  };
  o.sendEnd = reason => net?.send('end', { reason });
  o.matchId = null;
  o.setMatch = id => { o.matchId = id || null; if (lastCode) saveSes(); };
  o.create = create;
  o.join = join;
  o.info = () => (o.active && net?.gid ? { gid: (net.gid + '.' + gn).toLowerCase(), oppUid, color: o.color, min: tc.min, inc: tc.inc, matchId: o.matchId } : null);
  o.fx = name => { if (net?.open && FX.has(name)) net.send('fx', { name }); };
  o.offerDraw = () => {
    const ply = x.game.history().length;
    if (!net?.open || x.isOver() || offerPly === ply) return;
    offerPly = ply;
    net.send('draw');
    x.toast(t('drawSent'));
  };
  o.rematch = () => {
    if (!net?.open) return;
    mineR = true;
    net.send('rematch');
    if (theirR) startRematch(); else x.toast(t('waitRematch'));
  };
  try {
    const s = JSON.parse(sessionStorage.getItem(SKEY) || 'null');
    if (s && /^\d{6}$/.test(s.code)) {
      lastCode = s.code; myKey = typeof s.key === 'string' ? s.key : null;
      if (typeof s.match === 'string' && UUID.test(s.match)) o.matchId = s.match;
      join(s.code);
    }
  } catch { /* yaddaş yoxdur */ }
  return o;
}
