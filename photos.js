/* Photos for the screens' idle slideshow (control/photos/PROTOCOL.md v1).
 *
 * The phone does all the image work: the framing editor crops/zooms (fill) or centres the whole photo on a
 * blurred copy of itself (fit), renders exactly 320 x 240, encodes a baseline JPEG <= 60 000 bytes, and sends it
 * in 4096-byte chunks behind a 21-byte header to note/<pair>/<dev>/photo (QoS 1, not retained). Each screen
 * reports its album (retained JSON) on note/<pair>/<dev>/photos; tiles can be shown now or deleted through
 * note/<pair>/<dev>/photocmd.
 *
 * Uses app.js globals at call time: cfg, client, topic(), partner(), $().
 */
'use strict';

const TNPhotos = (() => {
  const W = 320, H = 240, CLOCK_H = 80, CHUNK = 4096, HDR = 21, MAX_BYTES = 60000, FREE_MARGIN = 8192;
  const QUALITIES = [0.86, 0.8, 0.74, 0.68, 0.6, 0.52];
  const KEY_THUMBS = 'tn.thumbs', THUMBS_MAX = 40, KEY_TARGET = 'tn.photoTarget';
  const ACK_TIMEOUT_MS = 20000;

  const albums = {};            // dev -> last album JSON from that screen
  const waiters = [];           // {dev, id, resolve}
  const pending = new Set();    // `${dev}:${id}` tiles with a command in flight
  let target = localStorage.getItem(KEY_TARGET) || 'partner';   // partner | me | both
  let selected = '';            // `${dev}:${id}` tile showing its actions
  let busy = false;

  /* ------------------------------------------------------------ helpers */
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  };
  const devs = () => (target === 'both' ? [partner(), cfg.me] : [target === 'me' ? cfg.me : partner()]);
  const screenName = (dev) => (dev === cfg.me ? 'My screen' : `${cfg.partnerName}'s screen`);
  const theirScreen = (dev) => (dev === cfg.me ? 'your screen' : `${cfg.partnerName}'s screen`);
  const targetLabel = () => (target === 'both' ? 'both screens' : theirScreen(devs()[0]));
  const builtinName = (id) => {
    const n = id.slice(id.indexOf(':') + 1);
    return n.charAt(0).toUpperCase() + n.slice(1);
  };

  function loadThumbs() {
    try { return JSON.parse(localStorage.getItem(KEY_THUMBS)) || { order: [], map: {} }; } catch { return { order: [], map: {} }; }
  }
  function saveThumb(id, url) {
    const t = loadThumbs();
    t.map[id] = url;
    t.order = t.order.filter((x) => x !== id).concat(id);
    while (t.order.length > THUMBS_MAX) delete t.map[t.order.shift()];
    try { localStorage.setItem(KEY_THUMBS, JSON.stringify(t)); } catch { /* storage full: thumbs are optional */ }
  }

  function setMsg(text, kind) {
    const m = $('photoMsg');
    m.textContent = text || '';
    m.className = `photo-msg ${kind || ''}`;
  }
  function setProgress(frac) {
    const p = $('photoProgress');
    p.hidden = frac == null;
    if (frac != null) p.firstElementChild.style.width = `${Math.round(frac * 100)}%`;
  }

  /* ------------------------------------------------------------ MQTT hooks (called by app.js) */
  function topics() { return cfg ? [topic(cfg.me, 'photos'), topic(partner(), 'photos')] : []; }

  function onMessage(t, payload) {
    if (!cfg) return false;
    const dev = [cfg.me, partner()].find((d) => t === topic(d, 'photos'));
    if (!dev) return false;
    let d;
    try { d = JSON.parse(new TextDecoder().decode(payload)); } catch { return true; }
    if (!d || !Array.isArray(d.items)) return true;
    albums[dev] = d;
    for (const k of [...pending]) if (k.startsWith(`${dev}:`)) pending.delete(k);   // the album changed: done
    for (let i = waiters.length - 1; i >= 0; i--) {
      const w = waiters[i];
      if (w.dev !== dev) continue;
      if (d.last && d.last.id === w.id) { waiters.splice(i, 1); w.resolve(d.last); }
      else if (d.items.some((it) => it.id === w.id)) { waiters.splice(i, 1); w.resolve({ id: w.id, state: 'stored' }); }
    }
    if ($('photosDlg').open) renderAlbums();
    return true;
  }

  function publish(t, payload, retain = false) {
    return new Promise((resolve, reject) => {
      client.publish(t, payload, { qos: 1, retain }, (err) => (err ? reject(err) : resolve()));
    });
  }
  const command = (dev, body) => publish(topic(dev, 'photocmd'), JSON.stringify(body));

  function waitFor(dev, id, ms) {
    return new Promise((resolve) => {
      const w = { dev, id, resolve };
      waiters.push(w);
      setTimeout(() => {
        const i = waiters.indexOf(w);
        if (i >= 0) { waiters.splice(i, 1); resolve({ id, state: 'timeout' }); }
      }, ms);
    });
  }

  /* ------------------------------------------------------------ Photos view */
  function open() {
    if (!cfg) { openSettings(); return; }
    selected = '';
    setMsg('');
    setProgress(null);
    renderTargets();
    renderAlbums();
    $('photosDlg').showModal();
    // a screen that has never reported (no retained album yet) is asked once
    if (client && client.connected) for (const d of devs()) if (!albums[d]) command(d, { op: 'list' }).catch(() => {});
  }

  function renderTargets() {
    const box = $('photoTarget');
    box.textContent = '';
    for (const [k, label] of [['partner', `${cfg.partnerName}'s`], ['me', 'Mine'], ['both', 'Both']]) {
      const b = el('button', 'seg-btn', label);
      b.type = 'button';
      b.setAttribute('role', 'radio');
      b.setAttribute('aria-checked', String(target === k));
      b.onclick = () => {
        target = k;
        localStorage.setItem(KEY_TARGET, k);
        selected = '';
        renderTargets();
        renderAlbums();
        if (client && client.connected) for (const d of devs()) if (!albums[d]) command(d, { op: 'list' }).catch(() => {});
      };
      box.append(b);
    }
    $('photoAdd').textContent = `Add photo for ${target === 'both' ? 'both screens' : target === 'me' ? 'my screen' : cfg.partnerName}`;
  }

  function roomLeft(a) {
    if (!a) return null;
    const sizes = a.items.filter((i) => !i.builtin && i.bytes).map((i) => i.bytes);
    const avg = sizes.length ? sizes.reduce((s, x) => s + x, 0) / sizes.length : 26000;
    const bySpace = Math.floor(Math.max(0, (a.free || 0) - FREE_MARGIN) / (avg + 4096));
    const bySlots = Math.max(0, (a.max || 24) - a.items.length);
    return Math.min(bySpace, bySlots);
  }

  function renderAlbums() {
    const box = $('albums');
    box.textContent = '';
    const thumbs = loadThumbs().map;
    for (const dev of devs()) {
      const a = albums[dev];
      const sec = el('section', 'album');
      const head = el('div', 'album-head');
      head.append(el('span', 'album-name', screenName(dev)));
      const left = roomLeft(a);
      head.append(el('span', 'album-room', a ? (left === 0 ? 'full' : `room for about ${left} more`) : ''));
      sec.append(head);
      if (!a) {
        sec.append(el('p', 'album-wait',
          `Waiting for ${theirScreen(dev)} to list its photos. Photos you send now are kept by the server and arrive when it is online.`));
        box.append(sec);
        continue;
      }
      const grid = el('div', 'grid');
      if (!a.items.length) grid.append(el('p', 'album-wait', 'No photos yet. Add one below.'));
      for (const it of a.items) {
        const key = `${dev}:${it.id}`;
        const tile = el('div', 'tile');
        tile.tabIndex = 0;
        tile.setAttribute('role', 'button');
        tile.setAttribute('aria-label', it.builtin ? `${builtinName(it.id)} (built in)` : `Photo ${it.id}`);
        if (pending.has(key)) tile.classList.add('pending');
        if (thumbs[it.id]) {
          const img = el('img');
          img.src = thumbs[it.id];
          img.alt = '';
          tile.append(img);
        } else {
          const ph = el('div', 'tile-ph');
          ph.append(el('span', 'tile-glyph', it.builtin ? '♥' : '▣'));
          ph.append(el('span', 'tile-name', it.builtin ? builtinName(it.id) : (it.from === cfg.me ? 'from you' : `from ${cfg.partnerName}`)));
          tile.append(ph);
        }
        if (selected === key) {
          tile.classList.add('open');
          const acts = el('div', 'tile-acts');
          const show = el('button', 'tile-act', 'Show now');
          show.type = 'button';
          show.onclick = (e) => { e.stopPropagation(); doShow(dev, it); };
          const del = el('button', 'tile-act danger', 'Delete');
          del.type = 'button';
          del.onclick = (e) => { e.stopPropagation(); doDelete(dev, it); };
          acts.append(show, del);
          tile.append(acts);
        }
        const toggle = () => { selected = selected === key ? '' : key; renderAlbums(); };
        tile.onclick = toggle;
        tile.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); } };
        grid.append(tile);
      }
      sec.append(grid);
      box.append(sec);
    }
    if (devs().some((d) => albums[d] && albums[d].items.length)) {
      box.append(el('p', 'album-note', 'The screen shows a new photo every minute. Tap a photo to show it now or remove it.'));
    }
  }

  async function doShow(dev, it) {
    if (!client || !client.connected) { setMsg('Offline: connect first.', 'warn'); return; }
    selected = '';
    await command(dev, { op: 'show', id: it.id }).catch(() => {});
    setMsg(`Showing it on ${theirScreen(dev)} now.`, 'ok');
    renderAlbums();
  }

  async function doDelete(dev, it) {
    const what = it.builtin ? `the built-in “${builtinName(it.id)}” photo` : 'this photo';
    if (!confirm(`Remove ${what} from ${theirScreen(dev)}?`)) return;
    if (!client || !client.connected) { setMsg('Offline: connect first.', 'warn'); return; }
    selected = '';
    pending.add(`${dev}:${it.id}`);
    renderAlbums();
    await command(dev, { op: 'delete', id: it.id }).catch(() => {});
    setMsg('Removing…');
  }

  /* ------------------------------------------------------------ framing editor */
  const fr = { src: null, mode: 'fill', zoom: 1, cx: 0, cy: 0, queue: [], index: 0, total: 0, blur: null };

  async function loadImage(file) {
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();                                 // browsers apply EXIF orientation to <img>
      // keep at most 1600 px on the long side, halving for a clean downscale
      let c = document.createElement('canvas'), w = img.naturalWidth, h = img.naturalHeight;
      let s = img;
      while (Math.max(w, h) > 3200) {
        w = Math.round(w / 2); h = Math.round(h / 2);
        const n = document.createElement('canvas'); n.width = w; n.height = h;
        const x = n.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(s, 0, 0, w, h);
        s = n;
      }
      const k = Math.min(1, 1600 / Math.max(w, h));
      c.width = Math.round(w * k); c.height = Math.round(h * k);
      const cx = c.getContext('2d');
      cx.imageSmoothingQuality = 'high';
      cx.drawImage(s, 0, 0, c.width, c.height);
      return c;
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  const cover = () => Math.max(W / fr.src.width, H / fr.src.height);
  function clampView() {
    fr.zoom = Math.min(5, Math.max(1, fr.zoom));
    const k = cover() * fr.zoom, hw = W / 2 / k, hh = H / 2 / k;
    fr.cx = Math.min(fr.src.width - hw, Math.max(hw, fr.cx));
    fr.cy = Math.min(fr.src.height - hh, Math.max(hh, fr.cy));
  }

  // soft blur of the cover-cropped image (progressive down/up scaling: same look in every browser), darkened
  function blurredBackground(w, h) {
    const k = Math.max(w / fr.src.width, h / fr.src.height);
    let c = document.createElement('canvas');
    c.width = w; c.height = h;
    let x = c.getContext('2d');
    x.imageSmoothingQuality = 'high';
    x.drawImage(fr.src, (w - fr.src.width * k) / 2, (h - fr.src.height * k) / 2, fr.src.width * k, fr.src.height * k);
    const steps = [];
    let sw = w, sh = h;
    while (sw > w / 12) {
      sw = Math.max(4, Math.round(sw / 2)); sh = Math.max(3, Math.round(sh / 2));
      const n = document.createElement('canvas'); n.width = sw; n.height = sh;
      const nx = n.getContext('2d'); nx.imageSmoothingQuality = 'high'; nx.drawImage(c, 0, 0, sw, sh);
      steps.push(c); c = n;
    }
    while (steps.length) {
      const up = steps.pop();
      const n = document.createElement('canvas'); n.width = up.width; n.height = up.height;
      const nx = n.getContext('2d'); nx.imageSmoothingQuality = 'high'; nx.drawImage(c, 0, 0, n.width, n.height);
      c = n;
    }
    x = c.getContext('2d');
    x.fillStyle = 'rgba(0,0,0,0.55)';          // brightness 0.45
    x.fillRect(0, 0, w, h);
    return c;
  }

  // draws the framed photo into ctx at w x h (w = 320 for the file, larger for a sharp on-screen preview)
  function renderFrame(ctx, w, h) {
    const f = w / W;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, w, h);
    if (fr.mode === 'fit') {
      if (!fr.blur || fr.blur.width !== w) fr.blur = blurredBackground(w, h);
      ctx.drawImage(fr.blur, 0, 0);
      const k = Math.min(w / fr.src.width, h / fr.src.height);
      const dw = fr.src.width * k, dh = fr.src.height * k, dx = (w - dw) / 2, dy = (h - dh) / 2;
      ctx.drawImage(fr.src, dx, dy, dw, dh);
      ctx.fillStyle = '#000';                  // a hairline where the photo meets the blur
      if (dx >= 1) { ctx.fillRect(Math.round(dx) - f, 0, f, h); ctx.fillRect(Math.round(dx + dw), 0, f, h); }
      if (dy >= 1) { ctx.fillRect(0, Math.round(dy) - f, w, f); ctx.fillRect(0, Math.round(dy + dh), w, f); }
    } else {
      const k = cover() * fr.zoom * f;
      ctx.drawImage(fr.src, w / 2 - fr.cx * k, h / 2 - fr.cy * k, fr.src.width * k, fr.src.height * k);
    }
  }

  function drawEditor() {
    const c = $('frameCanvas');
    const r = c.getBoundingClientRect();
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    const w = Math.max(W, Math.round((r.width || W) * dpr)), h = Math.round(w * H / W);
    if (c.width !== w) { c.width = w; c.height = h; }
    renderFrame(c.getContext('2d'), w, h);
  }

  function setMode(m) {
    fr.mode = m;
    for (const b of $('fitSeg').children) b.setAttribute('aria-checked', String(b.dataset.mode === m));
    $('zoomRow').hidden = m === 'fit';
    $('frameHint').textContent = m === 'fit'
      ? 'The whole photo, on a soft blur of itself. Good for tall photos.'
      : 'Drag to move, pinch or slide to zoom. Keep faces above the clock.';
    $('frameWrap').classList.toggle('panning', m === 'fill');
    drawEditor();
  }

  async function startFiles(files) {
    fr.queue = [...files].filter((f) => f && (f.type.startsWith('image/') || /\.(heic|heif|jpe?g|png|webp|gif)$/i.test(f.name)));
    fr.total = fr.queue.length;
    fr.index = 0;
    $('photoFile').value = '';
    if (fr.total) nextFile();
  }

  async function nextFile() {
    const file = fr.queue.shift();
    if (!file) { $('framer').close(); return; }
    fr.index++;
    try {
      fr.src = await loadImage(file);
    } catch {
      setMsg(`Couldn't open “${file.name}” here. Try a JPEG or PNG (on iPhone, pick it from Photos).`, 'warn');
      return nextFile();
    }
    fr.blur = null;
    fr.zoom = 1;
    fr.cx = fr.src.width / 2;
    fr.cy = fr.src.height / 2;
    $('zoom').value = '1';
    $('framerCount').textContent = fr.total > 1 ? `${fr.index} of ${fr.total}` : '';
    $('framerSend').textContent = `Send to ${target === 'both' ? 'both' : target === 'me' ? 'my screen' : cfg.partnerName}`;
    $('framerSend').disabled = false;
    if (!$('framer').open) $('framer').showModal();
    setMode(fr.src.height > fr.src.width * 1.05 ? 'fit' : 'fill');   // tall photos default to the whole photo
  }

  // pan (one finger / mouse), pinch (two fingers), wheel: all in frame units (320 x 240)
  const pointers = new Map();
  let pinch0 = null;
  function frameUnits(r) { return W / r.width; }
  function onDown(e) {
    if (fr.mode !== 'fill') return;
    $('frameCanvas').setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      pinch0 = { d: Math.hypot(a.x - b.x, a.y - b.y), zoom: fr.zoom };
    }
  }
  function onMove(e) {
    if (!pointers.has(e.pointerId) || fr.mode !== 'fill') return;
    const p = pointers.get(e.pointerId), r = $('frameCanvas').getBoundingClientRect(), u = frameUnits(r);
    const dx = e.clientX - p.x, dy = e.clientY - p.y;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const k = cover() * fr.zoom;
    if (pointers.size === 2 && pinch0) {
      const [a, b] = [...pointers.values()];
      fr.zoom = pinch0.zoom * Math.hypot(a.x - b.x, a.y - b.y) / pinch0.d;
      fr.cx -= (dx / 2) * u / k; fr.cy -= (dy / 2) * u / k;
    } else {
      fr.cx -= dx * u / k; fr.cy -= dy * u / k;
    }
    clampView();
    $('zoom').value = String(fr.zoom);
    drawEditor();
  }
  function onUp(e) {
    pointers.delete(e.pointerId);
    if (pointers.size < 2) pinch0 = null;
  }
  function onWheel(e) {
    if (fr.mode !== 'fill') return;
    e.preventDefault();
    fr.zoom *= Math.exp(-e.deltaY * 0.0015);
    clampView();
    $('zoom').value = String(fr.zoom);
    drawEditor();
  }

  /* ------------------------------------------------------------ export and send */
  function toBlob(canvas, q) { return new Promise((res) => canvas.toBlob(res, 'image/jpeg', q)); }

  // {ok, w, h, baseline} from the JPEG's markers (SOF0 = baseline, SOF2 = progressive)
  function inspectJpeg(b) {
    if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return { ok: false };
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) return { ok: false };
      const m = b[i + 1];
      if (m === 0xd8 || (m >= 0xd0 && m <= 0xd7) || m === 0x01 || m === 0xff) { i += m === 0xff ? 1 : 2; continue; }
      const len = (b[i + 2] << 8) | b[i + 3];
      if (m === 0xc0 || m === 0xc1 || m === 0xc2) {
        return { ok: true, baseline: m === 0xc0, h: (b[i + 5] << 8) | b[i + 6], w: (b[i + 7] << 8) | b[i + 8] };
      }
      if (m === 0xda) break;
      i += 2 + len;
    }
    return { ok: false };
  }

  async function exportJpeg() {
    const c = document.createElement('canvas');
    c.width = W; c.height = H;
    const savedBlur = fr.blur;
    fr.blur = null;                              // the file gets a blur made at its own size
    renderFrame(c.getContext('2d'), W, H);
    fr.blur = savedBlur;
    for (const q of QUALITIES) {
      const blob = await toBlob(c, q);
      if (!blob) break;
      const bytes = new Uint8Array(await blob.arrayBuffer());
      if (bytes.length > MAX_BYTES) continue;
      const info = inspectJpeg(bytes);
      if (!info.ok || !info.baseline || info.w !== W || info.h !== H) {
        throw new Error('This browser made a JPEG the screen cannot read (not a 320 x 240 baseline JPEG).');
      }
      const t = document.createElement('canvas');   // 96 x 72 thumbnail for the album grid
      t.width = 96; t.height = 72;
      const tx = t.getContext('2d');
      tx.imageSmoothingQuality = 'high';
      tx.drawImage(c, 0, 0, 96, 72);
      return { bytes, thumb: t.toDataURL('image/jpeg', 0.72) };
    }
    throw new Error('The photo is too detailed to fit in 60 KB; try zooming in a little.');
  }

  function newPhotoId() {
    return [...crypto.getRandomValues(new Uint8Array(4))].map((x) => x.toString(16).padStart(2, '0')).join('');
  }

  function chunkOf(jpeg, id, index, count) {
    const data = jpeg.subarray(index * CHUNK, Math.min(jpeg.length, (index + 1) * CHUNK));
    const m = new Uint8Array(HDR + data.length);
    m.set([0x54, 0x4e, 0x50, 0x31], 0);                         // "TNP1"
    for (let i = 0; i < 8; i++) m[4 + i] = id.charCodeAt(i);
    m[12] = cfg.me.charCodeAt(0);
    m[13] = index >> 8; m[14] = index & 255;
    m[15] = count >> 8; m[16] = count & 255;
    const n = jpeg.length;
    m[17] = (n >>> 24) & 255; m[18] = (n >>> 16) & 255; m[19] = (n >>> 8) & 255; m[20] = n & 255;
    m.set(data, HDR);
    return m;
  }

  async function sendCurrent() {
    if (busy) return;
    if (!client || !client.connected) { setMsg('Offline: connect first, then send.', 'warn'); return; }
    busy = true;
    $('framerSend').disabled = true;
    try {
      const { bytes, thumb } = await exportJpeg();
      const targets = devs();
      for (const dev of targets) {               // refuse up front when a screen is known to be full
        const a = albums[dev];
        if (a && ((a.free != null && a.free < bytes.length + FREE_MARGIN) || a.items.length >= (a.max || 24))) {
          throw new Error(`${screenName(dev)} is full. Delete a photo there first.`);
        }
      }
      $('framer').close();
      const id = newPhotoId();
      saveThumb(id, thumb);
      const count = Math.ceil(bytes.length / CHUNK);
      const results = [];
      for (let ti = 0; ti < targets.length; ti++) {
        const dev = targets[ti];
        setMsg(`Sending to ${theirScreen(dev)}…`);
        for (let i = 0; i < count; i++) {
          await publish(topic(dev, 'photo'), chunkOf(bytes, id, i, count));
          setProgress((ti * count + i + 1) / (targets.length * count));
        }
        results.push([dev, waitFor(dev, id, ACK_TIMEOUT_MS)]);
      }
      setMsg(`Sent. Waiting for ${targetLabel()} to save it…`);
      const lines = [];
      for (const [dev, p] of results) {
        const r = await p;
        if (r.state === 'stored') lines.push(`On ${theirScreen(dev)} ✓`);
        else if (r.state === 'timeout') lines.push(`Sent. It will arrive when ${theirScreen(dev)} is back online.`);
        else lines.push(`${screenName(dev)} could not keep it (${{ full: 'no room left', size: 'it arrived incomplete', format: 'it could not read the image', write: 'storage error' }[r.reason] || r.reason || 'error'}).`);
      }
      setMsg(lines.join('  ·  '), lines.every((l) => l.includes('✓')) ? 'ok' : '');
    } catch (e) {
      setMsg(e.message || String(e), 'warn');
      if ($('framer').open) $('framerSend').disabled = false;
    } finally {
      busy = false;
      setProgress(null);
      renderAlbums();
      if (fr.queue.length) nextFile();
    }
  }

  /* ------------------------------------------------------------ wiring */
  function init() {
    $('openPhotos').onclick = open;
    $('photosClose').onclick = () => $('photosDlg').close();
    $('photoAdd').onclick = () => $('photoFile').click();
    $('photoFile').addEventListener('change', (e) => startFiles(e.target.files));
    for (const b of $('fitSeg').children) b.onclick = () => setMode(b.dataset.mode);
    $('zoom').addEventListener('input', () => {
      fr.zoom = Number($('zoom').value);
      clampView();
      drawEditor();
    });
    const c = $('frameCanvas');
    c.addEventListener('pointerdown', onDown);
    c.addEventListener('pointermove', onMove);
    c.addEventListener('pointerup', onUp);
    c.addEventListener('pointercancel', onUp);
    c.addEventListener('wheel', onWheel, { passive: false });
    $('framerCancel').onclick = () => { fr.queue = []; $('framer').close(); };
    $('framerSend').onclick = sendCurrent;
    window.addEventListener('resize', () => { if ($('framer').open) drawEditor(); });
  }

  return { init, topics, onMessage, inspectJpeg, _state: fr, _albums: albums };
})();
