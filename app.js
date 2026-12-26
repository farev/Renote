/* Renote sender: MQTT over secure WebSockets (mqtt.js, global `mqtt`).
 *
 * Topics (same as firmware/touchscreen_note):
 *   <dev> is 'a' for device S and 'b' for device F
 *   note/<pair>/<dev>/inbox   retained JSON {id, from, name, text, ts, color?, emoji?}  - notes TO device <dev>
 *   note/<pair>/<dev>/status  retained JSON {id, state: delivered|read, ts}           - receipts FROM device <dev>
 *   note/<pair>/<dev>/online  retained "1" / "0" (last will)                           - device presence
 * "I am a" sends to b's inbox, watches b's status/online, and reads a's inbox (b's replies and notes).
 * Photos for the screens' slideshows: photos.js (control/photos/PROTOCOL.md).
 * Login and notes stay in this browser's localStorage; nothing secret is in the repo.
 */
'use strict';

const COLORS = ['#ff4d7a', '#ff8a3d', '#ffd23f', '#50d278', '#4db8ff', '#b07cff'];
const COLOR_NAMES = ['pink', 'orange', 'yellow', 'green', 'blue', 'purple'];
const EMOJIS = [  // keys the device can draw (firmware EMOJI_KEYS)
  ['', '∅'], ['heart', '❤️'], ['smile', '😊'], ['star', '⭐'],
  ['sun', '☀️'], ['moon', '🌙'], ['flower', '🌸'], ['kiss', '😘'],
];
const EMOJI_CHAR = Object.fromEntries(EMOJIS);
const STATE_RANK = { sending: 0, sent: 1, delivered: 2, read: 3 };
const HISTORY_MAX = 200;
const KEY_CFG = 'tn.config', KEY_HIST = 'tn.notes', KEY_PICK = 'tn.pick', KEY_CUSTOM = 'tn.customScene';
const TEXT_MAX = 280, SCENE_TEXT_MAX = 120, PAYLOAD_MAX = 6144;   // SPEC: scene notes <= 120 chars, note < 6 KB

const $ = (id) => document.getElementById(id);
let cfg = load(KEY_CFG, null);
let notes = load(KEY_HIST, []);
let pick = Object.assign({ color: COLORS[0], emoji: '', scene: '' }, load(KEY_PICK, {}));
let client = null;

function load(key, fallback) {
  try { const v = JSON.parse(localStorage.getItem(key)); return v ?? fallback; } catch { return fallback; }
}
function save(key, v) { localStorage.setItem(key, JSON.stringify(v)); }

const partner = () => (cfg.me === 'a' ? 'b' : 'a');
const topic = (dev, leaf) => `note/${cfg.pair}/${dev}/${leaf}`;

/* ---------------------------------------------------------------- rendering */
function fmtTime(ts) {
  if (!ts) return '';
  const d = new Date(ts * 1000), now = new Date();
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return d.toDateString() === now.toDateString() ? time : `${d.toLocaleDateString([], { month: 'short', day: 'numeric' })} ${time}`;
}

function stateLabel(s) {
  return { sending: 'sending...', sent: 'sent', delivered: 'delivered', read: 'read ✓' }[s] || s;
}

function render() {
  const main = $('thread');
  main.textContent = '';
  if (!notes.length) {
    const p = document.createElement('p');
    p.className = 'empty';
    p.textContent = cfg ? `No notes yet. Say hi to ${cfg.partnerName}!` : 'Open Setup, top right, to connect.';
    main.append(p);
    return;
  }
  for (const m of notes) {
    const div = document.createElement('div');
    div.className = `msg ${m.dir}`;
    div.style.setProperty('--accent', m.color || COLORS[0]);
    if (m.emoji && EMOJI_CHAR[m.emoji]) {
      const e = document.createElement('span');
      e.className = 'emoji';
      e.textContent = EMOJI_CHAR[m.emoji];
      div.append(e);
    }
    if (m.text) div.append(document.createTextNode(m.text));
    if (!m.text && !m.emoji && !m.scene) div.append(document.createTextNode(EMOJI_CHAR.heart));
    if (m.scene && typeof m.scene === 'object') {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'play';
      b.textContent = '▶ Play scene';
      b.setAttribute('aria-label', 'Play this note\'s scene');
      b.onclick = () => openSceneDialog(m.scene, m.text);
      div.append(b);
    }
    const meta = document.createElement('span');
    meta.className = 'meta';
    meta.textContent = fmtTime(m.ts);
    if (m.dir === 'out') {
      const st = document.createElement('span');
      st.className = `state ${m.state}`;
      st.textContent = ` · ${stateLabel(m.state)}`;
      meta.append(st);
    } else {
      meta.textContent = `${cfg ? cfg.partnerName : ''} · ${meta.textContent}`;
    }
    div.append(meta);
    main.append(div);
  }
  main.scrollTop = main.scrollHeight;
}

function setConn(text, ok) {
  $('conn').textContent = text;
  $('conn').classList.toggle('ok', !!ok);
  updateSend();
}

function setPresence(online) {
  $('presenceText').textContent = online ? 'Screen is on' : 'Screen is offline';
  $('presence').className = `dot ${online ? 'on' : 'off'}`;
  $('presence').title = online ? 'screen is online' : 'screen is offline';
}

function updateSend() {
  const sc = currentScene();
  const max = pick.scene ? SCENE_TEXT_MAX : TEXT_MAX;
  const ta = $('text');
  ta.maxLength = max;
  if (ta.value.length > max) ta.value = ta.value.slice(0, max);
  const hasContent = ta.value.trim().length > 0 || pick.emoji || sc.scene;
  $('send').disabled = !(client && client.connected && hasContent && !sc.error);
  $('count').textContent = `${ta.value.length}/${max}`;
  $('count').classList.toggle('near', ta.value.length >= max * 0.75);
  $('hint').textContent = /[^\x00-\x7f]/.test(ta.value) ? 'The screen shows plain letters, so accents and emoji are simplified.' : '';
  keepAtEnd(() => { ta.style.height = 'auto'; ta.style.height = `${ta.scrollHeight}px`; });
  previewPlayer.setText(previewText());
}

// when the composer changes height, the newest note stays in view (if it was)
function keepAtEnd(change) {
  const main = $('thread'), atEnd = main.scrollHeight - main.scrollTop - main.clientHeight < 40;
  change();
  if (atEnd) main.scrollTop = main.scrollHeight;
}

// the options stay folded away: one tray open at a time, above the note
const TRAYS = [['toolColor', 'trayColor'], ['toolPicture', 'trayPicture'], ['toolScene', 'trayScene']];
function openTray(id) {
  keepAtEnd(() => {
    for (const [tool, tray] of TRAYS) {
      $(tray).hidden = tray !== id;
      $(tool).setAttribute('aria-expanded', String(tray === id));
    }
    if (id === 'trayScene') { buildScenes(); showScene(); }
  });
}

function showPicks() {
  document.documentElement.style.setProperty('--note', pick.color);
  $('toolPictureIcon').textContent = pick.emoji ? EMOJI_CHAR[pick.emoji] : '☺';
  const t = TNTemplates.find((x) => x.id === pick.scene);
  $('toolSceneIcon').textContent = t ? t.emoji : pick.scene === 'custom' ? '✎' : '▷';
  $('toolSceneName').textContent = t ? t.name : pick.scene === 'custom' ? 'Custom' : 'Scene';
  $('toolPicture').classList.toggle('set', !!pick.emoji);
  $('toolScene').classList.toggle('set', !!pick.scene);
}

function buildPickers() {
  showPicks();
  const colors = $('colors'), emojis = $('emojis');
  colors.textContent = '';
  emojis.textContent = '';
  for (const c of COLORS) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'swatch';
    b.style.background = c;
    b.setAttribute('role', 'radio');
    b.setAttribute('aria-label', COLOR_NAMES[COLORS.indexOf(c)]);
    b.title = COLOR_NAMES[COLORS.indexOf(c)];
    b.setAttribute('aria-checked', String(pick.color === c));
    b.onclick = () => { pick.color = c; save(KEY_PICK, pick); buildPickers(); };
    colors.append(b);
  }
  for (const [key, ch] of EMOJIS) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'emo';
    b.textContent = ch;
    b.setAttribute('role', 'radio');
    b.setAttribute('aria-label', key || 'no picture');
    b.setAttribute('aria-checked', String(pick.emoji === key));
    b.onclick = () => { pick.emoji = key; save(KEY_PICK, pick); buildPickers(); updateSend(); };
    emojis.append(b);
  }
}

/* ---------------------------------------------------------------- scenes (control/scene/SPEC.md) */
// Plays a scene on a canvas in real time; taps go to sim.tap. Stops 10 s after dur (unless it loops or is tapped)
// and while the page or the canvas is hidden.
class Player {
  constructor(canvas, isShown) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.isShown = isShown;
    this.sim = null;
    this.raf = 0;
    this.loop = this.loop.bind(this);
    canvas.addEventListener('pointerdown', (e) => this.onTap(e));
  }
  play(scene, text) {
    this.stop();
    this.sim = new TNScene.Sim(scene, text);   // throws on an invalid scene
    this.source = scene;
    this.t0 = performance.now();
    this.until = this.sim.cfg.loop ? Infinity : this.sim.cfg.dur + 10;
    this.loop();
  }
  elapsed() { return (performance.now() - this.t0) / 1000; }
  frame() {
    this.sim.stepTo(this.elapsed());
    TNScene.draw(this.ctx, this.sim);
  }
  loop() {
    this.raf = 0;
    if (!this.sim || document.hidden || !this.isShown()) return;
    this.frame();
    if (this.elapsed() < this.until) this.raf = requestAnimationFrame(this.loop);
  }
  resume() { if (this.sim && !this.raf) this.loop(); }
  setText(t) {
    if (!this.sim) return;
    this.sim.setText(t);
    if (!this.raf && this.isShown()) TNScene.draw(this.ctx, this.sim);
  }
  stop() { if (this.raf) cancelAnimationFrame(this.raf); this.raf = 0; }
  clear() { this.stop(); this.sim = null; }
  onTap(e) {
    if (!this.sim) return;
    const r = this.canvas.getBoundingClientRect();
    const x = (e.clientX - r.left) * TNScene.W / r.width, y = (e.clientY - r.top) * TNScene.H / r.height;
    if (this.sim.tap(x, y)) {
      this.until = Math.max(this.until, this.elapsed() + 5);
      this.resume();
    }
  }
}

const previewPlayer = new Player($('preview'), () => !$('previewWrap').hidden && !$('trayScene').hidden);
const dialogPlayer = new Player($('dlgCanvas'), () => $('sceneDialog').open);

function previewText() { return $('text').value.trim() || 'Your note here'; }

// {scene, error} for the scene picked in the composer (scene null = none)
function currentScene() {
  if (!pick.scene) return { scene: null, error: null };
  if (pick.scene === 'custom') {
    const raw = $('customScene').value.trim();
    if (!raw) return { scene: null, error: 'Paste a scene to preview it.' };
    let obj;
    try { obj = JSON.parse(raw); } catch (e) { return { scene: null, error: `Not valid JSON: ${e.message}` }; }
    try { new TNScene.Sim(obj, ''); } catch (e) { return { scene: null, error: e.message }; }
    if (JSON.stringify(obj).length > PAYLOAD_MAX - 500) return { scene: null, error: 'This scene is too big (keep it under about 5.5 KB).' };
    return { scene: obj, error: null };
  }
  const t = TNTemplates.find((x) => x.id === pick.scene);
  return t ? { scene: t.scene, error: null } : { scene: null, error: null };
}

function buildScenes() {
  const box = $('scenes'), left = box.scrollLeft;
  showPicks();
  box.textContent = '';
  const chips = [['', 'None', '∅'], ...TNTemplates.map((t) => [t.id, t.name, t.emoji || '']), ['custom', 'Custom…', '✎']];
  for (const [id, name, emo] of chips) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'chip';
    const ic = document.createElement('span');
    ic.className = 'chip-ic';
    ic.setAttribute('aria-hidden', 'true');
    ic.textContent = emo;
    b.append(ic, name);
    b.dataset.scene = id;
    b.setAttribute('role', 'radio');
    b.setAttribute('aria-checked', String(pick.scene === id));
    b.onclick = () => { pick.scene = id; save(KEY_PICK, pick); keepAtEnd(() => { buildScenes(); showScene(); }); };
    box.append(b);
  }
  box.scrollLeft = left;
  const on = box.querySelector('[aria-checked="true"]');     // keep the picked scene in view
  if (on && box.clientWidth) {
    const x = on.offsetLeft - box.offsetLeft;
    if (x < left || x + on.offsetWidth > left + box.clientWidth) box.scrollLeft = x - (box.clientWidth - on.offsetWidth) / 2;
  }
}

function showScene() {
  $('customWrap').hidden = pick.scene !== 'custom';
  $('previewWrap').hidden = !pick.scene;
  const { scene, error } = currentScene();
  $('sceneErr').textContent = error || '';
  $('previewWrap').classList.toggle('blank', !scene);
  if (scene) {
    try { previewPlayer.play(scene, previewText()); } catch (e) { $('sceneErr').textContent = e.message; previewPlayer.clear(); }
  } else {
    previewPlayer.clear();
    const ctx = $('preview').getContext('2d');
    ctx.fillStyle = '#14121e';
    ctx.fillRect(0, 0, TNScene.W, TNScene.H);
  }
  updateSend();
}

function openSceneDialog(scene, text) {
  $('sceneDialog').showModal();
  try { dialogPlayer.play(scene, text || ''); } catch (e) { $('sceneDialog').close(); alert(`Can't play this scene: ${e.message}`); }
}

/* ---------------------------------------------------------------- notes */
function upsert(entry) {
  const i = notes.findIndex((m) => m.id === entry.id);
  if (i >= 0) return false;
  notes.push(entry);
  notes.sort((x, y) => (x.ts || 0) - (y.ts || 0));
  if (notes.length > HISTORY_MAX) notes = notes.slice(-HISTORY_MAX);
  save(KEY_HIST, notes);
  return true;
}

function applyReceipt(r) {
  const target = notes.find((m) => m.id === r.id && m.dir === 'out');
  if (!target) return;
  const rank = STATE_RANK[r.state] ?? 0;
  let changed = false;
  for (const m of notes) {
    if (m.dir !== 'out') continue;
    // the screen opens notes oldest-first, so a receipt also covers earlier notes
    if ((m.ts || 0) <= (target.ts || 0) && (STATE_RANK[m.state] ?? 0) < rank) { m.state = r.state; changed = true; }
  }
  if (changed) { save(KEY_HIST, notes); render(); }
}

/* ---------------------------------------------------------------- MQTT */
function connect() {
  if (client) { client.end(true); client = null; }
  if (!cfg) { setConn('not set up'); return; }
  $('partnerTitle').textContent = cfg.partnerName;
  $('text').placeholder = `Write a note to ${cfg.partnerName}...`;
  setPresence(false);
  // TLS always, except a broker on this computer (local testing)
  const scheme = /^(localhost|127\.0\.0\.1)$/.test(cfg.host) ? 'ws' : 'wss';
  const url = `${scheme}://${cfg.host}:${cfg.port}${cfg.path.startsWith('/') ? cfg.path : '/' + cfg.path}`;
  setConn('connecting...');
  client = mqtt.connect(url, {
    username: cfg.user,
    password: cfg.pass,
    clientId: `tn-web-${cfg.me}-${Math.random().toString(16).slice(2, 10)}`,
    protocolVersion: 4,
    clean: true,
    reconnectPeriod: 4000,
    connectTimeout: 10000,
    keepalive: 30,
  });
  client.on('connect', () => {
    setConn('connected', true);
    client.subscribe([topic(cfg.me, 'inbox'), topic(partner(), 'status'), topic(partner(), 'online'),
      ...TNPhotos.topics()], { qos: 1 });
    flushPending();
  });
  client.on('reconnect', () => setConn('reconnecting...'));
  client.on('close', () => setConn('offline'));
  client.on('offline', () => setConn('offline'));
  client.on('error', (e) => setConn(`error: ${e.message || e}`));
  client.on('message', onMessage);
}

function onMessage(t, payload) {
  if (TNPhotos.onMessage(t, payload)) return;   // the screens' photo albums
  const text = new TextDecoder().decode(payload);
  if (t === topic(partner(), 'online')) { setPresence(text === '1'); return; }
  let d;
  try { d = JSON.parse(text); } catch { return; }
  if (!d || typeof d.id !== 'string') return;
  if (t === topic(partner(), 'status')) { applyReceipt(d); return; }
  if (t === topic(cfg.me, 'inbox')) {
    const ts = d.ts > 1e11 ? Math.floor(d.ts / 1000) : d.ts || Math.floor(Date.now() / 1000);
    const isNew = upsert({
      id: d.id, dir: 'in', text: String(d.text || '').slice(0, 280),
      emoji: typeof d.emoji === 'string' ? d.emoji : '', color: typeof d.color === 'string' ? d.color : COLORS[0], ts,
      scene: d.scene && typeof d.scene === 'object' ? d.scene : undefined,
    });
    if (isNew) render();
  }
}

function newId() {
  const r = crypto.getRandomValues(new Uint16Array(1))[0].toString(16).padStart(4, '0');
  return `w${cfg.me}${Math.floor(Date.now() / 1000).toString(16)}${r}`;
}

function publishNote(m) {
  const body = noteBody(m);
  client.publish(topic(partner(), 'inbox'), JSON.stringify(body), { qos: 1, retain: true }, (err) => {
    if (err) return;
    if (STATE_RANK[m.state] < STATE_RANK.sent) { m.state = 'sent'; save(KEY_HIST, notes); render(); }
  });
}

function noteBody(m) {
  const body = { id: m.id, from: cfg.me, name: cfg.myName, text: m.text, ts: m.ts, color: m.color };
  if (m.emoji) body.emoji = m.emoji;
  if (m.scene) body.scene = m.scene;
  return body;
}

function flushPending() {
  for (const m of notes) if (m.dir === 'out' && m.state === 'sending') publishNote(m);
}

function send(ev) {
  ev.preventDefault();
  const sc = currentScene();
  const text = $('text').value.trim().slice(0, pick.scene ? SCENE_TEXT_MAX : TEXT_MAX);
  if (!cfg || !client || !client.connected || sc.error || (!text && !pick.emoji && !sc.scene)) return;
  const m = { id: newId(), dir: 'out', text, emoji: pick.emoji, color: pick.color, ts: Math.floor(Date.now() / 1000), state: 'sending' };
  if (sc.scene) m.scene = sc.scene;
  const bytes = new TextEncoder().encode(JSON.stringify(noteBody(m))).length;
  if (bytes >= PAYLOAD_MAX) {
    $('hint').textContent = `This note is ${bytes} bytes; the screen takes up to ${PAYLOAD_MAX}. Shorten the scene.`;
    return;
  }
  upsert(m);
  render();
  publishNote(m);
  $('text').value = '';
  updateSend();
}

/* ---------------------------------------------------------------- settings dialog */
function openSettings() {
  const f = $('settingsForm');
  $('connection').open = !cfg;                 // set once, then out of the way
  if (cfg) {
    for (const k of ['host', 'port', 'path', 'user', 'pass', 'pair', 'myName', 'partnerName']) f.elements[k].value = cfg[k] ?? '';
    f.elements.me.value = cfg.me;
  }
  $('settings').showModal();
}

function saveSettings(ev) {
  ev.preventDefault();
  const f = $('settingsForm');
  if (!f.checkValidity()) { $('connection').open = true; f.reportValidity(); return; }
  const v = (k) => f.elements[k].value.trim();
  const next = {
    host: v('host').replace(/^wss?:\/\//, '').replace(/[:/].*$/, ''),
    port: Number(v('port')) || 8084, path: v('path') || '/mqtt',
    user: v('user'), pass: f.elements.pass.value, pair: v('pair'), me: f.elements.me.value,
    myName: v('myName'), partnerName: v('partnerName'),
  };
  if (cfg && (cfg.pair !== next.pair || cfg.me !== next.me)) { notes = []; save(KEY_HIST, notes); }
  cfg = next;
  save(KEY_CFG, cfg);
  $('settings').close();
  render();
  connect();
}

function forget() {
  if (!confirm('Remove the login and note history from this browser?')) return;
  localStorage.removeItem(KEY_CFG);
  localStorage.removeItem(KEY_HIST);
  cfg = null;
  notes = [];
  if (client) { client.end(true); client = null; }
  $('settingsForm').reset();
  $('settings').close();
  $('partnerTitle').textContent = 'Renote';
  $('presenceText').textContent = '';
  $('text').placeholder = 'Write a note...';
  setConn('not set up');
  render();
}

/* ---------------------------------------------------------------- start */
$('compose').addEventListener('submit', send);
$('text').addEventListener('input', updateSend);
$('text').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) send(e); });
$('openSettings').onclick = openSettings;
$('who').onclick = openSettings;
$('settingsForm').addEventListener('submit', saveSettings);
$('cancelSettings').onclick = () => $('settings').close();
$('forget').onclick = forget;
$('replay').onclick = showScene;
for (const [tool, tray] of TRAYS) $(tool).onclick = () => openTray($(tray).hidden ? tray : '');
let customTimer = 0;
$('customScene').value = localStorage.getItem(KEY_CUSTOM) || '';
$('customScene').addEventListener('input', () => {
  clearTimeout(customTimer);
  customTimer = setTimeout(() => { localStorage.setItem(KEY_CUSTOM, $('customScene').value); showScene(); }, 400);
});
$('dlgReplay').onclick = () => { if (dialogPlayer.sim) dialogPlayer.play(dialogPlayer.source, dialogPlayer.sim.noteText); };
$('dlgClose').onclick = () => $('sceneDialog').close();
$('sceneDialog').addEventListener('close', () => dialogPlayer.clear());
document.addEventListener('visibilitychange', () => { previewPlayer.resume(); dialogPlayer.resume(); });

TNPhotos.init();
buildPickers();
buildScenes();
showScene();
render();
if (cfg) connect(); else { setConn('not set up'); openSettings(); }

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
