/* Note scenes v1: the web half of control/scene/SPEC.md (the C++ player in firmware/ follows the same text).
 *
 * Works in a browser and in Node (attaches globalThis.TNScene):
 *   const sim = new TNScene.Sim(sceneObj, noteText);   // throws Error with a readable message on bad input
 *   sim.stepTo(seconds); sim.tap(x, y); sim.setText(str); sim.state();
 *   TNScene.draw(ctx2d, sim);                            // 320 x 240 canvas
 * Simulation is fixed-step (dt = 1/30 s, t = k / 30) and uses the SPEC's xorshift32 streams, so the same scene
 * and seed give the same particles and piles as the screen.
 */
(function (root) {
  'use strict';

  const W = 320, H = 240, DT = 1 / 30;
  const MAX_ITEMS = 40, MAX_COPIES = 150, MAX_PARTICLES = 150, MAX_DUR = 30;
  const SHAPES = ['circle', 'ring', 'rect', 'tri', 'star', 'heart', 'moon', 'rock', 'cloud', 'flower', 'sun', 'line', 'text'];
  const ANIM = ['x', 'y', 'size', 'w', 'h', 'r', 'rot', 'x2', 'y2', 'color'];
  const EASES = ['linear', 'in', 'out', 'inout', 'back', 'bounce'];
  const FONTS = { s: { px: 15, lh: 22, bold: false }, m: { px: 20, lh: 29, bold: false },
    l: { px: 30, lh: 42, bold: false }, xl: { px: 40, lh: 56, bold: true } };
  const DEFAULT_TEXT = { shape: 'text', say: '$text', x: 160, y: 14, w: 296, h: 80, font: 'auto', color: '#ffffff', shadow: '#000000' };
  const TAU = Math.PI * 2, RAD = Math.PI / 180;

  /* ---------------------------------------------------------------- random */
  function xs(x) {   // one xorshift32 step on a uint32
    x = (x ^ (x << 13)) >>> 0;
    x = (x ^ (x >>> 17)) >>> 0;
    x = (x ^ (x << 5)) >>> 0;
    return x;
  }
  class Rng {
    constructor(seed) { this.s = (seed >>> 0) || 1; }
    next() { this.s = xs(this.s); return this.s / 4294967296; }
    range(v) {   // v = number or [min, max]; always one draw (SPEC: plain number = range(v, v))
      const r = this.next();
      return Array.isArray(v) ? v[0] + (v[1] - v[0]) * r : v;
    }
  }
  function noise(id, k) {
    let s = ((Math.imul(id >>> 0, 2654435761) >>> 0) + (Math.imul(k >>> 0, 40503) >>> 0) + 1) >>> 0;
    if (!s) s = 1;
    s = xs(xs(xs(s)));
    return s / 4294967296;
  }

  /* ---------------------------------------------------------------- easing and colour */
  function ease(name, p) {
    switch (name) {
      case 'in': return p * p * p;
      case 'out': return 1 - Math.pow(1 - p, 3);
      case 'inout': return p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
      case 'back': return 1 + 2.70158 * Math.pow(p - 1, 3) + 1.70158 * Math.pow(p - 1, 2);
      case 'bounce': {
        const n = 7.5625, d = 2.75;
        if (p < 1 / d) return n * p * p;
        if (p < 2 / d) { p -= 1.5 / d; return n * p * p + 0.75; }
        if (p < 2.5 / d) { p -= 2.25 / d; return n * p * p + 0.9375; }
        p -= 2.625 / d; return n * p * p + 0.984375;
      }
      default: return p;
    }
  }
  function parseColor(c, where) {
    if (typeof c !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(c)) throw new Error(`${where}: colour must look like "#rrggbb" (got ${JSON.stringify(c)})`);
    const n = parseInt(c.slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  const clamp8 = (v) => Math.max(0, Math.min(255, Math.round(v)));
  const hex = (c) => '#' + c.map((v) => clamp8(v).toString(16).padStart(2, '0')).join('');
  const lerp = (a, b, e) => a + (b - a) * e;
  const lerpC = (a, b, e) => [lerp(a[0], b[0], e), lerp(a[1], b[1], e), lerp(a[2], b[2], e)];
  const r3 = (v) => Math.round(v * 1000) / 1000;

  /* ---------------------------------------------------------------- validation */
  const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
  function num(v, def, where) {
    if (v === undefined) return def;
    if (!isNum(v)) throw new Error(`${where} must be a number`);
    return v;
  }
  function rangeVal(v, def, where) {   // number or [min, max]
    if (v === undefined) return def;
    if (isNum(v)) return v;
    if (Array.isArray(v) && v.length === 2 && isNum(v[0]) && isNum(v[1])) return [v[0], v[1]];
    throw new Error(`${where} must be a number or [min, max]`);
  }
  function easeName(v, where) {
    if (v === undefined) return 'linear';
    if (!EASES.includes(v)) throw new Error(`${where}: ease must be one of ${EASES.join(', ')}`);
    return v;
  }

  function normSky(sky) {
    if (sky === undefined) sky = '#14121e';
    if (typeof sky === 'string') { const c = parseColor(sky, 'sky'); return [{ t: 0, top: c, bottom: c, ease: 'linear' }]; }
    if (Array.isArray(sky)) {
      if (!sky.length) throw new Error('sky keys are empty');
      return sky.map((k, i) => ({ t: num(k.t, 0, `sky[${i}].t`), top: parseColor(k.top, `sky[${i}].top`),
        bottom: parseColor(k.bottom ?? k.top, `sky[${i}].bottom`), ease: easeName(k.ease, `sky[${i}]`) }))
        .sort((a, b) => a.t - b.t);
    }
    if (typeof sky === 'object' && sky) {
      const top = parseColor(sky.top, 'sky.top');
      return [{ t: 0, top, bottom: parseColor(sky.bottom ?? sky.top, 'sky.bottom'), ease: 'linear' }];
    }
    throw new Error('sky must be a colour, {top, bottom} or a list of keys');
  }

  function normEmit(e, where, fallbackColor, dur) {
    if (typeof e !== 'object' || !e) throw new Error(`${where} must be an object`);
    const shape = e.shape ?? 'circle';
    if (!SHAPES.includes(shape) || shape === 'text' || shape === 'line') throw new Error(`${where}.shape "${shape}" can't be a particle`);
    const colors = e.colors !== undefined ? e.colors : [e.color ?? fallbackColor];
    if (!Array.isArray(colors) || !colors.length) throw new Error(`${where}.colors must be a non-empty list`);
    return {
      shape,
      start: num(e.start, 0, `${where}.start`), stop: num(e.stop, dur, `${where}.stop`), rate: num(e.rate, 0, `${where}.rate`),
      at: e.at === undefined ? [] : (Array.isArray(e.at) ? e.at.map((v, i) => num(v, 0, `${where}.at[${i}]`)) : [num(e.at, 0, `${where}.at`)]),
      count: Math.max(0, Math.floor(num(e.count, 0, `${where}.count`))),
      x: rangeVal(e.x, 160, `${where}.x`), y: rangeVal(e.y, -10, `${where}.y`),
      vx: rangeVal(e.vx, 0, `${where}.vx`), vy: rangeVal(e.vy, 0, `${where}.vy`),
      radial: e.speed !== undefined,
      speed: rangeVal(e.speed, 0, `${where}.speed`), angle: rangeVal(e.angle, [0, 360], `${where}.angle`),
      size: rangeVal(e.size, 4, `${where}.size`),
      colors: colors.map((c, i) => parseColor(c, `${where}.colors[${i}]`)),
      spin: rangeVal(e.spin, 0, `${where}.spin`),
      gravity: num(e.gravity, 0, `${where}.gravity`), drag: num(e.drag, 0, `${where}.drag`),
      life: num(e.life, 0, `${where}.life`), fade: !!e.fade, pile: !!e.pile,
      max: Math.max(0, Math.floor(num(e.max, MAX_PARTICLES, `${where}.max`))),
    };
  }

  function normItem(it, i, dur) {
    const where = `items[${i}]`;
    if (typeof it !== 'object' || !it) throw new Error(`${where} must be an object`);
    if (it.emit !== undefined) {
      return { kind: 'emit', i, emit: normEmit(it.emit, `${where}.emit`, it.color ?? '#ffffff', dur), acc: 0 };
    }
    const shape = it.shape;
    if (!SHAPES.includes(shape)) throw new Error(`${where}.shape must be one of ${SHAPES.join(', ')} (got ${JSON.stringify(shape)})`);
    const x = num(it.x, 160, `${where}.x`), y = num(it.y, 120, `${where}.y`);
    const isText = shape === 'text', isLine = shape === 'line';
    const base = {
      x, y, size: num(it.size, 10, `${where}.size`),
      w: num(it.w, isText ? 296 : isLine ? 2 : 20, `${where}.w`), h: num(it.h, isText ? 80 : 20, `${where}.h`),
      r: num(it.r, 0, `${where}.r`), rot: num(it.rot, 0, `${where}.rot`),
      x2: num(it.x2, x, `${where}.x2`), y2: num(it.y2, y, `${where}.y2`),
      color: parseColor(it.color ?? '#ffffff', `${where}.color`),
    };
    const keys = {};
    if (it.keys !== undefined) {
      if (!Array.isArray(it.keys)) throw new Error(`${where}.keys must be a list`);
      const ks = it.keys.map((k, j) => ({ k, j, t: num(k.t, 0, `${where}.keys[${j}].t`) })).sort((a, b) => a.t - b.t || a.j - b.j);
      for (const { k, j, t } of ks) {
        const e = easeName(k.ease, `${where}.keys[${j}]`);
        for (const p of ANIM) {
          if (k[p] === undefined) continue;
          const v = p === 'color' ? parseColor(k[p], `${where}.keys[${j}].color`) : num(k[p], 0, `${where}.keys[${j}].${p}`);
          (keys[p] = keys[p] || []).push({ t, v, ease: e });
        }
      }
    }
    let show = null;
    if (it.show !== undefined) {
      if (!Array.isArray(it.show) || !it.show.length) throw new Error(`${where}.show must be [t0] or [t0, t1]`);
      show = [num(it.show[0], 0, `${where}.show`), it.show.length > 1 ? num(it.show[1], 0, `${where}.show`) : Infinity];
    }
    let bob = null;
    if (it.bob !== undefined) {
      if (typeof it.bob !== 'object' || !it.bob) throw new Error(`${where}.bob must be {amp, period}`);
      bob = { amp: num(it.bob.amp, 0, `${where}.bob.amp`), period: num(it.bob.period, 1, `${where}.bob.period`) || 1 };
    }
    const out = {
      kind: 'shape', i, shape, base, keys, show, bob,
      spin: num(it.spin, 0, `${where}.spin`), twinkle: num(it.twinkle, 0, `${where}.twinkle`),
      phase: num(it.phase, 0, `${where}.phase`),
      color2: parseColor(it.color2 ?? '#ffd23f', `${where}.color2`),
      copies: null,
    };
    if (isText) {
      if (it.say !== undefined && typeof it.say !== 'string') throw new Error(`${where}.say must be text`);
      const font = it.font ?? 'auto';
      if (font !== 'auto' && !FONTS[font]) throw new Error(`${where}.font must be s, m, l, xl or auto`);
      const align = it.align ?? 'center';
      if (align !== 'center' && align !== 'left') throw new Error(`${where}.align must be center or left`);
      out.text = { say: it.say ?? '$text', font, align, type: num(it.type, 0, `${where}.type`),
        shadow: it.shadow !== undefined ? parseColor(it.shadow, `${where}.shadow`) : null };
    }
    if (it.copies !== undefined) {
      const c = it.copies;
      if (typeof c !== 'object' || !c) throw new Error(`${where}.copies must be {n, x, y, size}`);
      out.copies = { n: Math.max(0, Math.floor(num(c.n, 0, `${where}.copies.n`))),
        x: rangeVal(c.x, x, `${where}.copies.x`), y: rangeVal(c.y, y, `${where}.copies.y`),
        size: rangeVal(c.size, base.size, `${where}.copies.size`), list: [] };
    }
    return out;
  }

  function normalize(scene) {
    if (typeof scene !== 'object' || !scene || Array.isArray(scene)) throw new Error('a scene must be a JSON object');
    if (scene.v !== 1) throw new Error('scene "v" must be 1');
    const dur = Math.min(MAX_DUR, num(scene.dur, 6, 'dur'));
    if (!(dur > 0)) throw new Error('dur must be more than 0');
    const items = scene.items === undefined ? [] : scene.items;
    if (!Array.isArray(items)) throw new Error('items must be a list');
    if (items.length > MAX_ITEMS) throw new Error(`too many items (${items.length}); the limit is ${MAX_ITEMS}`);
    const norm = items.map((it, i) => normItem(it, i, dur));
    if (!norm.some((it) => it.kind === 'shape' && it.shape === 'text')) norm.push(normItem(DEFAULT_TEXT, norm.length, dur));
    let ground = null;
    if (scene.ground !== undefined) {
      if (typeof scene.ground !== 'object' || !scene.ground) throw new Error('ground must be {y, color}');
      ground = { y: num(scene.ground.y, 220, 'ground.y'), color: parseColor(scene.ground.color ?? '#3a2f25', 'ground.color') };
    }
    let tap = null;
    if (scene.tap !== undefined) {
      if (typeof scene.tap !== 'object' || !scene.tap || typeof scene.tap.burst !== 'object') throw new Error('tap must be {burst: {...}}');
      tap = normEmit(scene.tap.burst, 'tap.burst', '#ffffff', dur);
      tap.count = Math.max(0, Math.floor(num(scene.tap.burst.count, 6, 'tap.burst.count')));
    }
    const seed = scene.seed === undefined ? 1 : num(scene.seed, 1, 'seed');
    return { seed: Math.trunc(seed) >>> 0, dur, loop: !!scene.loop, sky: normSky(scene.sky), ground, items: norm, tap };
  }

  /* ---------------------------------------------------------------- simulation */
  function keyAt(list, t) {
    if (t <= list[0].t) return list[0].v;
    const last = list[list.length - 1];
    if (t >= last.t) return last.v;
    for (let k = 1; k < list.length; k++) {
      const a = list[k - 1], b = list[k];
      if (t < b.t) {
        const e = b.t > a.t ? ease(b.ease, (t - a.t) / (b.t - a.t)) : 1;
        return Array.isArray(a.v) ? lerpC(a.v, b.v, e) : lerp(a.v, b.v, e);
      }
    }
    return last.v;
  }

  class Sim {
    constructor(scene, noteText) {
      this.cfg = normalize(scene);
      this.noteText = noteText == null ? '' : String(noteText);
      this.tapRng = new Rng(((this.cfg.seed ^ 0x9E3779B9) >>> 0) || 1);
      this.tapCount = 0;
      this.reset();
    }

    setText(s) { this.noteText = s == null ? '' : String(s); }

    reset() {
      const c = this.cfg;
      this.k = 0;
      this.t = 0;
      this.rng = new Rng(c.seed);
      this.particles = [];
      this.spawned = 0;
      this.heights = new Float64Array(W).fill(c.ground ? c.ground.y : H);
      let budget = MAX_COPIES;
      for (const it of c.items) {
        if (it.kind === 'emit') { it.acc = 0; it.fired = it.emit.at.map(() => false); it.count = 0; continue; }
        if (!it.copies) continue;
        const cp = it.copies;
        cp.list = [];
        const n = Math.min(cp.n, budget);
        budget -= n;
        for (let j = 0; j < n; j++) {
          const x = this.rng.range(cp.x), y = this.rng.range(cp.y), size = this.rng.range(cp.size);
          cp.list.push({ x, y, size, phase: this.rng.next() * 10 });
        }
      }
    }

    spawn(em, rng, id, owner, at) {
      const x = at ? (rng.next(), at.x) : rng.range(em.x);
      const y = at ? (rng.next(), at.y) : rng.range(em.y);
      let vx, vy;
      if (em.radial) {
        const a = rng.range(em.angle) * RAD, sp = rng.range(em.speed);
        vx = Math.cos(a) * sp; vy = Math.sin(a) * sp;
      } else {
        vx = rng.range(em.vx); vy = rng.range(em.vy);
      }
      const size = rng.range(em.size);
      const ci = Math.min(em.colors.length - 1, Math.floor(rng.next() * em.colors.length));
      const spin = rng.range(em.spin);
      this.particles.push({ id, owner, em, shape: em.shape, x, y, vx, vy, size, rot: 0, spin, age: 0,
        color: em.colors[ci], settled: false });
    }

    ownedBy(it) { let n = 0; for (const p of this.particles) if (p.owner === it) n++; return n; }
    capped(it) { return this.particles.length >= MAX_PARTICLES || this.ownedBy(it) >= it.emit.max; }

    step() {
      const c = this.cfg;
      if (c.loop && this.t >= c.dur) this.reset();
      const t = this.t;
      // 1. emitters
      for (const it of c.items) {
        if (it.kind !== 'emit') continue;
        const em = it.emit;
        if (em.rate > 0 && t >= em.start && t < em.stop) {
          it.acc += em.rate * DT;
          while (it.acc >= 1) {
            if (this.capped(it)) { it.acc = Math.min(it.acc, 1); break; }
            this.spawn(em, this.rng, this.spawned++, it);
            it.acc -= 1;
          }
        }
        for (let j = 0; j < em.at.length; j++) {
          if (it.fired[j] || t < em.at[j]) continue;
          it.fired[j] = true;
          for (let n = 0; n < em.count && !this.capped(it); n++) this.spawn(em, this.rng, this.spawned++, it);
        }
      }
      // 2. particles
      const keep = [];
      for (const p of this.particles) {
        if (p.settled) { keep.push(p); continue; }
        const em = p.em;
        p.vy += em.gravity * DT;
        if (em.drag) { p.vx *= 1 - em.drag * DT; p.vy *= 1 - em.drag * DT; }
        p.x += p.vx * DT;
        p.y += p.vy * DT;
        p.rot += p.spin * DT;
        p.age += DT;
        if (em.life > 0 && p.age >= em.life) continue;
        if (em.pile) this.land(p);
        else if (p.y - p.size > H || p.x < -60 || p.x > 380) continue;
        keep.push(p);
      }
      this.particles = keep;
      // 3. time
      this.k += 1;
      this.t = this.k / 30;
    }

    // SPEC "Pile": collision radius r = 0.8 size; a rock on a peak rolls toward the lower edge
    land(p) {
      const r = 0.8 * p.size, h = this.heights;
      const cx = (x) => Math.max(r, Math.min(W - r, x));
      const col = (v) => Math.max(0, Math.min(W - 1, Math.floor(v)));
      const topAt = (x) => { let m = Infinity; for (let c = col(x - r); c <= col(x + r); c++) m = Math.min(m, h[c]); return m; };
      p.x = cx(p.x);
      let top = topAt(p.x);
      if (p.y + r < top) return;
      for (let i = 0; i < 8; i++) {
        const hl = h[col(p.x - r)], hr = h[col(p.x + r)];
        if (Math.max(hl, hr) - top <= r / 2) break;
        p.x += hr > hl ? r / 2 : -r / 2;
        p.x = cx(p.x);
        top = topAt(p.x);
      }
      p.y = top - r;
      p.settled = true;
      for (let c = col(p.x - r); c <= col(p.x + r); c++) {
        const d = c + 0.5 - p.x;
        if (Math.abs(d) < r) h[c] = Math.min(h[c], p.y - Math.sqrt(r * r - d * d));
      }
    }

    stepTo(t) {
      let guard = 0;
      while (this.t < t - 1e-9 && guard++ < 30 * 120) this.step();
    }

    tap(x, y) {
      const em = this.cfg.tap;
      if (!em) return false;
      for (let n = 0; n < em.count && this.particles.length < MAX_PARTICLES; n++) {
        this.spawn(em, this.tapRng, 1000000 + this.tapCount++, 'tap', { x, y });
      }
      return true;
    }

    skyAt(t) {
      const keys = this.cfg.sky;
      if (t <= keys[0].t) return { top: keys[0].top, bottom: keys[0].bottom };
      const last = keys[keys.length - 1];
      if (t >= last.t) return { top: last.top, bottom: last.bottom };
      for (let k = 1; k < keys.length; k++) {
        const a = keys[k - 1], b = keys[k];
        if (t < b.t) {
          const e = b.t > a.t ? ease(b.ease, (t - a.t) / (b.t - a.t)) : 1;
          return { top: lerpC(a.top, b.top, e), bottom: lerpC(a.bottom, b.bottom, e) };
        }
      }
      return { top: last.top, bottom: last.bottom };
    }

    // evaluated props of an item (or one copy) at the current time
    evalItem(it, cp) {
      const t = this.t, b = it.base;
      const o = { x: b.x, y: b.y, size: b.size, w: b.w, h: b.h, r: b.r, rot: b.rot, x2: b.x2, y2: b.y2, color: b.color };
      let phase = it.phase;
      if (cp) { o.x = cp.x; o.y = cp.y; o.size = cp.size; phase = cp.phase; }
      else for (const p in it.keys) o[p] = keyAt(it.keys[p], t);
      if (it.spin) o.rot += it.spin * t;
      if (it.bob) o.y += it.bob.amp * Math.sin(TAU * (t + phase) / it.bob.period);
      if (it.twinkle) {
        const f = 0.55 + 0.45 * Math.sin(TAU * (t + phase) / it.twinkle);
        o.color = [o.color[0] * f, o.color[1] * f, o.color[2] * f];
      }
      o.vis = !it.show || (t >= it.show[0] && t < it.show[1]);
      if (it.text) o.text = this.visibleText(it);
      return o;
    }

    fullText(it) { return it.text.say.split('$text').join(this.noteText); }

    visibleText(it) {
      const chars = Array.from(this.fullText(it));
      const ty = it.text.type;
      if (!(ty > 0)) return chars.join('');
      const t0 = it.show ? it.show[0] : 0;
      const n = this.t < t0 ? 0 : Math.min(chars.length, Math.floor((this.t - t0) / ty));
      return chars.slice(0, n).join('');
    }

    particleSize(p) {
      const em = p.em;
      if (em.fade && em.life > 0 && p.age > 0.7 * em.life) return p.size * Math.max(0, (em.life - p.age) / (0.3 * em.life));
      return p.size;
    }

    state() {
      const sky = this.skyAt(this.t);
      const items = [];
      for (const it of this.cfg.items) {
        if (it.kind !== 'shape') continue;
        const list = it.copies ? it.copies.list : [null];
        list.forEach((cp, ci) => {
          const o = this.evalItem(it, cp);
          const e = { i: it.i, c: cp ? ci : -1, shape: it.shape, x: r3(o.x), y: r3(o.y), size: r3(o.size), w: r3(o.w), h: r3(o.h),
            r: r3(o.r), rot: r3(o.rot), x2: r3(o.x2), y2: r3(o.y2), color: hex(o.color), vis: o.vis };
          if (it.text) e.text = o.text;
          items.push(e);
        });
      }
      return {
        t: r3(this.t),
        sky: { top: hex(sky.top), bottom: hex(sky.bottom) },
        items,
        particles: this.particles.map((p) => ({ id: p.id, shape: p.shape, x: r3(p.x), y: r3(p.y), size: r3(this.particleSize(p)),
          rot: r3(p.rot), color: hex(p.color), settled: p.settled })),
        heights: Array.from(this.heights, r3),
      };
    }
  }

  /* ---------------------------------------------------------------- drawing */
  function skyRow(sky, y) {
    const f = Math.max(0, Math.min(239, Math.round(y))) / 239;
    return lerpC(sky.top, sky.bottom, f);
  }

  function poly(ctx, pts, col) {
    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    ctx.closePath();
    ctx.fill();
  }
  function disc(ctx, x, y, r, col) {
    if (r <= 0) return;
    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, TAU);
    ctx.fill();
  }
  function rotPt(px, py, rot) {
    const c = Math.cos(rot * RAD), s = Math.sin(rot * RAD);
    return [px * c - py * s, px * s + py * c];
  }

  // one shape: o = {x, y, size, w, h, r, rot, x2, y2, color:[r,g,b]}, id for rock noise
  function drawShape(ctx, shape, o, id, sky, color2) {
    const s = o.size, x = o.x, y = o.y, col = hex(o.color);
    switch (shape) {
      case 'circle': disc(ctx, x, y, s, col); break;
      case 'ring': {
        if (s <= 0) break;
        const th = Math.max(2, s / 6);
        ctx.strokeStyle = col; ctx.lineWidth = th;
        ctx.beginPath(); ctx.arc(x, y, Math.max(0, s - th / 2), 0, TAU); ctx.stroke();
        break;
      }
      case 'rect': {
        const w = Math.max(0, o.w), h = Math.max(0, o.h), r = Math.max(0, Math.min(o.r, w / 2, h / 2));
        ctx.fillStyle = col;
        ctx.beginPath();
        if (ctx.roundRect) ctx.roundRect(x - w / 2, y - h / 2, w, h, r); else ctx.rect(x - w / 2, y - h / 2, w, h);
        ctx.fill();
        break;
      }
      case 'tri': {
        const pts = [[0, -s], [s, s], [-s, s]].map(([px, py]) => { const p = rotPt(px, py, o.rot); return [x + p[0], y + p[1]]; });
        poly(ctx, pts, col);
        break;
      }
      case 'star': {
        const pts = [];
        for (let i = 0; i < 10; i++) {
          const a = (-90 + i * 36 + o.rot) * RAD, rr = i % 2 ? s * 0.45 : s;
          pts.push([x + rr * Math.cos(a), y + rr * Math.sin(a)]);
        }
        poly(ctx, pts, col);
        break;
      }
      case 'heart': {
        if (s <= 0) break;
        disc(ctx, x - s / 2, y - s / 4, s / 2 + 1, col);
        disc(ctx, x + s / 2, y - s / 4, s / 2 + 1, col);
        poly(ctx, [[x - s - 1, y - s / 8], [x + s + 1, y - s / 8], [x, y + s]], col);
        break;
      }
      case 'moon':
        disc(ctx, x, y, s, col);
        disc(ctx, x + 0.4 * s, y - 0.2 * s, 0.75 * s, hex(skyRow(sky, y)));
        break;
      case 'rock': {
        const pts = [];
        for (let k = 0; k < 7; k++) {
          const j1 = noise(id, 2 * k) * 2 - 1, j2 = noise(id, 2 * k + 1);
          const a = (k * 360 / 7 + o.rot + j1 * 20) * RAD, rr = s * (0.75 + 0.3 * j2);
          pts.push([x + rr * Math.cos(a), y + rr * Math.sin(a)]);
        }
        poly(ctx, pts, col);
        break;
      }
      case 'cloud':
        disc(ctx, x - 0.6 * s, y + 0.1 * s, 0.5 * s, col);
        disc(ctx, x, y - 0.15 * s, 0.65 * s, col);
        disc(ctx, x + 0.6 * s, y + 0.1 * s, 0.5 * s, col);
        ctx.fillStyle = col;
        ctx.fillRect(x - 0.6 * s, y + 0.1 * s, 1.2 * s, 0.5 * s);
        break;
      case 'flower':
        for (let k = 0; k < 5; k++) {
          const a = (-90 + 72 * k + o.rot) * RAD;
          disc(ctx, x + 0.5 * s * Math.cos(a), y + 0.5 * s * Math.sin(a), 0.4 * s, col);
        }
        disc(ctx, x, y, 0.3 * s, hex(color2));
        break;
      case 'sun':
        disc(ctx, x, y, 0.5 * s, col);
        ctx.strokeStyle = col; ctx.lineWidth = 2.5; ctx.lineCap = 'round';
        for (let k = 0; k < 8; k++) {
          const a = (45 * k + o.rot) * RAD;
          ctx.beginPath();
          ctx.moveTo(x + 0.65 * s * Math.cos(a), y + 0.65 * s * Math.sin(a));
          ctx.lineTo(x + s * Math.cos(a), y + s * Math.sin(a));
          ctx.stroke();
        }
        break;
      case 'line':
        ctx.strokeStyle = col; ctx.lineWidth = Math.max(0.5, o.w); ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(o.x2, o.y2); ctx.stroke();
        break;
      default: break;
    }
  }

  function fontCss(f) { return `${f.bold ? 'bold ' : ''}${f.px}px "Helvetica Neue", Helvetica, Arial, sans-serif`; }

  function wrap(ctx, text, maxW) {
    const lines = [];
    for (const para of text.split('\n')) {
      const words = para.split(' ');
      let line = '';
      for (const w0 of words) {
        let w = w0;
        const cand = line ? line + ' ' + w : w;
        if (ctx.measureText(cand).width <= maxW) { line = cand; continue; }
        if (line) { lines.push(line); line = ''; }
        while (ctx.measureText(w).width > maxW && w.length > 1) {   // a word wider than the line: break it
          let n = w.length - 1;
          while (n > 1 && ctx.measureText(w.slice(0, n)).width > maxW) n--;
          lines.push(w.slice(0, n));
          w = w.slice(n);
        }
        line = w;
      }
      lines.push(line);
    }
    return lines;
  }

  function drawText(ctx, sim, it, o) {
    const full = sim.fullText(it);
    if (!full) return;
    const w = Math.max(10, o.w), h = Math.max(10, o.h);
    let font = FONTS[it.text.font], lines;
    if (!font) {   // auto: largest that fits in w x h
      for (const name of ['xl', 'l', 'm', 's']) {
        font = FONTS[name];
        ctx.font = fontCss(font);
        lines = wrap(ctx, full, w);
        if (lines.length * font.lh <= h) break;
      }
    } else {
      ctx.font = fontCss(font);
      lines = wrap(ctx, full, w);
    }
    ctx.font = fontCss(font);
    ctx.textBaseline = 'top';
    ctx.textAlign = it.text.align === 'left' ? 'left' : 'center';
    let left = Array.from(o.text).length;   // typewriter: reveal characters over the already-wrapped lines
    const col = hex(o.color), sh = it.text.shadow ? hex(it.text.shadow) : null;
    lines.forEach((ln, li) => {
      if (left <= 0) return;
      const chars = Array.from(ln);
      const part = chars.slice(0, left).join('');
      left -= chars.length + 1;   // + the space or newline the wrap consumed
      const yy = o.y + li * font.lh + (font.lh - font.px) / 2;
      if (sh) { ctx.fillStyle = sh; ctx.fillText(part, o.x + 2, yy + 2); }
      ctx.fillStyle = col;
      ctx.fillText(part, o.x, yy);
    });
  }

  function draw(ctx, sim) {
    const c = sim.cfg, sky = sim.skyAt(sim.t);
    for (let y = 0; y < H; y++) {   // vertical gradient, one row at a time (as the screen does)
      ctx.fillStyle = hex(lerpC(sky.top, sky.bottom, y / 239));
      ctx.fillRect(0, y, W, 1);
    }
    if (c.ground) { ctx.fillStyle = hex(c.ground.color); ctx.fillRect(0, c.ground.y, W, H - c.ground.y); }
    const drawParticles = (owner) => {
      for (const p of sim.particles) {
        if (p.owner !== owner) continue;
        const size = sim.particleSize(p);
        if (size <= 0) continue;
        drawShape(ctx, p.shape, { x: p.x, y: p.y, size, w: size * 2, h: size * 2, r: 0, rot: p.rot, x2: p.x, y2: p.y, color: p.color },
          p.id, sky, [255, 210, 63]);
      }
    };
    for (const it of c.items) {
      if (it.kind === 'emit') { drawParticles(it); continue; }
      const list = it.copies ? it.copies.list : [null];
      list.forEach((cp, ci) => {
        const o = sim.evalItem(it, cp);
        if (!o.vis) return;
        if (it.shape === 'text') { drawText(ctx, sim, it, o); return; }
        const id = cp ? 200000 + it.i * 1000 + ci : 100000 + it.i;
        drawShape(ctx, it.shape, o, id, sky, it.color2);
      });
    }
    drawParticles('tap');   // tap bursts on top
  }

  root.TNScene = { Sim, draw, normalize, noise, Rng, W, H, DT, MAX_PARTICLES };
})(typeof globalThis !== 'undefined' ? globalThis : this);
