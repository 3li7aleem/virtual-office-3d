import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { STATUSES, AVAIL } from './store.js';

const FONT = '"Noto Sans Arabic","Segoe UI",Tahoma,Arial,sans-serif';
const SKIN = ['#f0c9a4', '#d9a577', '#b57d54', '#8d5a3b', '#e6b88f'];
const AV_COLOR = { available: '#3ecf6e', busy: '#f5a524', away: '#9aa3ad' };
const KIND_TAG = { real: 'حقيقي', virtual: 'عرض', ai: 'AI' };

function textSprite(lines, { scale = 1, bg = 'rgba(20,28,40,.78)', fg = '#fff', sub = '#b9c4d2' } = {}) {
  const c = document.createElement('canvas');
  const ctx = c.getContext('2d');
  const sizes = lines.map((l, i) => (i === 0 ? 44 : 30));
  ctx.font = `700 ${sizes[0]}px ${FONT}`;
  let w = 0; lines.forEach((l, i) => { ctx.font = `${i ? 500 : 700} ${sizes[i]}px ${FONT}`; w = Math.max(w, ctx.measureText(l).width); });
  c.width = Math.ceil(w + 48); c.height = sizes.reduce((a, b) => a + b + 12, 20);
  const x = c.getContext('2d');
  x.fillStyle = bg; x.beginPath(); x.roundRect(0, 0, c.width, c.height, 26); x.fill();
  x.textAlign = 'center'; x.textBaseline = 'top'; x.direction = 'rtl';
  let y = 14;
  lines.forEach((l, i) => { x.font = `${i ? 500 : 700} ${sizes[i]}px ${FONT}`; x.fillStyle = i ? sub : fg; x.fillText(l, c.width / 2, y); y += sizes[i] + 12; });
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false }));
  const k = 0.0075 * scale; sp.scale.set(c.width * k, c.height * k, 1); sp.renderOrder = 10;
  return sp;
}

function boardTexture(state) {
  const c = document.createElement('canvas'); c.width = 1400; c.height = 560;
  const x = c.getContext('2d');
  x.fillStyle = '#f7f4ee'; x.fillRect(0, 0, c.width, c.height);
  x.fillStyle = '#16202e'; x.fillRect(0, 0, c.width, 90);
  x.fillStyle = '#fff'; x.font = `700 48px ${FONT}`; x.textAlign = 'center'; x.textBaseline = 'middle'; x.direction = 'rtl';
  x.fillText('لوحة المهام', c.width / 2, 46);
  const colW = c.width / 4;
  // RTL: first status on the right
  STATUSES.forEach((s, i) => {
    const cx = c.width - colW * (i + 0.5);
    const list = state.tasks.filter((t) => t.status === s.id);
    x.fillStyle = '#16202e'; x.font = `700 40px ${FONT}`; x.fillText(`${s.label} (${list.length})`, cx, 135);
    x.strokeStyle = '#d6d0c4'; x.lineWidth = 3; x.beginPath(); x.moveTo(c.width - colW * i - 20, 170); x.lineTo(c.width - colW * (i + 1) + 20, 170); x.stroke();
    list.slice(0, 4).forEach((t, j) => {
      x.fillStyle = '#fff'; x.beginPath(); x.roundRect(cx - colW / 2 + 22, 190 + j * 88, colW - 44, 74, 14); x.fill();
      x.strokeStyle = '#e1dccf'; x.stroke();
      x.fillStyle = '#26323f'; x.font = `500 28px ${FONT}`;
      let tt = t.title; while (x.measureText(tt).width > colW - 80 && tt.length > 4) tt = tt.slice(0, -2);
      if (tt !== t.title) tt += '…';
      x.fillText(tt, cx, 228 + j * 88);
    });
    if (list.length > 4) { x.fillStyle = '#6b7685'; x.font = `500 26px ${FONT}`; x.fillText(`+${list.length - 4} أخرى`, cx, 190 + 4 * 88 + 14); }
  });
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8; return tex;
}

const M = (color, o = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.75, metalness: 0.05, ...o });

export function createOffice(container, { onPick }) {
  let renderer;
  try { renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'default' }); }
  catch (e) { return null; }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap;
  container.appendChild(renderer.domElement);
  renderer.domElement.className = 'vo-canvas';

  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#dfe6ee');
  const camera = new THREE.PerspectiveCamera(48, 1, 0.1, 300);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true; controls.dampingFactor = 0.08;
  controls.maxPolarAngle = Math.PI * 0.47; controls.minDistance = 3; controls.maxDistance = 55;
  controls.screenSpacePanning = false;

  scene.add(new THREE.HemisphereLight('#ffffff', '#9fb0c2', 1.05));
  const sun = new THREE.DirectionalLight('#fff4e0', 1.5);
  sun.position.set(14, 26, 16); sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  Object.assign(sun.shadow.camera, { left: -26, right: 26, top: 26, bottom: -26, near: 1, far: 80 });
  scene.add(sun);

  let world = new THREE.Group(); scene.add(world);
  let geo = { W: 24, D: 24, cells: {}, people: {}, meeting: null, board: null, reception: null };
  const clickables = [];
  const walkers = [];

  const view = { goalPos: null, goalTarget: null };
  function flyTo(pos, target) { view.goalPos = pos; view.goalTarget = target; }

  function build(state) {
    scene.remove(world);
    world.traverse((o) => { if (o.geometry) o.geometry.dispose(); if (o.material) { (o.material.map) && o.material.map.dispose(); o.material.dispose(); } });
    world = new THREE.Group(); scene.add(world);
    clickables.length = 0; walkers.length = 0;
    const depts = state.depts;
    const cols = Math.min(Math.max(depts.length, 1), 3), rows = Math.max(1, Math.ceil(depts.length / cols));
    const cellW = 8, cellD = 7.5;
    const W = Math.max(cols * cellW + 2, 24), D = rows * cellD + 9;
    geo = { W, D, cells: {}, people: {}, meeting: null, board: null, reception: null };

    const floor = new THREE.Mesh(new THREE.BoxGeometry(W, 0.3, D), M('#cfc6b6'));
    floor.position.y = -0.15; floor.receiveShadow = true; world.add(floor);
    const wallM = M('#f1ede4');
    const back = new THREE.Mesh(new THREE.BoxGeometry(W, 5, 0.3), wallM); back.position.set(0, 2.5, -D / 2); back.receiveShadow = true; world.add(back);
    const side = new THREE.Mesh(new THREE.BoxGeometry(0.3, 5, D), wallM); side.position.set(-W / 2, 2.5, 0); world.add(side);
    const side2 = side.clone(); side2.position.x = W / 2; world.add(side2);
    const base = new THREE.Mesh(new THREE.BoxGeometry(W, 0.5, 0.35), M('#7b8896')); base.position.set(0, 0.25, -D / 2 + 0.02); world.add(base);

    // task board
    const board = new THREE.Mesh(new THREE.PlaneGeometry(14, 5.6), new THREE.MeshBasicMaterial({ map: boardTexture(state) }));
    board.position.set(0, 2.9, -D / 2 + 0.2); board.userData = { type: 'board' }; world.add(board); clickables.push(board);
    const frame = new THREE.Mesh(new THREE.BoxGeometry(14.3, 5.9, 0.1), M('#3c4756')); frame.position.set(0, 2.9, -D / 2 + 0.14); world.add(frame);
    geo.board = new THREE.Vector3(0, 2.9, -D / 2 + 0.2);

    // department zones
    depts.forEach((d, i) => {
      const cx = ((i % cols) - (cols - 1) / 2) * cellW;
      const cz = -D / 2 + 6.2 + Math.floor(i / cols) * cellD;
      const pad = new THREE.Mesh(new THREE.BoxGeometry(cellW - 0.8, 0.06, cellD - 0.8), M(d.color, { roughness: 0.9 }));
      pad.material.color.lerp(new THREE.Color('#ffffff'), 0.55);
      pad.position.set(cx, 0.03, cz); pad.receiveShadow = true; pad.userData = { type: 'dept', id: d.id };
      world.add(pad); clickables.push(pad);
      const edge = new THREE.Mesh(new THREE.BoxGeometry(cellW - 0.8, 0.08, 0.12), M(d.color)); edge.position.set(cx, 0.05, cz + (cellD - 0.8) / 2); world.add(edge);
      const lab = textSprite([d.name], { scale: 1.1, bg: d.color }); lab.position.set(cx, 2.9, cz - 2.6); lab.userData = { type: 'dept', id: d.id }; world.add(lab); clickables.push(lab);
      geo.cells[d.id] = new THREE.Vector3(cx, 0, cz);
      const members = state.people.filter((p) => p.deptId === d.id);
      members.forEach((p, k) => {
        const col = k % 2, row = Math.floor(k / 2);
        const px = cx + (col ? 1.9 : -1.9), pz = cz - 1.5 + row * 2.5;
        const desk = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.12, 1.1), M('#9a7b57')); desk.position.set(px, 0.85, pz + 0.55); desk.castShadow = true; world.add(desk);
        [[-1, -0.45], [1, -0.45], [-1, 0.45], [1, 0.45]].forEach(([a, b]) => { const l = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.8, 0.1), M('#5b4a37')); l.position.set(px + a * 0.95, 0.4, pz + 0.55 + b); world.add(l); });
        const mon = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.5, 0.06), M('#1b2430')); mon.position.set(px, 1.2, pz + 0.7); world.add(mon);
        const scr = new THREE.Mesh(new THREE.PlaneGeometry(0.7, 0.4), new THREE.MeshBasicMaterial({ color: p.avail === 'away' ? '#2a3340' : '#7fb8ff' })); scr.position.set(px, 1.2, pz + 0.74); scr.rotation.y = 0; world.add(scr);
        const chair = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.12, 0.6), M('#394350')); chair.position.set(px, 0.5, pz - 0.35); world.add(chair);
        const ch = character(p, d.color, (k + p.name.length) % SKIN.length);
        ch.position.set(px, 0, pz - 0.35); ch.userData.phase = Math.random() * 6; world.add(ch); walkers.push(ch);
        ch.traverse((o) => { o.userData.type = 'person'; o.userData.id = p.id; if (o.isMesh || o.isSprite) clickables.push(o); });
        geo.people[p.id] = new THREE.Vector3(px, 0, pz - 0.35);
      });
    });

    // reception (front-left)
    const rx = -W / 2 + 5.5, rz = D / 2 - 3.2;
    const desk = new THREE.Mesh(new THREE.BoxGeometry(4.2, 1.1, 1.3), M('#586a80')); desk.position.set(rx, 0.55, rz); desk.castShadow = true; desk.userData = { type: 'reception' };
    world.add(desk); clickables.push(desk);
    const rl = textSprite([state.settings.company || 'الاستقبال', 'الاستقبال'], { scale: 1, bg: 'rgba(22,32,46,.85)' }); rl.position.set(rx, 2.5, rz); rl.userData = { type: 'reception' }; world.add(rl); clickables.push(rl);
    [-1.2, 1.2].forEach((dx) => { const sofa = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.6, 0.8), M('#7c8a9c')); sofa.position.set(rx + dx * 1.5, 0.3, rz + 2.2); world.add(sofa); });
    geo.reception = new THREE.Vector3(rx, 0, rz);

    // meeting room (front-right), glass
    const mx = W / 2 - 6, mz = D / 2 - 3.6;
    const mt = new THREE.Mesh(new THREE.CylinderGeometry(1.7, 1.7, 0.12, 24), M('#8c6f4d')); mt.position.set(mx, 0.85, mz); mt.castShadow = true; mt.userData = { type: 'meeting' }; world.add(mt); clickables.push(mt);
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.3, 0.8, 12), M('#4a3b2b')); leg.position.set(mx, 0.4, mz); world.add(leg);
    for (let a = 0; a < 6; a++) { const ch = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 0.5), M('#394350')); ch.position.set(mx + Math.cos(a * 1.047) * 2.3, 0.25, mz + Math.sin(a * 1.047) * 2.3); world.add(ch); }
    const glass = new THREE.Mesh(new THREE.BoxGeometry(7, 2.6, 6), new THREE.MeshPhysicalMaterial({ color: '#9fd0ff', transparent: true, opacity: 0.16, roughness: 0.1, side: THREE.DoubleSide, depthWrite: false }));
    glass.position.set(mx, 1.3, mz); glass.userData = { type: 'meeting' }; world.add(glass);
    const ml = textSprite(['غرفة الاجتماعات'], { scale: 1, bg: 'rgba(22,32,46,.85)' }); ml.position.set(mx, 3.1, mz); ml.userData = { type: 'meeting' }; world.add(ml); clickables.push(ml);
    geo.meeting = new THREE.Vector3(mx, 0, mz);
  }

  function character(p, color, skinIdx) {
    const g = new THREE.Group();
    const bodyMat = M(color, p.kind === 'ai' ? { metalness: 0.5, roughness: 0.35 } : {});
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.27, 0.55, 6, 12), bodyMat); body.position.y = 1.05; body.castShadow = true; g.add(body);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.22, 20, 16), M(p.kind === 'ai' ? '#cfd8e3' : SKIN[skinIdx], p.kind === 'ai' ? { metalness: 0.6, roughness: 0.3 } : {})); head.position.y = 1.62; head.castShadow = true; g.add(head);
    if (p.kind === 'ai') { const an = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.25), M('#cfd8e3')); an.position.y = 1.95; g.add(an); const tip = new THREE.Mesh(new THREE.SphereGeometry(0.06), new THREE.MeshBasicMaterial({ color: '#ff8a3d' })); tip.position.y = 2.1; g.add(tip); }
    else { const hair = new THREE.Mesh(new THREE.SphereGeometry(0.225, 20, 10, 0, Math.PI * 2, 0, Math.PI * 0.45), M(skinIdx % 2 ? '#2b2118' : '#4a3426')); hair.position.y = 1.64; g.add(hair); }
    [-0.09, 0.09].forEach((x) => { const e = new THREE.Mesh(new THREE.SphereGeometry(0.025), new THREE.MeshBasicMaterial({ color: '#1b1b1b' })); e.position.set(x, 1.64, 0.2); g.add(e); });
    const ring = new THREE.Mesh(new THREE.SphereGeometry(0.1, 12, 10), new THREE.MeshBasicMaterial({ color: AV_COLOR[p.avail] || '#9aa3ad' })); ring.position.set(0.42, 1.9, 0); g.add(ring);
    const lab = textSprite([p.name, `${p.title || ''} · ${KIND_TAG[p.kind] || ''} · ${AVAIL[p.avail] || ''}`], { scale: 0.95 }); lab.position.y = 2.6; g.add(lab);
    return g;
  }

  // ---- interaction
  const ray = new THREE.Raycaster(); const ptr = new THREE.Vector2();
  let down = null;
  const el = renderer.domElement;
  const pick = (e) => {
    const r = el.getBoundingClientRect();
    ptr.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ptr, camera);
    const hit = ray.intersectObjects(clickables, false)[0];
    return hit ? hit.object.userData : null;
  };
  el.addEventListener('pointerdown', (e) => { down = { x: e.clientX, y: e.clientY }; });
  el.addEventListener('pointerup', (e) => {
    if (!down) return; const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y); down = null;
    if (moved > 6) return; const h = pick(e); if (h) onPick(h);
  });
  el.addEventListener('pointermove', (e) => { if (e.buttons) return; el.style.cursor = pick(e) ? 'pointer' : 'grab'; });

  function overview() {
    const k = Math.max(geo.W, geo.D);
    return [new THREE.Vector3(0, k * 0.5, geo.D / 2 + k * 0.36), new THREE.Vector3(0, 0.3, -geo.D * 0.02)];
  }
  function focus(kind, id) {
    let t;
    if (kind === 'person' && geo.people[id]) { t = geo.people[id].clone(); flyTo(t.clone().add(new THREE.Vector3(0, 3.0, 5.2)), t.clone().add(new THREE.Vector3(0, 1.2, 0))); return; }
    if (kind === 'dept' && geo.cells[id]) { t = geo.cells[id].clone(); flyTo(t.clone().add(new THREE.Vector3(0, 8.5, 9)), t); return; }
    if (kind === 'meeting' && geo.meeting) { t = geo.meeting.clone(); flyTo(t.clone().add(new THREE.Vector3(-1, 6, 7)), t); return; }
    if (kind === 'reception' && geo.reception) { t = geo.reception.clone(); flyTo(t.clone().add(new THREE.Vector3(2, 5, 7)), t); return; }
    if (kind === 'board' && geo.board) { t = geo.board.clone(); flyTo(new THREE.Vector3(0, 4.2, geo.board.z + 13), t); return; }
    const [p, tg] = overview(); flyTo(p, tg);
  }

  function resize() {
    const w = container.clientWidth, h = container.clientHeight; if (!w || !h) return;
    renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix();
    if (w / h < 0.9) camera.fov = 62; else camera.fov = 48; camera.updateProjectionMatrix();
  }
  const ro = new ResizeObserver(resize); ro.observe(container);

  let raf, tt = 0, frames = 0;
  function loop(t) {
    raf = requestAnimationFrame(loop); tt = t / 1000;
    if (!container.clientWidth) return;
    if (view.goalPos) {
      camera.position.lerp(view.goalPos, 0.07); controls.target.lerp(view.goalTarget, 0.09);
      if (camera.position.distanceTo(view.goalPos) < 0.05) view.goalPos = null;
    }
    walkers.forEach((w) => { w.position.y = Math.abs(Math.sin(tt * 1.6 + w.userData.phase)) * 0.018; w.rotation.y = Math.sin(tt * 0.5 + w.userData.phase) * 0.12; });
    controls.update(); renderer.render(scene, camera); frames++;
  }
  raf = requestAnimationFrame(loop);

  let first = true;
  return {
    update(state) {
      build(state);
      if (first) { first = false; const [p, tg] = overview(); camera.position.copy(p).multiplyScalar(1.7); controls.target.copy(tg); resize(); flyTo(p, tg); }
    },
    focus, resize,
    get frames() { return frames; },
    dispose() { cancelAnimationFrame(raf); ro.disconnect(); renderer.dispose(); el.remove(); },
  };
}
