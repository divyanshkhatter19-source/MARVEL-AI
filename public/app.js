import * as THREE from './vendor/three.module.js';
import { RoomEnvironment } from './vendor/RoomEnvironment.js';
import { marked } from './vendor/marked.esm.js';
import DOMPurify from './vendor/purify.es.mjs';

const $ = (sel) => document.querySelector(sel);
const STORE_KEY = 'marvel-ai-chat-v2';
const PREFS_KEY = 'marvel-ai-prefs';

const prefs = Object.assign(
  { sound: true, calm: window.matchMedia('(prefers-reduced-motion: reduce)').matches },
  safeJSON(localStorage.getItem(PREFS_KEY)) || {}
);
function savePrefs() { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); }
function safeJSON(s) { try { return JSON.parse(s); } catch { return null; } }

/* =====================================================================
   SOUND: everything is synthesised, no audio files.
   ===================================================================== */
const sound = (() => {
  let ctx = null;
  const get = () => {
    if (!prefs.sound) return null;
    if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state === 'suspended') ctx.resume();
    return ctx;
  };

  function noise(c, dur) {
    const buf = c.createBuffer(1, c.sampleRate * dur, c.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length);
    const src = c.createBufferSource();
    src.buffer = buf;
    return src;
  }

  return {
    // Big brass-ish hit for the title card
    fanfare() {
      const c = get(); if (!c) return;
      const t = c.currentTime;
      const out = c.createGain(); out.gain.value = 0.0001; out.connect(c.destination);
      out.gain.exponentialRampToValueAtTime(0.32, t + 0.08);
      out.gain.exponentialRampToValueAtTime(0.0001, t + 3.2);
      const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.Q.value = 4;
      lp.frequency.setValueAtTime(300, t);
      lp.frequency.exponentialRampToValueAtTime(2600, t + 0.6);
      lp.frequency.exponentialRampToValueAtTime(600, t + 3);
      lp.connect(out);
      [65.41, 98.0, 130.81, 164.81, 196.0].forEach((f, i) => {
        const o = c.createOscillator(); o.type = 'sawtooth';
        o.frequency.value = f; o.detune.value = (i % 2 ? 6 : -6);
        o.connect(lp); o.start(t); o.stop(t + 3.3);
      });
      const n = noise(c, 0.5); const ng = c.createGain(); ng.gain.value = 0.25;
      const hp = c.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 1200;
      n.connect(hp).connect(ng).connect(c.destination); n.start(t);
    },
    whoosh() {
      const c = get(); if (!c) return;
      const t = c.currentTime;
      const n = noise(c, 0.7);
      const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = 1.2;
      bp.frequency.setValueAtTime(400, t); bp.frequency.exponentialRampToValueAtTime(3000, t + 0.6);
      const g = c.createGain(); g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.25, t + 0.15); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.7);
      n.connect(bp).connect(g).connect(c.destination); n.start(t);
    },
    clang() { // shield hit
      const c = get(); if (!c) return;
      const t = c.currentTime;
      [523, 1312, 2088, 3370].forEach((f, i) => {
        const o = c.createOscillator(); o.type = 'sine'; o.frequency.value = f;
        const g = c.createGain(); g.gain.setValueAtTime(0.12 / (i + 1), t);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 1.4 - i * 0.25);
        o.connect(g).connect(c.destination); o.start(t); o.stop(t + 1.5);
      });
    },
    tick() {
      const c = get(); if (!c) return;
      const t = c.currentTime;
      const o = c.createOscillator(); o.type = 'square'; o.frequency.value = 880;
      const g = c.createGain(); g.gain.setValueAtTime(0.05, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.06);
      o.connect(g).connect(c.destination); o.start(t); o.stop(t + 0.07);
    },
  };
})();

/* =====================================================================
   3D SCENE: shield, six orbiting gems, drifting dust
   ===================================================================== */
const scene3d = (() => {
  const canvas = $('#scene');
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
  } catch {
    canvas.remove();
    return { setMode() {}, relayout() {}, setBusy() {}, hit() {}, flyIn() {} };
  }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 100);
  camera.position.set(0, 0, 10);

  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;

  const key = new THREE.DirectionalLight(0xfff1dd, 2.2); key.position.set(-3, 4, 6); scene.add(key);
  const rim = new THREE.DirectionalLight(0xff3030, 2.5); rim.position.set(4, -2, -3); scene.add(rim);
  const fill = new THREE.DirectionalLight(0x4a7dff, 0.8); fill.position.set(3, 2, 4); scene.add(fill);
  scene.add(new THREE.AmbientLight(0xffffff, 0.15));

  /* ---- shield face texture ---- */
  function faceTexture() {
    const S = 1024, c = document.createElement('canvas'); c.width = c.height = S;
    const g = c.getContext('2d'); const cx = S / 2;
    const ring = (r, color) => { g.beginPath(); g.arc(cx, cx, r * cx, 0, Math.PI * 2); g.fillStyle = color; g.fill(); };
    ring(1.0, '#b3121b');
    ring(0.79, '#d9d6cf');
    ring(0.59, '#b3121b');
    ring(0.40, '#16368a');
    // five-point star
    g.beginPath();
    for (let i = 0; i < 10; i++) {
      const r = (i % 2 ? 0.152 : 0.385) * cx;
      const a = -Math.PI / 2 + (i * Math.PI) / 5;
      g.lineTo(cx + r * Math.cos(a), cx + r * Math.sin(a));
    }
    g.closePath(); g.fillStyle = '#e8e6e1'; g.fill();
    // grooves between bands
    g.strokeStyle = 'rgba(0,0,0,.55)'; g.lineWidth = 5;
    [0.79, 0.59, 0.40].forEach((r) => { g.beginPath(); g.arc(cx, cx, r * cx, 0, Math.PI * 2); g.stroke(); });
    // battle wear: scratches and scuffs
    for (let i = 0; i < 420; i++) {
      const a = Math.random() * Math.PI * 2, r = Math.random() * cx;
      const x = cx + r * Math.cos(a), y = cx + r * Math.sin(a);
      const len = 6 + Math.random() * 40, ang = Math.random() * Math.PI;
      g.strokeStyle = `rgba(${Math.random() < 0.5 ? '255,255,255' : '0,0,0'},${0.04 + Math.random() * 0.1})`;
      g.lineWidth = 0.6 + Math.random() * 1.2;
      g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len); g.stroke();
    }
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
    return t;
  }
  function roughTexture() {
    const S = 256, c = document.createElement('canvas'); c.width = c.height = S;
    const g = c.getContext('2d'); const img = g.createImageData(S, S);
    for (let i = 0; i < img.data.length; i += 4) {
      const v = 95 + Math.random() * 60;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = v; img.data[i + 3] = 255;
    }
    g.putImageData(img, 0, 0);
    const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(3, 3);
    return t;
  }

  /* ---- shield geometry: a shallow dish ---- */
  const R = 1, DEPTH = 0.22;
  const profile = [];
  for (let i = 48; i >= 0; i--) {
    const r = (R * i) / 48;
    profile.push(new THREE.Vector2(Math.max(r, 0.0001), DEPTH * (1 - (r / R) ** 2)));
  }
  const dish = new THREE.LatheGeometry(profile, 128);
  dish.rotateX(Math.PI / 2); // apex (+Y) now points at the camera (+Z)
  const pos = dish.attributes.position, uv = dish.attributes.uv;
  for (let i = 0; i < pos.count; i++) uv.setXY(i, pos.getX(i) / (2 * R) + 0.5, pos.getY(i) / (2 * R) + 0.5);
  dish.computeVertexNormals();

  const shield = new THREE.Group();
  const front = new THREE.Mesh(dish, new THREE.MeshPhysicalMaterial({
    map: faceTexture(), roughnessMap: roughTexture(),
    metalness: 0.6, roughness: 0.42, clearcoat: 0.5, clearcoatRoughness: 0.3,
  }));
  const back = new THREE.Mesh(dish, new THREE.MeshStandardMaterial({
    color: 0x6d6f75, metalness: 0.9, roughness: 0.5, roughnessMap: roughTexture(), side: THREE.BackSide,
  }));
  const rimRing = new THREE.Mesh(
    new THREE.TorusGeometry(R, 0.035, 20, 160),
    new THREE.MeshStandardMaterial({ color: 0x9c1018, metalness: 0.75, roughness: 0.35 })
  );
  // raised star on the boss
  const starShape = new THREE.Shape();
  for (let i = 0; i < 10; i++) {
    const r = (i % 2 ? 0.152 : 0.385) * R; // same proportions as the painted star
    const a = Math.PI / 2 + (i * Math.PI) / 5;
    starShape[i === 0 ? 'moveTo' : 'lineTo'](r * Math.cos(a), r * Math.sin(a));
  }
  const star = new THREE.Mesh(
    new THREE.ExtrudeGeometry(starShape, { depth: 0.025, bevelEnabled: true, bevelThickness: 0.015, bevelSize: 0.012, bevelSegments: 3 }),
    new THREE.MeshPhysicalMaterial({ color: 0xeceae4, metalness: 0.7, roughness: 0.28, clearcoat: 0.6 })
  );
  star.position.z = DEPTH - 0.02;
  shield.add(front, back, rimRing, star);
  scene.add(shield);

  /* ---- six gems orbiting the shield ---- */
  const gemColors = [0x2b7bff, 0xffd02b, 0xff2b3a, 0x9b4dff, 0x2bdc6a, 0xff8a1f];
  const gems = gemColors.map((col, i) => {
    const m = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.11, 0),
      new THREE.MeshStandardMaterial({ color: col, emissive: col, emissiveIntensity: 0.5, metalness: 0.3, roughness: 0.2, flatShading: true })
    );
    m.scale.y = 1.45;
    m.userData.phase = (i / gemColors.length) * Math.PI * 2;
    scene.add(m);
    return m;
  });

  /* ---- dust ---- */
  const dustGeo = new THREE.BufferGeometry();
  const N = 700, dp = new Float32Array(N * 3);
  for (let i = 0; i < N; i++) { dp[i * 3] = (Math.random() - 0.5) * 22; dp[i * 3 + 1] = (Math.random() - 0.5) * 14; dp[i * 3 + 2] = (Math.random() - 0.5) * 8 - 2; }
  dustGeo.setAttribute('position', new THREE.BufferAttribute(dp, 3));
  const dust = new THREE.Points(dustGeo, new THREE.PointsMaterial({ color: 0xf3efe6, size: 0.025, transparent: true, opacity: 0.5, depthWrite: false }));
  scene.add(dust);

  /* ---- layout: map a screen rect to world space ---- */
  let W = 1, H = 1;
  const worldPerPx = () => (2 * camera.position.z * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))) / H;
  const target = { x: 0, y: 0, s: 0.0001 };
  const current = { x: -12, y: 2, s: 1 };
  let mode = 'hidden';

  function computeTarget() {
    const k = worldPerPx();
    if (mode === 'welcome') {
      const spot = document.querySelector('.shield-spot');
      const r = spot && spot.getBoundingClientRect();
      if (r && r.height > 0) {
        const size = Math.min(r.height * 0.86, r.width * 0.8);
        target.x = (r.left + r.width / 2 - W / 2) * k;
        target.y = -(r.top + r.height / 2 - H / 2) * k;
        target.s = (size * k) / 2 / (R * 1.15);
        return;
      }
    }
    if (mode === 'chat') {
      const side = (W - 760) / 2;
      if (side > 230) {
        const size = Math.min(side * 0.75, 330);
        target.x = (W - side / 2 - W / 2) * k;
        target.y = -(H * 0.55 - H / 2) * k;
        target.s = (size * k) / 2 / (R * 1.15);
        return;
      }
    }
    target.s = 0.0001; // nowhere to put it
  }

  function resize() {
    W = window.innerWidth; H = window.innerHeight;
    renderer.setSize(W, H, false);
    camera.aspect = W / H; camera.updateProjectionMatrix();
    computeTarget();
  }
  window.addEventListener('resize', resize);
  resize();

  /* ---- pointer tilt ---- */
  const pointer = { x: 0, y: 0 };
  window.addEventListener('pointermove', (e) => { pointer.x = e.clientX / W - 0.5; pointer.y = e.clientY / H - 0.5; });

  let spin = 0, spinVel = 0, busy = false, throwT = -1;
  let last = performance.now(), elapsed = 0;

  function frame() {
    const now = performance.now();
    const dt = Math.min((now - last) / 1000, 0.05); last = now;
    const t = (elapsed += dt);
    const calm = prefs.calm;

    // ease towards layout target
    const ease = 1 - Math.pow(throwT >= 0 ? 0.02 : 0.0015, dt);
    current.x += (target.x - current.x) * ease;
    current.y += (target.y - current.y) * ease;
    current.s += (target.s - current.s) * ease;
    if (throwT >= 0) { throwT += dt; if (throwT > 1.6) throwT = -1; }

    // spin: idle drift, faster while an answer streams, impulse on click
    const baseVel = calm ? 0 : busy ? 6 : 0.35;
    spinVel += (baseVel - spinVel) * (1 - Math.pow(0.25, dt));
    spin += spinVel * dt;

    shield.position.set(current.x, current.y + (calm ? 0 : Math.sin(t * 1.1) * 0.04 * current.s), 0);
    shield.scale.setScalar(current.s);
    shield.rotation.set(
      (calm ? 0 : pointer.y * 0.5) + 0.12,
      (calm ? 0 : pointer.x * 0.7) + (throwT >= 0 ? (1 - throwT / 1.6) * 6 : 0),
      -spin
    );

    gems.forEach((g, i) => {
      const a = g.userData.phase + (calm ? 0 : t * 0.35);
      const orbit = 1.55 * current.s * 1.15;
      g.position.set(
        current.x + Math.cos(a) * orbit,
        current.y + Math.sin(a) * orbit * 0.38 + Math.sin(a * 2 + i) * 0.04,
        Math.sin(a) * orbit * 0.9
      );
      g.scale.setScalar(Math.max(current.s, 0.0001) * 1.15);
      g.scale.y *= 1.45;
      g.rotation.y = t * (0.8 + i * 0.1);
      g.material.emissiveIntensity = 0.45 + Math.sin(t * 2 + i) * 0.2;
    });

    if (!calm) { dust.rotation.y = t * 0.01; dust.position.y = Math.sin(t * 0.2) * 0.2; }

    renderer.render(scene, camera);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  return {
    setMode(m) { mode = m; requestAnimationFrame(computeTarget); },
    relayout: computeTarget,
    setBusy(b) { busy = b; },
    hit() { spinVel += 18; },
    flyIn() { current.x = -14; current.y = 3; current.s = target.s || 1; throwT = 0; },
  };
})();

/* =====================================================================
   INTRO: flipping comic panels that resolve into the title card
   ===================================================================== */
const intro = (() => {
  const el = $('#intro');
  const book = $('#flipbook');
  const SFX = ['WHAM', 'KRAKOOM', 'BLAM', 'ZZZAP', 'THOOM', 'KA-POW', 'SHRAAK', 'BOOM', 'FWOOSH', 'KRAK'];
  const PALETTES = [
    ['#c8141c', 'rgba(0,0,0,.35)'], ['#1f4fa8', 'rgba(0,0,0,.35)'], ['#f2b631', 'rgba(170,40,0,.45)'],
    ['#f3efe6', 'rgba(200,20,30,.35)'], ['#4b1f7a', 'rgba(0,0,0,.4)'], ['#13874a', 'rgba(0,0,0,.35)'],
    ['#151515', 'rgba(255,255,255,.18)'], ['#e0561b', 'rgba(0,0,0,.35)'],
  ];
  const ink = '#0b0b0b';
  const MOTIFS = [
    // star
    () => `<polygon points="50,12 59,40 89,40 65,57 74,86 50,68 26,86 35,57 11,40 41,40" fill="${pick(['#fff', ink, '#f2b631'])}" stroke="${ink}" stroke-width="3"/>`,
    // round shield
    () => `<circle cx="50" cy="50" r="36" fill="#c8141c" stroke="${ink}" stroke-width="3"/><circle cx="50" cy="50" r="27" fill="#eee"/><circle cx="50" cy="50" r="19" fill="#c8141c"/><circle cx="50" cy="50" r="12" fill="#1f4fa8"/><polygon points="50,40 53,47 60,47 54,52 56,59 50,55 44,59 46,52 40,47 47,47" fill="#fff"/>`,
    // lightning
    () => `<polygon points="58,6 26,54 46,54 36,94 76,40 54,40" fill="#f2e23a" stroke="${ink}" stroke-width="3"/>`,
    // hammer
    () => `<g transform="rotate(${rnd(-35, 35)} 50 50)"><rect x="46" y="40" width="8" height="52" fill="#6b4a2b" stroke="${ink}" stroke-width="3"/><rect x="24" y="18" width="52" height="28" fill="#9aa0a8" stroke="${ink}" stroke-width="3"/></g>`,
    // claw slashes
    () => `<g stroke="${ink}" stroke-width="7" stroke-linecap="round"><line x1="22" y1="20" x2="58" y2="86"/><line x1="38" y1="14" x2="74" y2="80"/><line x1="54" y1="10" x2="88" y2="72"/></g><g stroke="#e8e8e8" stroke-width="3" stroke-linecap="round"><line x1="22" y1="20" x2="58" y2="86"/><line x1="38" y1="14" x2="74" y2="80"/><line x1="54" y1="10" x2="88" y2="72"/></g>`,
    // web
    () => `<g stroke="${ink}" stroke-width="1.6" fill="none">${[0, 30, 60, 90, 120, 150].map((a) => `<line x1="${50 - 60 * Math.cos(a * Math.PI / 180)}" y1="${50 - 60 * Math.sin(a * Math.PI / 180)}" x2="${50 + 60 * Math.cos(a * Math.PI / 180)}" y2="${50 + 60 * Math.sin(a * Math.PI / 180)}"/>`).join('')}${[12, 24, 36, 48].map((r) => `<circle cx="50" cy="50" r="${r}"/>`).join('')}</g>`,
    // reactor ring
    () => `<circle cx="50" cy="50" r="30" fill="#bff3ff" stroke="${ink}" stroke-width="4"/><circle cx="50" cy="50" r="20" fill="none" stroke="#2bb8e0" stroke-width="6"/><polygon points="50,36 63,58 37,58" fill="none" stroke="${ink}" stroke-width="3"/>`,
    // skyline
    () => `<g fill="${ink}">${Array.from({ length: 9 }, (_, i) => `<rect x="${i * 11 + 2}" y="${100 - rnd(25, 70)}" width="10" height="100"/>`).join('')}</g>`,
    // eyes / mask
    () => `<path d="M10 50 Q50 18 90 50 Q50 70 10 50Z" fill="${ink}"/><path d="M24 48 Q34 38 44 48 Q34 52 24 48Z" fill="#fff"/><path d="M56 48 Q66 38 76 48 Q66 52 56 48Z" fill="#fff"/>`,
    // burst
    () => `<polygon points="${Array.from({ length: 24 }, (_, i) => { const r = i % 2 ? 22 : 46; const a = (i / 24) * Math.PI * 2; return `${50 + r * Math.cos(a)},${50 + r * Math.sin(a)}`; }).join(' ')}" fill="#f2e23a" stroke="${ink}" stroke-width="3"/>`,
  ];
  function pick(a) { return a[Math.floor(Math.random() * a.length)]; }
  function rnd(a, b) { return a + Math.random() * (b - a); }

  const cells = [];
  for (let i = 0; i < 12; i++) { const d = document.createElement('div'); d.className = 'fp'; book.appendChild(d); cells.push(d); }

  function paint(cell) {
    const [c1, c2] = pick(PALETTES);
    cell.style.setProperty('--c1', c1);
    cell.style.setProperty('--c2', c2);
    cell.style.setProperty('--lines', Math.random() < 0.6 ? 1 : 0);
    cell.style.setProperty('--fx', `${rnd(20, 80)}%`);
    cell.style.setProperty('--fy', `${rnd(20, 80)}%`);
    const s = rnd(0.7, 1.4);
    cell.innerHTML = `<svg viewBox="0 0 100 100" preserveAspectRatio="xMidYMid ${Math.random() < 0.5 ? 'meet' : 'slice'}"><g transform="translate(50 50) scale(${s}) rotate(${rnd(-20, 20)}) translate(-50 -50)">${pick(MOTIFS)()}</g></svg>`;
    if (Math.random() < 0.45) {
      // CSSOM, not a style="" attribute, so the strict CSP allows it
      const sfx = document.createElement('span');
      sfx.className = 'sfx';
      sfx.textContent = pick(SFX);
      sfx.style.setProperty('--sx', `${rnd(4, 40)}%`);
      sfx.style.setProperty('--sy', `${rnd(10, 60)}%`);
      sfx.style.setProperty('--sr', `${rnd(-14, 10)}deg`);
      sfx.style.setProperty('--sfx', pick(['#fff', '#f2e23a', '#ff3b3b']));
      cell.appendChild(sfx);
    }
  }

  let running = false, done = null;

  function play() {
    return new Promise((resolve) => {
      done = resolve;
      if (sessionStorage.getItem('intro-seen') || prefs.calm) {
        cells.forEach(paint);
        el.classList.add('reveal');
        return;
      }
      running = true;
      cells.forEach(paint);
      book.classList.add('zoom');
      const start = performance.now();
      const step = () => {
        if (!running) return;
        const e = performance.now() - start;
        // flip faster as we approach the title
        const n = e < 1200 ? 2 : e < 2200 ? 4 : 7;
        for (let i = 0; i < n; i++) paint(pick(cells));
        if (e > 2500 && !el.classList.contains('reveal')) el.classList.add('reveal');
        if (e > 3300) { running = false; return; }
        setTimeout(step, e < 1200 ? 150 : e < 2200 ? 95 : 60);
      };
      step();
    });
  }

  function finish(withSound) {
    if (!done) return;
    running = false;
    sessionStorage.setItem('intro-seen', '1');
    if (withSound) { sound.fanfare(); }
    el.classList.add('leaving');
    const r = done; done = null;
    setTimeout(() => { el.remove(); r(); }, prefs.calm ? 0 : 650);
  }

  $('#enter-btn').addEventListener('click', () => finish(true));
  $('#skip-btn').addEventListener('click', () => finish(false));
  document.addEventListener('keydown', function onKey(e) {
    if (!done) return document.removeEventListener('keydown', onKey);
    if (e.key === 'Escape') finish(false);
  });

  return { play };
})();

/* =====================================================================
   CHAT
   ===================================================================== */
marked.setOptions({ gfm: true, breaks: false });
DOMPurify.addHook('afterSanitizeAttributes', (node) => {
  if (node.tagName === 'A') { node.setAttribute('target', '_blank'); node.setAttribute('rel', 'noopener noreferrer'); }
});
const renderMarkdown = (text) => DOMPurify.sanitize(marked.parse(text || ''), { FORBID_TAGS: ['style', 'img', 'iframe', 'form', 'input'] });

const els = {
  app: $('#app'), stage: $('#stage'), welcome: $('#welcome'), thread: $('#thread'),
  form: $('#composer'), input: $('#input'), send: $('#send'), toast: $('#toast'),
  status: $('#status'), statusText: $('#status-text'),
};
const chat = {
  messages: (safeJSON(localStorage.getItem(STORE_KEY)) || []).filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string'),
  controller: null,
};
const save = () => localStorage.setItem(STORE_KEY, JSON.stringify(chat.messages.slice(-60)));

function toast(text) {
  els.toast.textContent = text; els.toast.hidden = false;
  clearTimeout(toast.t); toast.t = setTimeout(() => (els.toast.hidden = true), 3200);
}

function showThread() {
  if (!els.thread.hidden) return;
  els.welcome.hidden = true; els.thread.hidden = false;
  scene3d.setMode('chat');
}
function showWelcome() {
  els.thread.hidden = true; els.thread.innerHTML = ''; els.welcome.hidden = false;
  scene3d.setMode('welcome');
}

function atBottom() { const s = els.stage; return s.scrollHeight - s.scrollTop - s.clientHeight < 120; }
function toBottom(force) { if (force || atBottom()) els.stage.scrollTop = els.stage.scrollHeight; }

function addUser(text) {
  const d = document.createElement('div');
  d.className = 'msg-user'; d.textContent = text;
  els.thread.appendChild(d);
}
function addAI(content) {
  const wrap = document.createElement('div');
  wrap.className = 'msg-ai';
  wrap.innerHTML = '<div class="avatar" aria-hidden="true"></div><div class="msg-body"><div class="msg-name">Marvel AI</div><div class="md"></div></div>';
  els.thread.appendChild(wrap);
  const md = wrap.querySelector('.md');
  if (content != null) { md.innerHTML = renderMarkdown(content); enhanceCode(md); }
  return { wrap, md };
}
function enhanceCode(root) {
  root.querySelectorAll('pre').forEach((pre) => {
    if (pre.querySelector('.copy')) return;
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'copy'; b.textContent = 'Copy';
    b.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(pre.querySelector('code')?.innerText || pre.innerText); b.textContent = 'Copied'; }
      catch { b.textContent = 'Failed'; }
      setTimeout(() => (b.textContent = 'Copy'), 1400);
    });
    pre.appendChild(b);
  });
}

function setBusy(b) {
  els.send.classList.toggle('stop', b);
  els.send.setAttribute('aria-label', b ? 'Stop' : 'Send');
  scene3d.setBusy(b);
}

function autosize() {
  els.input.style.height = 'auto';
  els.input.style.height = Math.min(els.input.scrollHeight, 200) + 'px';
}

async function ask(text, { retry = false } = {}) {
  if (chat.controller) return;
  if (!retry) {
    chat.messages.push({ role: 'user', content: text });
    save();
    showThread();
    addUser(text);
  }
  sound.whoosh();
  const { wrap, md } = addAI();
  wrap.classList.add('streaming');
  md.innerHTML = '<span class="thinking" aria-label="Thinking"><i></i><i></i><i></i></span>';
  toBottom(true);
  setBusy(true);

  const controller = new AbortController();
  chat.controller = controller;
  let full = '', pending = false, failed = null;

  const paint = () => {
    pending = false;
    md.innerHTML = renderMarkdown(full);
    md.lastElementChild?.classList.add('caret');
    toBottom();
  };

  try {
    const res = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages: chat.messages }),
      signal: controller.signal,
    });
    if (!res.ok || !res.body) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || `Server error (${res.status})`);
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    outer: while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      const lines = buf.split('\n');
      buf = lines.pop();
      for (const line of lines) {
        if (!line.startsWith('data:')) continue;
        const payload = line.slice(5).trim();
        if (payload === '[DONE]') break outer;
        const msg = safeJSON(payload);
        if (!msg) continue;
        if (msg.error) { failed = msg.error; break outer; }
        if (msg.content) {
          full += msg.content;
          if (!pending) { pending = true; requestAnimationFrame(paint); }
        }
      }
    }
  } catch (err) {
    if (err.name !== 'AbortError') failed = err.message || 'Could not reach the server.';
  } finally {
    chat.controller = null;
    setBusy(false);
    wrap.classList.remove('streaming');
  }

  if (full) {
    md.innerHTML = renderMarkdown(full);
    enhanceCode(md);
    chat.messages.push({ role: 'assistant', content: full });
    save();
  }
  if (failed || !full) {
    if (!full) md.innerHTML = '';
    const e = document.createElement('div');
    e.className = 'msg-error';
    e.textContent = failed || 'Stopped before any answer arrived.';
    if (!full) {
      const r = document.createElement('button');
      r.type = 'button'; r.textContent = 'Try again';
      r.addEventListener('click', () => { wrap.remove(); ask(null, { retry: true }); });
      e.appendChild(r);
    }
    md.appendChild(e);
  }
  toBottom();
}

els.form.addEventListener('submit', (e) => {
  e.preventDefault();
  if (chat.controller) { chat.controller.abort(); return; }
  const text = els.input.value.trim();
  if (!text) return;
  // drop a trailing unanswered user turn so the history alternates properly
  if (chat.messages.at(-1)?.role === 'user') chat.messages.pop();
  els.input.value = ''; autosize();
  ask(text);
});
els.input.addEventListener('input', autosize);
els.input.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); els.form.requestSubmit(); }
});

document.querySelectorAll('.panel').forEach((p) =>
  p.addEventListener('click', () => { sound.tick(); ask(p.dataset.prompt); })
);
document.querySelector('.shield-spot').addEventListener('click', () => { scene3d.hit(); sound.clang(); });

function newChat() {
  if (chat.controller) chat.controller.abort();
  chat.messages = []; save(); showWelcome(); els.input.focus();
}
$('#new-chat').addEventListener('click', newChat);
$('#brand-link').addEventListener('click', (e) => { e.preventDefault(); newChat(); });

const soundBtn = $('#sound-toggle');
const motionBtn = $('#motion-toggle');
function syncPrefs() {
  soundBtn.setAttribute('aria-pressed', String(prefs.sound));
  motionBtn.setAttribute('aria-pressed', String(prefs.calm));
  document.body.classList.toggle('calm', prefs.calm);
}
soundBtn.addEventListener('click', () => { prefs.sound = !prefs.sound; savePrefs(); syncPrefs(); sound.tick(); toast(prefs.sound ? 'Sound on' : 'Sound off'); });
motionBtn.addEventListener('click', () => { prefs.calm = !prefs.calm; savePrefs(); syncPrefs(); toast(prefs.calm ? 'Motion reduced' : 'Motion on'); });
syncPrefs();

async function checkHealth() {
  try {
    const r = await fetch('/api/health', { cache: 'no-store' });
    const d = await r.json();
    els.status.classList.toggle('ok', !!d.ready);
    els.status.classList.toggle('bad', !d.ready);
    els.statusText.textContent = d.ready ? 'Online' : 'No API key';
  } catch {
    els.status.classList.add('bad'); els.statusText.textContent = 'Offline';
  }
}

/* =====================================================================
   BOOT
   ===================================================================== */
function restore() {
  if (!chat.messages.length) return;
  showThread();
  for (const m of chat.messages) m.role === 'user' ? addUser(m.content) : addAI(m.content);
  toBottom(true);
}

intro.play().then(() => {
  els.app.hidden = false;
  els.app.classList.add('entering');
  restore();
  if (els.thread.hidden) scene3d.setMode('welcome');
  scene3d.flyIn();
  checkHealth();
  els.input.focus({ preventScroll: true });
});
window.addEventListener('resize', () => scene3d.relayout());
