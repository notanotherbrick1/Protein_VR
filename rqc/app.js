import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { XRControllerModelFactory } from 'three/addons/webxr/XRControllerModelFactory.js';
import { XRHandModelFactory } from 'three/addons/webxr/XRHandModelFactory.js';
import { CHAPTERS, LABELS, ABOUT } from './story.js';

// ------------------------------------------------------------------ helpers
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const smooth = t => { t = clamp(t); return t * t * (3 - 2 * t); };
const seg = (p, a, b) => clamp((p - a) / (b - a));
const V = (a) => new THREE.Vector3(a[0], a[1], a[2]);
const lerpV = (a, b, t) => a.clone().lerp(b, t);
function mulberry32(a) { return function () { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

const params = new URLSearchParams(location.search);
const BASE_SCALE = 0.0021;           // metros por Å
const ANCHOR = new THREE.Vector3(0, 1.3, -0.85);

// ------------------------------------------------------------------ renderer / scene
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: params.has('capture') });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.xr.enabled = true;
renderer.xr.setReferenceSpaceType('local-floor');
renderer.xr.setFoveation(1);
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const BG = new THREE.Color(0x0c1222);
scene.background = BG;
const camera = new THREE.PerspectiveCamera(50, innerWidth / innerHeight, 0.01, 60);
camera.position.set(0, 1.45, 0.45);
const orbit = new OrbitControls(camera, renderer.domElement);
orbit.target.copy(ANCHOR); orbit.enableDamping = true; orbit.update();

scene.add(new THREE.HemisphereLight(0xffffff, 0x334055, 1.55));
const key = new THREE.DirectionalLight(0xffffff, 1.7); key.position.set(1.5, 3, 2); scene.add(key);
const rim = new THREE.DirectionalLight(0x9fb8ff, 0.6); rim.position.set(-2, 1, -2); scene.add(rim);

// ambient "cytoplasm" specks (VR only)
const ambient = (() => {
  const n = 900, g = new THREE.BufferGeometry(), p = new Float32Array(n * 3), r = mulberry32(7);
  for (let i = 0; i < n; i++) { p[3 * i] = (r() - .5) * 8; p[3 * i + 1] = r() * 4; p[3 * i + 2] = (r() - .5) * 8; }
  g.setAttribute('position', new THREE.BufferAttribute(p, 3));
  return new THREE.Points(g, new THREE.PointsMaterial({ color: 0x5a6f99, size: 0.012, transparent: true, opacity: 0.55 }));
})();
scene.add(ambient);

// modelRoot (grab) -> stage (anchor, yaw, scale) -> world (Å frame, focus offset)
const modelRoot = new THREE.Group(); scene.add(modelRoot);
const stage = new THREE.Group(); stage.position.copy(ANCHOR); modelRoot.add(stage);
const world = new THREE.Group(); stage.add(world);
const uiRoot = new THREE.Group(); scene.add(uiRoot);

// ------------------------------------------------------------------ state
const S = { T: 0, playing: true, speed: 1, labels: true, userZoom: 1 };
const starts = []; let TOTAL = 0;
for (const c of CHAPTERS) { starts.push(TOTAL); TOTAL += c.dur; }
const CH = Object.fromEntries(CHAPTERS.map((c, i) => [c.id, i]));
const prog = id => clamp((S.T - starts[CH[id]]) / CHAPTERS[CH[id]].dur);
const chapterAt = T => { let k = 0; for (let i = 0; i < starts.length; i++) if (T >= starts[i] - 1e-6) k = i; return k; };

let rig, comp = {};
const loadingEl = document.getElementById('loading');

// ------------------------------------------------------------------ load assets
const [gltf, rigJson] = await Promise.all([
  new GLTFLoader().loadAsync('assets/rqc_scene.glb', e => {
    if (e.total) loadingEl.querySelector('span').textContent = Math.round(100 * e.loaded / e.total) + '%';
  }),
  fetch('assets/rig.json').then(r => r.json()),
]);
rig = rigJson;
const meshes = [];
gltf.scene.traverse(o => { if (o.isMesh) meshes.push(o); });
for (const o of meshes) {
  const name = o.name || o.parent.name;
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.62, metalness: 0.0 });
  o.material = mat;
  o.geometry.computeBoundingSphere();
  const base = V(rig.pivots[name]);
  world.add(o); o.position.copy(base); o.quaternion.identity(); o.scale.setScalar(1);
  comp[name] = { obj: o, mat, base, r: o.geometry.boundingSphere.radius };
}
loadingEl.style.display = 'none';

function setAlpha(name, a) {
  const c = comp[name]; if (!c) return;
  c.obj.visible = a > 0.004;
  const tr = a < 0.995;
  if (c.mat.transparent !== tr) { c.mat.transparent = tr; c.mat.needsUpdate = true; }
  c.mat.opacity = a; c.mat.depthWrite = a > 0.6;
}
function setPose(name, off = null, q = null) {
  const c = comp[name]; if (!c) return;
  c.obj.position.copy(c.base); if (off) c.obj.position.add(off);
  if (q) c.obj.quaternion.copy(q); else c.obj.quaternion.identity();
}
function tint(name, hex) { comp[name]?.mat.color.set(hex); }

// tRNA tints (geometry is white)
tint('tRNA_E', 0x9fd18a); tint('coll_tRNA1', 0xa9c79c); tint('coll_tRNA2', 0xa9c79c);
const GREEN = new THREE.Color(0x7ed957), ORANGE = new THREE.Color(0xffa033);

// ------------------------------------------------------------------ rig-derived geometry
const UP = new THREE.Vector3(0, 1, 0);
const PTC = V(rig.ptc), EXIT = V(rig.exit), EXD = V(rig.exit_dir).normalize();
const Arot = new THREE.Matrix4().set(...rig.A_rot[0], 0, ...rig.A_rot[1], 0, ...rig.A_rot[2], 0, 0, 0, 0, 1);
const Ashift = V(rig.A_shift);
const A_CCA = PTC.clone().add(Ashift);
const RrT = Arot.clone().transpose();
const Q_AP = new THREE.Quaternion().setFromRotationMatrix(RrT);
const pivA = comp.tRNA_A.base.clone();
const POS_AP = pivA.clone().sub(PTC).sub(Ashift).applyMatrix4(RrT).add(PTC);   // tRNA_A node position when it sits in the P site
const leadCenter = new THREE.Vector3(0, 0, 0);
const collCenter = comp.coll40S.base.clone().add(comp.coll60S.base).multiplyScalar(0.5);
const EX = collCenter.clone().negate().normalize();      // collided -> lead

// tunnel and extraction path
const tunnelCurve = new THREE.CatmullRomCurve3(rig.tunnel.map(V), false, 'centripetal');
const Lt = tunnelCurve.getLength();
const vcpC = V(rig.vcp_center), vcpCis = V(rig.vcp_cis), vcpTrans = V(rig.vcp_trans);
const protEntry = V(rig.prot_entry), protC = V(rig.prot_center), protMid = V(rig.prot_mid20S), protExit = V(rig.prot_exit);
const protAxis = V(rig.prot_axis);
const outPts = [EXIT, EXIT.clone().addScaledVector(EXD, 25), vcpCis, vcpC, vcpTrans,
  vcpTrans.clone().lerp(protEntry, 0.5).addScaledVector(protAxis, 0), protEntry.clone().addScaledVector(protAxis, 25),
  protEntry, protC, protMid, protExit];
const outCurve = new THREE.CatmullRomCurve3(outPts, false, 'centripetal');
const Lm = outCurve.getLength();
function arcOf(curve, L, target) {   // arc position of the curve point closest to target
  let best = 0, bd = 1e9; for (let i = 0; i <= 400; i++) { const d = curve.getPointAt(i / 400).distanceTo(target); if (d < bd) { bd = d; best = i / 400; } }
  return best * L;
}
const sVcpCis = Lt + arcOf(outCurve, Lm, vcpCis), sVcpTrans = Lt + arcOf(outCurve, Lm, vcpTrans);
const sEntry = Lt + arcOf(outCurve, Lm, protEntry), sDeg = Lt + arcOf(outCurve, Lm, protMid);
function masterPos(s) {
  if (s <= Lt) return tunnelCurve.getPointAt(clamp(s / Lt));
  return outCurve.getPointAt(clamp((s - Lt) / Lm));
}
// N-terminal coil outside the tunnel (deterministic random walk)
const RES = 3.2;
const coil = (() => {
  const r = mulberry32(42), pts = [EXIT.clone()]; let d = EXD.clone();
  const c60 = comp.lead60S.base;
  for (let i = 0; i < 260; i++) {
    const rv = new THREE.Vector3(r() - .5, r() - .5, r() - .5).multiplyScalar(0.9);
    d.add(rv).addScaledVector(EXD, 0.35).normalize();
    const p = pts[pts.length - 1].clone().addScaledVector(d, RES);
    const away = p.clone().sub(c60); if (away.length() < 150) p.addScaledVector(away.normalize(), 1.5);
    pts.push(p);
  }
  // smooth
  const out = pts.map((p, i) => { const a = pts[Math.max(0, i - 2)], b = pts[Math.min(pts.length - 1, i + 2)]; return p.clone().multiplyScalar(0.5).add(a.clone().add(b).multiplyScalar(0.25)); });
  out[0] = EXIT.clone(); return out;
})();
function coilPos(s) { const f = s / RES, i = Math.floor(f), t = f - i; const a = coil[clamp(i, 0, coil.length - 1)], b = coil[clamp(i + 1, 0, coil.length - 1)]; return lerpV(a, b, t); }
function chainPos(arc, pull) {
  const s = arc + pull;
  if (s < 0) return lerpV(PTC, A_CCA, clamp(-s / RES));
  if (s <= Lt) return masterPos(s);
  const w = smooth(pull / 90);
  if (w <= 0) return coilPos(s - Lt);
  return lerpV(coilPos(s - Lt), masterPos(s), w);
}

// ------------------------------------------------------------------ mRNA
const mrnaPts = (() => {
  const cs = rig.mrna_coll.map(V), ls = rig.mrna_lead.map(V);
  const ex = collCenter.clone().negate().normalize();     // upstream mRNA follows the path of the approaching ribosome
  const d5 = cs[0].clone().sub(cs[cs.length - 1]).normalize().multiplyScalar(0.3).addScaledVector(ex, -0.7).normalize(), d3 = ls[ls.length - 1].clone().sub(ls[0]).normalize();
  const up5 = [], dn3 = [];
  for (let k = 9; k >= 1; k--) up5.push(cs[0].clone().addScaledVector(d5, 38 * k).addScaledVector(UP, -1.2 * k * k));
  for (let k = 1; k <= 6; k++) dn3.push(ls[ls.length - 1].clone().addScaledVector(d3, 38 * k).addScaledVector(UP, -3 * k * k));
  return [...up5, ...cs.filter((_, i) => i % 3 === 0), ...ls.filter((_, i) => i % 3 === 0), ls[ls.length - 1], ...dn3];
})();
const mrnaCurve = new THREE.CatmullRomCurve3(mrnaPts, false, 'centripetal');
const mrnaLen = mrnaCurve.getLength();
const mrnaGroup = new THREE.Group(); world.add(mrnaGroup);
const mrnaMat = new THREE.MeshStandardMaterial({ color: 0xd94a4a, roughness: 0.5, transparent: true });
mrnaGroup.add(new THREE.Mesh(new THREE.TubeGeometry(mrnaCurve, 400, 2.4, 8, false), mrnaMat));
const NB = Math.floor(mrnaLen / 9.5);
const beadGeo = new THREE.SphereGeometry(3.4, 10, 8);
const mrnaBeadMat = new THREE.MeshStandardMaterial({ roughness: 0.45, transparent: true });
const mrnaBeads = new THREE.InstancedMesh(beadGeo, mrnaBeadMat, NB);
const codonCols = [0xff6b6b, 0xffa9a9, 0xc23b3b].map(c => new THREE.Color(c));
for (let i = 0; i < NB; i++) mrnaBeads.setColorAt(i, codonCols[i % 3]);
mrnaGroup.add(mrnaBeads);
const _m = new THREE.Matrix4();
function placeMrnaBeads(shift) {
  for (let i = 0; i < NB; i++) {
    const s = ((i * 9.5 + shift) % mrnaLen + mrnaLen) % mrnaLen;
    _m.makeTranslation(mrnaCurve.getPointAt(s / mrnaLen)); mrnaBeads.setMatrixAt(i, _m);
  }
  mrnaBeads.instanceMatrix.needsUpdate = true;
}

// stall marker (lead A-site codon)
const stallPos = V(rig.mrna_lead[Math.min(9, rig.mrna_lead.length - 1)]);
const glowTex = (() => {
  const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d');
  const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64); gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.25, 'rgba(255,255,255,.7)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 128, 128); return new THREE.CanvasTexture(c);
})();
function glow(color) { const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color, blending: THREE.AdditiveBlending, depthTest: false, transparent: true })); s.renderOrder = 10; world.add(s); return s; }
const stallGlow = glow(0xff3030);
const flash = glow(0xffffff);

// ------------------------------------------------------------------ nascent chain
const N0 = 70, NCAT = 6;
const jK = Math.round((Lt + 10) / RES) - NCAT;            // Lys exposed after the CAT tail
const jK2 = jK - 8;                                        // Lys that stays buried
const chainGeo = new THREE.SphereGeometry(2.35, 12, 8);
const chainMat = new THREE.MeshStandardMaterial({ roughness: 0.4 });
const chain = new THREE.InstancedMesh(chainGeo, chainMat, N0 + NCAT);
const cGray = new THREE.Color(0xdcdcdc), cLys = new THREE.Color(0x3a86ff), cAla = new THREE.Color(0xff9f1c), cN = new THREE.Color(0xb8c4cc);
for (let j = 0; j < N0; j++) chain.setColorAt(j, j === jK || j === jK2 ? cLys : (j > N0 - 6 ? cN : cGray));
for (let m = 0; m < NCAT; m++) chain.setColorAt(N0 + m, cAla);
chain.frustumCulled = false;
world.add(chain);

// peptides leaving the proteasome
const NFRAG = 24;
const frag = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(3.4, 1), new THREE.MeshStandardMaterial({ color: 0xcfd6dd, roughness: 0.5 }), NFRAG);
frag.frustumCulled = false; world.add(frag);
const fragJit = Array.from({ length: NFRAG }, (_, k) => { const r = mulberry32(100 + k); return new THREE.Vector3(r() - .5, r() - .5, r() - .5).normalize(); });

// ------------------------------------------------------------------ ubiquitins
const ubProto = comp.Ub.obj; ubProto.visible = false;
const UBS = [];
for (let i = 0; i < 9; i++) {
  const m = new THREE.Mesh(ubProto.geometry, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.45, emissive: 0x3a2a00, transparent: true }));
  world.add(m); UBS.push(m);
}
function setUb(i, pos, s, a = 1) { const u = UBS[i]; u.visible = s > 0.02 && a > 0.02; u.position.copy(pos); u.scale.setScalar(Math.max(0.001, s)); u.material.opacity = a; u.material.depthWrite = a > 0.6; u.rotation.set(i * 1.3, i * 0.7, i * 2.1); }

const uS10 = V(rig.uS10_anchor), eS10 = V(rig.eS10_anchor);
const coll40c = V(rig.coll_40S_center);
const dES10 = eS10.clone().sub(coll40c).normalize();
// K63 chain points away from the disome axis (not up into the RQT binding site)
const dUS10 = (() => {
  const d = uS10.clone().sub(collCenter.clone().multiplyScalar(0.5)); d.y *= 0.3; d.normalize();
  const toZ = comp.ZNF598.base.clone().sub(uS10).normalize();          // grow the chain away from ZNF598
  return d.addScaledVector(toZ, -1.1).normalize();
})();
const perp63 = new THREE.Vector3().crossVectors(dUS10, UP).normalize();
const ringPos = V(rig.ltn1_ring_region);
const Q48 = new THREE.Vector3().crossVectors(EXD, new THREE.Vector3(1, 0, 0)).normalize();

// CUE–Ub tether
const tether = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]),
  new THREE.LineDashedMaterial({ color: 0xe0c3ff, dashSize: 6, gapSize: 4, transparent: true }));
world.add(tether);

// ------------------------------------------------------------------ labels
function makeLabel(text, color) {
  const c = document.createElement('canvas'); const g = c.getContext('2d');
  const f = 'bold 44px system-ui, -apple-system, Segoe UI, Roboto, sans-serif'; g.font = f;
  const w = Math.ceil(g.measureText(text).width) + 44; c.width = w; c.height = 72;
  g.font = f; g.fillStyle = 'rgba(10,14,28,0.78)'; g.beginPath(); g.roundRect(0, 0, w, 72, 18); g.fill();
  g.fillStyle = color; g.fillRect(14, 20, 8, 32);
  g.fillStyle = '#fff'; g.textBaseline = 'middle'; g.fillText(text, 32, 38);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, depthTest: false, transparent: true }));
  s.renderOrder = 20; s.userData.aspect = w / 72; world.add(s); return s;
}
const LBL = Object.fromEntries(Object.entries(LABELS).map(([k, [t, c, side]]) => { const s = makeLabel(t, c); if (side === 'r') s.center.set(-0.04, 0.5); else if (side === 'l') s.center.set(1.04, 0.5); else s.center.set(0.5, 0); return [k, s]; }));
const labelPos = {};   // filled every frame: key -> [Vector3, alpha]

// ------------------------------------------------------------------ main state function (deterministic in T)
const tmp = new THREE.Vector3();
function applyState() {
  const T = S.T;
  const p0 = prog('stall'), p1 = prog('znf598'), p2 = prog('rqt'), p3 = prog('split'), p4 = prog('nemf'), p5 = prog('ltn1');
  const p6 = prog('cat'), p7 = prog('ubiq'), p8 = prog('extract'), p9 = prog('proteasome'), p10 = prog('recycle');
  for (const k in labelPos) delete labelPos[k];
  const lp = (k, pos, a = 1) => { labelPos[k] = [pos.clone(), a]; };
  const time = performance.now() / 1000;

  // --- camera framing: focus/yaw/zoom interpolated between chapters
  const k = chapterAt(T), tl = T - starts[k];
  const cur = framing(k), prev = framing(Math.max(0, k - 1));
  const f = k === 0 ? 1 : smooth(tl / 3.0);
  world.position.copy(lerpV(prev.focus, cur.focus, f)).negate();
  stage.rotation.y = THREE.MathUtils.lerp(prev.yaw, cur.yaw, f);
  stage.scale.setScalar(BASE_SCALE * S.userZoom * THREE.MathUtils.lerp(prev.zoom, cur.zoom, f));

  // --- chapter 0: collided ribosome approaches
  const approach = smooth(seg(p0, 0.08, 0.72));
  const bump = Math.sin(clamp((p0 - 0.72) / 0.1) * Math.PI) * 6;
  const collOff = EX.clone().multiplyScalar(-(1 - approach) * 300 - bump);
  const collFade = 1 - smooth(seg(p3, 0.55, 0.95));
  for (const n of ['coll40S', 'coll60S', 'coll_tRNA1', 'coll_tRNA2']) { setPose(n, collOff); setAlpha(n, collFade); }
  const mrnaA = 1 - smooth(seg(p3, 0.6, 0.95));
  mrnaGroup.visible = mrnaA > 0.01; mrnaMat.opacity = mrnaA; mrnaBeadMat.opacity = mrnaA;
  mrnaMat.depthWrite = mrnaBeadMat.depthWrite = mrnaA > 0.6;
  const pull = 14 * smooth(seg(p3, 0.0, 0.45)) + 4 * smooth(seg(p2, 0.6, 1));
  placeMrnaBeads(pull);
  lp('mRNA', mrnaCurve.getPointAt(0.12), mrnaA);
  // stall glow
  const sa = (1 - seg(p1, 0.2, 0.6)) * (p0 > 0.02 ? 1 : 0);
  stallGlow.visible = sa > 0.01; stallGlow.position.copy(stallPos);
  stallGlow.scale.setScalar((26 + 8 * Math.sin(time * 5)) * 1); stallGlow.material.opacity = 0.75 * sa;
  lp('stall', stallPos.clone().addScaledVector(UP, -28), sa);

  // --- lead ribosome; split moves 40S + RQT + E-tRNA away
  const sp = smooth(seg(p3, 0.35, 0.85));
  const splitQ = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -0.35 * sp);
  const splitD = new THREE.Vector3(0, 140 * sp, -40 * sp);
  const splitA = 1 - smooth(seg(p3, 0.72, 1.0));
  const C40 = comp.lead40S.base;
  const moveSplit = (n) => { const off = comp[n].base.clone().sub(C40).applyQuaternion(splitQ).add(C40).add(splitD).sub(comp[n].base); setPose(n, off, splitQ); };
  moveSplit('lead40S'); setAlpha('lead40S', splitA);
  lp('lead40S', comp.lead40S.obj.position.clone().addScaledVector(UP, 70), splitA);
  const xray = Math.max(0, smooth(seg(p6, 0, 0.08)) - smooth(seg(p9, 0.7, 1.0)));
  const a60 = 1 - 0.55 * xray;
  setPose('lead60S'); setAlpha('lead60S', a60);
  lp('lead60S', comp.lead60S.base.clone().addScaledVector(UP, -95), 1);
  // E-site tRNA leaves with the 40S
  moveSplit('tRNA_E'); setAlpha('tRNA_E', splitA);

  // --- ZNF598 + K63 poly-Ub on collided uS10, mono-Ub on eS10
  const znIn = smooth(seg(p1, 0.0, 0.35));
  const znOut = smooth(seg(p3, 0.5, 0.9));
  const zdir = comp.ZNF598.base.clone().sub(V(rig.znf_site)).normalize();
  setPose('ZNF598', zdir.clone().multiplyScalar(160 * (1 - znIn)).add(collOff)); setAlpha('ZNF598', znIn * (1 - znOut));
  lp('ZNF598', comp.ZNF598.obj.position.clone().addScaledVector(UP, 45), znIn * (1 - znOut));
  lp('uS10', uS10.clone().add(collOff).addScaledVector(dUS10, -10).addScaledVector(UP, -30), (p0 > 0.75 ? 1 : 0) * collFade);
  const ub63 = [];
  for (let i = 0; i < 4; i++) {
    const g = smooth(seg(p1, 0.45 + i * 0.12, 0.53 + i * 0.12));
    const pos = uS10.clone().add(collOff).addScaledVector(dUS10, 22 + 27 * i).addScaledVector(perp63, (i % 2 ? 9 : -9));
    ub63.push(pos); setUb(i, pos, g, collFade);
  }
  setUb(4, eS10.clone().add(collOff).addScaledVector(dES10, 22), smooth(seg(p1, 0.38, 0.46)), collFade);
  lp('ubK63', ub63[3].clone().addScaledVector(UP, 26), (p1 > 0.9 ? 1 : 0) * collFade);

  // --- hRQT
  const rIn = smooth(seg(p2, 0.0, 0.5));
  for (const n of ['RQT_ASCC3', 'RQT_ASCC2', 'RQT_TRIP4']) {
    const dir = comp[n].base.clone().sub(C40).normalize().add(new THREE.Vector3(0, 0.6, 0)).normalize();
    if (p3 > 0) moveSplit(n); else setPose(n, dir.multiplyScalar(180 * (1 - rIn)));
    setAlpha(n, rIn * splitA);
  }
  const pulse = 1 + 0.03 * Math.sin(time * 14) * seg(p3, 0, 0.05) * (1 - seg(p3, 0.4, 0.45));
  comp.RQT_ASCC3.obj.scale.setScalar(pulse);
  lp('ASCC3', comp.RQT_ASCC3.obj.position.clone().add(new THREE.Vector3(-20, 30, 0)), rIn * splitA);
  lp('ASCC2', comp.RQT_ASCC2.obj.position.clone().add(new THREE.Vector3(20, 10, 0)), rIn * splitA);
  lp('TRIP4', comp.RQT_TRIP4.obj.position.clone().add(new THREE.Vector3(0, -10, -40)), rIn * splitA);
  const ta = smooth(seg(p2, 0.55, 0.75)) * (1 - smooth(seg(p3, 0.3, 0.5)));
  tether.visible = ta > 0.02; tether.material.opacity = ta;
  tether.geometry.setFromPoints([comp.RQT_ASCC2.obj.position, ub63[3]]); tether.computeLineDistances();

  // --- peptidyl-tRNA / A-site tRNA (CAT cycles)
  const cyc = p6 * NCAT; const ci = Math.min(NCAT - 1, Math.floor(cyc)); const ph = p6 >= 1 ? 1 : cyc - Math.floor(cyc);
  let cat = 0, newRes = -1, newScale = 0;
  let pOff = null, pA = 1, pCol = GREEN, aA = 0, aPos = null, aQ = null;
  const released = smooth(seg(p8, 0.45, 0.62));
  if (p6 <= 0) {
    pCol = GREEN;
  } else if (p6 >= 1) {
    cat = NCAT; pCol = ORANGE;
  } else {
    cat = ci + smooth(seg(ph, 0.5, 0.85));
    newRes = ci; newScale = smooth(seg(ph, 0.3, 0.45));
    pCol = ci === 0 ? GREEN : ORANGE;
    // A-site tRNA
    const arrive = smooth(seg(ph, 0.0, 0.3)), move = smooth(seg(ph, 0.5, 0.85));
    aA = ph < 0.85 ? arrive : 0;
    aPos = lerpV(pivA.clone().addScaledVector(UP, 150 * (1 - arrive)), POS_AP, move);
    aQ = new THREE.Quaternion().slerp(Q_AP, move);
    // old P-site tRNA leaves through the E site
    const leave = smooth(seg(ph, 0.5, 0.85));
    if (ph >= 0.85) { pOff = null; pA = 1; pCol = ORANGE; }
    else { pOff = comp.tRNA_E.base.clone().sub(comp.tRNA_P.base).multiplyScalar(leave).addScaledVector(UP, 90 * leave * leave); pA = 1 - smooth(seg(ph, 0.62, 0.85)); }
  }
  if (released > 0) { pOff = new THREE.Vector3(0, 120 * released, -30 * released); pA = 1 - released; }
  const recA = 1 - smooth(seg(p10, 0, 0.5));
  setPose('tRNA_P', pOff); setAlpha('tRNA_P', pA * (p8 >= 1 ? 0 : 1)); comp.tRNA_P.mat.color.copy(pCol);
  lp('tRNA_P', comp.tRNA_P.obj.position.clone().add(new THREE.Vector3(-30, 40, -20)), p3 > 0.3 && p6 <= 0 ? 1 : pA * (p6 > 0 && p6 < 1 ? 1 : 0) * (p8 > 0 ? 0 : 1));
  comp.tRNA_A.mat.color.copy(ORANGE);
  if (aPos) { comp.tRNA_A.obj.position.copy(aPos); comp.tRNA_A.obj.quaternion.copy(aQ); }
  setAlpha('tRNA_A', aA);
  lp('tRNA_A', comp.tRNA_A.obj.position.clone().add(new THREE.Vector3(25, 45, 0)), aA);

  // --- NEMF / LTN1
  const nIn = smooth(seg(p4, 0.1, 0.6)), nOut = smooth(seg(p10, 0.05, 0.6));
  setPose('NEMF', new THREE.Vector3(0, 170 * (1 - nIn) + 160 * nOut, -40 * nOut)); setAlpha('NEMF', nIn * (1 - nOut));
  lp('NEMF', comp.NEMF.obj.position.clone().add(new THREE.Vector3(0, 55, 0)), nIn * (1 - nOut));
  const lIn = smooth(seg(p5, 0.1, 0.6)), lOut = smooth(seg(p10, 0.1, 0.65));
  const ldir = comp.LTN1.base.clone().sub(comp.lead60S.base).normalize();
  setPose('LTN1', ldir.multiplyScalar(180 * (1 - lIn) + 180 * lOut)); setAlpha('LTN1', lIn * (1 - lOut));
  lp('LTN1', comp.LTN1.obj.position.clone().add(new THREE.Vector3(30, 55, 20)), lIn * (1 - lOut));

  // --- extraction / degradation pull
  const p1pull = Lt + 30, p2pull = sDeg + 8;
  const pullAmt = p9 > 0 ? p1pull + (p2pull - p1pull) * smooth(seg(p9, 0.05, 0.92)) : p1pull * smooth(seg(p8, 0.5, 1.0));
  // chain beads
  const chainVis = p3 > 0.3 || true;
  let nDeg = 0;
  const lysArc = RES * (jK + cat);
  for (let j = 0; j < N0 + NCAT; j++) {
    let arc, sc = 1;
    if (j < N0) arc = RES * (j + cat);
    else { const m = j - N0; if (m > Math.floor(cat - 1e-6) && !(m === newRes && newScale > 0)) { sc = 0; arc = 0; } else { arc = RES * (cat - (m + 1)); if (m === newRes && cat < m + 1) sc = Math.max(newScale, 0.001); } }
    const s = arc + pullAmt;
    if (s > sDeg) { sc = 0; nDeg++; }
    if (!chainVis) sc = 0;
    const pos = sc > 0 ? chainPos(arc, pullAmt) : tmp.set(0, 0, 0);
    _m.compose(pos, new THREE.Quaternion(), new THREE.Vector3(sc, sc, sc)); chain.setMatrixAt(j, _m);
  }
  chain.instanceMatrix.needsUpdate = true;
  const lysPos = chainPos(lysArc, pullAmt);
  lp('chain', chainPos(Lt + 40, 0), p4 > 0.3 && p8 <= 0 ? 1 : (p8 > 0.5 && p9 <= 0 ? 1 : 0));
  lp('exit', EXIT.clone().addScaledVector(EXD, -5).add(new THREE.Vector3(-45, 0, 0)), 1);
  lp('catTail', chainPos(-RES * 0.5 + RES * Math.max(0, cat - 1) * 0.5, pullAmt).add(new THREE.Vector3(0, 35, 30)), cat >= 1 && p8 < 0.5 ? 1 : 0);
  lp('lys', lysPos.clone().add(new THREE.Vector3(18, -14, 14)), p6 > 0.2 && p8 < 0.4 ? 1 : 0);

  // K48 poly-Ub on the exposed Lys (built by the Listerin RING)
  const swing = smooth(pullAmt / 90);
  const inVcp = Math.max(0, 1 - Math.abs((lysArc + pullAmt) - (sVcpCis + sVcpTrans) / 2) / 110);
  const relUb = clamp(((lysArc + pullAmt) - (sEntry - 15)) / 70);
  const lysAtEntry = relUb > 0 ? chainPos(lysArc, sEntry - 15 - lysArc) : null;
  const ub48 = [];
  for (let i = 0; i < 4; i++) {
    const t0 = 0.08 + 0.21 * i;
    const appear = smooth(seg(p7, t0, t0 + 0.05)), go = smooth(seg(p7, t0 + 0.06, t0 + 0.16));
    const attachOff = (base) => EXD.clone().multiplyScalar((16 + 27 * i) * (1 - swing)).addScaledVector(Q48, (20 + 27 * i) * swing + 70 * inVcp).addScaledVector(Q48.clone().cross(EXD), i % 2 ? 9 : -9).add(base);
    let pos = lerpV(ringPos.clone().addScaledVector(EXD, 12), attachOff(lysPos), go);
    let alpha = 1;
    if (relUb > 0) { pos = attachOff(lysAtEntry).addScaledVector(Q48, 90 * relUb).addScaledVector(UP, 30 * relUb); alpha = 1 - relUb; }
    ub48.push(pos); setUb(5 + i, pos, appear, alpha);
  }
  lp('ubK48', ub48[3].clone().addScaledVector(UP, 28), p7 > 0.9 && relUb < 0.3 ? 1 : 0);

  // peptidyl transfer / cleavage flash
  let fl = 0;
  if (p6 > 0 && p6 < 1) fl = Math.max(0, 1 - Math.abs(ph - 0.4) / 0.08);
  const cut = Math.max(0, 1 - Math.abs(p8 - 0.43) / 0.03);
  fl = Math.max(fl, cut);
  flash.visible = fl > 0.01; flash.position.copy(PTC); flash.scale.setScalar(30 + 40 * cut); flash.material.opacity = fl;
  flash.material.color.set(cut > 0 ? 0xfff3a0 : 0xffb347);

  // ANKZF1
  const kIn = smooth(seg(p8, 0.18, 0.4)), kOut = smooth(seg(p8, 0.62, 0.85));
  setPose('ANKZF1', new THREE.Vector3(0, 160 * (1 - kIn) + 160 * kOut, 0)); setAlpha('ANKZF1', kIn * (1 - kOut));
  lp('ANKZF1', comp.ANKZF1.obj.position.clone().add(new THREE.Vector3(0, 40, 0)), kIn * (1 - kOut));

  // VCP + NPL4
  const vIn = smooth(seg(p8, 0.0, 0.25)), vOut = smooth(seg(p9, 0.72, 0.95));
  for (const n of ['VCP', 'NPL4']) { setPose(n, EXD.clone().multiplyScalar(260 * (1 - vIn))); setAlpha(n, vIn * (1 - vOut)); }
  lp('VCP', comp.VCP.obj.position.clone().add(new THREE.Vector3(55, 0, 0)), vIn * (1 - vOut));
  lp('NPL4', comp.NPL4.obj.position.clone().add(new THREE.Vector3(-55, 20, 0)), vIn * (1 - vOut));

  // proteasome
  const prA = smooth(seg(p8, 0.7, 1.0)) * (1 - smooth(seg(p10, 0.0, 0.5)));
  const prX = smooth(seg(p9, 0.0, 0.12)) * (1 - smooth(seg(p9, 0.92, 1.0)));
  for (const n of ['P19S', 'P20S']) { setPose(n); setAlpha(n, prA * (1 - 0.55 * prX)); }
  lp('P19S', comp.P19S.obj.position.clone().add(new THREE.Vector3(0, 80, 0)), prA);
  lp('P20S', comp.P20S.obj.position.clone().add(new THREE.Vector3(0, -70, 0)), prA);
  const axOut = protAxis.clone().negate();
  for (let k2 = 0; k2 < NFRAG; k2++) {
    const age = nDeg - 3 * (k2 + 1);
    const sc = age >= 0 ? Math.max(0, 1 - age / 40) : 0;
    const pos = protExit.clone().addScaledVector(axOut, 6 + age * 2.2).addScaledVector(fragJit[k2], 4 + age * 1.6);
    _m.compose(pos, new THREE.Quaternion(), new THREE.Vector3(sc, sc, sc).multiplyScalar(p10 > 0.5 ? 0 : 1)); frag.setMatrixAt(k2, _m);
  }
  frag.instanceMatrix.needsUpdate = true;
  lp('peptides', protExit.clone().addScaledVector(axOut, 45), nDeg > 6 && p10 <= 0 ? 1 : 0);

  // chain visibility when everything is degraded
  chain.visible = true;

  // labels
  const L = CHAPTERS[k].labels;
  for (const [key, spr] of Object.entries(LBL)) {
    const lpv = labelPos[key] || (comp[key] ? [comp[key].obj.position.clone().addScaledVector(UP, comp[key].r * 0.8), 1] : null);
    const show = S.labels && L.includes(key) && lpv && lpv[1] > 0.25;
    spr.visible = !!show;
    if (show) {
      spr.position.copy(lpv[0]);
      const h = 14 / (cur.zoom * S.userZoom);
      spr.scale.set(h * spr.userData.aspect, h, 1);
      spr.material.opacity = clamp(lpv[1] * 1.2);
    }
  }
}

// ------------------------------------------------------------------ framing per chapter
const FOCUS = {
  disome: collCenter.clone().multiplyScalar(0.5).add(new THREE.Vector3(0, 10, 0)),
  interface: V(rig.uS10_anchor).add(V(rig.lead_RACK1)).multiplyScalar(0.5).lerp(collCenter.clone().multiplyScalar(0.5), 0.5),
  lead40S: comp.lead40S.base.clone().lerp(comp.RQT_ASCC3.base, 0.4),
  lead80S: new THREE.Vector3(0, 25, -10),
  lead60S: comp.lead60S.base.clone().add(new THREE.Vector3(0, 20, 0)),
  tunnel: PTC.clone().lerp(EXIT, 0.5).add(new THREE.Vector3(0, 20, 0)),
  exit: EXIT.clone().addScaledVector(EXD, 20),
  vcp: EXIT.clone().lerp(vcpC, 0.55),
  proteasome: vcpC.clone().lerp(protC, 0.55),
};
function framing(k) { const c = CHAPTERS[k]; return { focus: FOCUS[c.focus] || new THREE.Vector3(), yaw: c.yaw, zoom: c.zoom }; }

// ------------------------------------------------------------------ VR panel + buttons
const panelCanvas = document.createElement('canvas'); panelCanvas.width = 1024; panelCanvas.height = 720;
const panelTex = new THREE.CanvasTexture(panelCanvas); panelTex.colorSpace = THREE.SRGBColorSpace;
const panel = new THREE.Mesh(new THREE.PlaneGeometry(0.64, 0.45), new THREE.MeshBasicMaterial({ map: panelTex, transparent: true }));
panel.position.set(-0.78, 1.42, -0.62); panel.rotation.y = 0.62; uiRoot.add(panel);
function wrap(g, text, x, y, maxW, lh) {
  const words = text.split(' '); let line = '';
  for (const w of words) { const t = line ? line + ' ' + w : w; if (g.measureText(t).width > maxW && line) { g.fillText(line, x, y); y += lh; line = w; } else line = t; }
  if (line) g.fillText(line, x, y); return y + lh;
}
let lastPanelKey = '';
function drawPanel() {
  const k = chapterAt(S.T), c = CHAPTERS[k];
  const key = k + '|' + Math.floor(S.T * 2) + S.playing + S.speed;
  if (key === lastPanelKey) return; lastPanelKey = key;
  const g = panelCanvas.getContext('2d'), W = 1024, H = 720;
  g.clearRect(0, 0, W, H);
  g.fillStyle = 'rgba(12,18,34,0.92)'; g.beginPath(); g.roundRect(0, 0, W, H, 34); g.fill();
  g.strokeStyle = 'rgba(140,170,255,0.35)'; g.lineWidth = 3; g.stroke();
  g.fillStyle = '#8fb0ff'; g.font = '600 28px system-ui, sans-serif'; g.fillText('Via RQC · controle de qualidade associado ao ribossomo', 44, 62);
  g.fillStyle = '#fff'; g.font = 'bold 44px system-ui, sans-serif'; g.fillText(c.title, 44, 124);
  g.font = '30px system-ui, sans-serif'; g.fillStyle = '#e8ecf6';
  let y = wrap(g, c.text, 44, 182, W - 88, 40);
  g.font = 'italic 22px system-ui, sans-serif'; g.fillStyle = '#9aa6c0';
  wrap(g, 'Estruturas: ' + c.src, 44, Math.max(y + 10, 520), W - 88, 29);
  // timeline
  const x0 = 44, x1 = W - 44, yb = H - 50;
  g.fillStyle = 'rgba(255,255,255,0.15)'; g.fillRect(x0, yb, x1 - x0, 10);
  g.fillStyle = '#6f9bff'; g.fillRect(x0, yb, (x1 - x0) * S.T / TOTAL, 10);
  for (let i = 0; i < starts.length; i++) { const xx = x0 + (x1 - x0) * starts[i] / TOTAL; g.fillStyle = i === k ? '#fff' : 'rgba(255,255,255,.5)'; g.fillRect(xx - 2, yb - 8, 4, 26); }
  g.font = '22px system-ui, sans-serif'; g.fillStyle = '#c9d2e6';
  g.fillText(`${k + 1}/${CHAPTERS.length}   ${fmt(S.T)} / ${fmt(TOTAL)}   ${S.playing ? '▶' : '❚❚'}  ${S.speed}×`, x0, yb - 18);
  panelTex.needsUpdate = true;
}
const fmt = t => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;

const BTN = [
  ['◀◀', 'Anterior', () => gotoChapter(chapterAt(S.T) - (S.T - starts[chapterAt(S.T)] < 1.5 ? 1 : 0))],
  ['▶ ❚❚', 'Play/Pausa', () => { if (S.T >= TOTAL - 0.01) S.T = 0; S.playing = !S.playing; }],
  ['▶▶', 'Próximo', () => gotoChapter(chapterAt(S.T) + 1)],
  ['½ 1 2', 'Velocidade', () => { S.speed = S.speed === 1 ? 2 : S.speed === 2 ? 0.5 : 1; }],
  ['Aa', 'Rótulos', () => { S.labels = !S.labels; }],
  ['◎', 'Recentrar', () => recenter()],
];
const buttons = [];
BTN.forEach(([icon, label, fn], i) => {
  const c = document.createElement('canvas'); c.width = 256; c.height = 150; const g = c.getContext('2d');
  g.fillStyle = 'rgba(30,42,72,0.95)'; g.beginPath(); g.roundRect(4, 4, 248, 142, 28); g.fill();
  g.strokeStyle = 'rgba(150,180,255,.5)'; g.lineWidth = 4; g.stroke();
  g.fillStyle = '#fff'; g.textAlign = 'center'; g.font = 'bold 50px system-ui, sans-serif'; g.fillText(icon, 128, 74);
  g.font = '26px system-ui, sans-serif'; g.fillText(label, 128, 126);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  const m = new THREE.Mesh(new THREE.PlaneGeometry(0.095, 0.056), new THREE.MeshBasicMaterial({ map: t, transparent: true }));
  const col = i % 6;
  m.position.set(-0.265 + col * 0.106, -0.268, 0.002); m.userData.fn = fn; panel.add(m); buttons.push(m);
});
function gotoChapter(k) { k = clamp(k, 0, CHAPTERS.length - 1); S.T = starts[k] + 0.001; }

// ------------------------------------------------------------------ XR controllers, hands, grab
const raycaster = new THREE.Raycaster();
const ctrlFactory = new XRControllerModelFactory(), handFactory = new XRHandModelFactory();
const controllers = [];
for (let i = 0; i < 2; i++) {
  const c = renderer.xr.getController(i);
  const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, 0, -1)]), new THREE.LineBasicMaterial({ color: 0x9fc0ff, transparent: true, opacity: 0.8 }));
  line.scale.z = 1.5; c.add(line); c.userData.line = line;
  c.addEventListener('selectstart', () => onSelect(c));
  c.addEventListener('squeezestart', () => onSqueeze(c, true));
  c.addEventListener('squeezeend', () => onSqueeze(c, false));
  c.addEventListener('connected', e => { c.userData.handedness = e.data.handedness; c.userData.hand = !!e.data.hand; line.visible = !e.data.hand; });
  scene.add(c); controllers.push(c);
  const grip = renderer.xr.getControllerGrip(i); grip.add(ctrlFactory.createControllerModel(grip)); scene.add(grip);
  const hand = renderer.xr.getHand(i); hand.add(handFactory.createHandModel(hand, 'spheres')); scene.add(hand);
}
const _rm = new THREE.Matrix4();
function rayFrom(c) { _rm.identity().extractRotation(c.matrixWorld); raycaster.ray.origin.setFromMatrixPosition(c.matrixWorld); raycaster.ray.direction.set(0, 0, -1).applyMatrix4(_rm); }
function onSelect(c) {
  rayFrom(c);
  const hit = raycaster.intersectObjects(buttons, false)[0];
  if (hit) { hit.object.userData.fn(); hit.object.scale.setScalar(0.9); setTimeout(() => hit.object.scale.setScalar(1), 120); lastPanelKey = ''; }
}
const grab = { a: null, b: null, d0: 0, s0: 1 };
function onSqueeze(c, down) {
  if (down) {
    if (!grab.a) { grab.a = c; c.attach(modelRoot); }
    else if (!grab.b) { grab.b = c; grab.d0 = grab.a.position.distanceTo(c.position); grab.s0 = modelRoot.scale.x; }
  } else {
    if (c === grab.b) grab.b = null;
    else if (c === grab.a) { scene.attach(modelRoot); grab.a = null; if (grab.b) { const b = grab.b; grab.b = null; grab.a = b; b.attach(modelRoot); } }
  }
}
const prevBtn = {};
function pollGamepads(dt) {
  const ses = renderer.xr.getSession(); if (!ses) return;
  for (const src of ses.inputSources) {
    const gp = src.gamepad; if (!gp) continue;
    const id = src.handedness;
    const ax = gp.axes.length >= 4 ? gp.axes[2] : gp.axes[0] || 0, ay = gp.axes.length >= 4 ? gp.axes[3] : gp.axes[1] || 0;
    if (Math.abs(ax) > 0.25) { S.T = clamp(S.T + ax * dt * 12, 0, TOTAL - 0.001); }
    if (Math.abs(ay) > 0.25) { S.userZoom = clamp(S.userZoom * (1 - ay * dt * 0.9), 0.3, 4); }
    const a = gp.buttons[4]?.pressed, b = gp.buttons[5]?.pressed;
    const pa = prevBtn[id + 'a'], pb = prevBtn[id + 'b'];
    if (a && !pa) gotoChapter(chapterAt(S.T) + 1);
    if (b && !pb) gotoChapter(chapterAt(S.T) - (S.T - starts[chapterAt(S.T)] < 1.5 ? 1 : 0));
    prevBtn[id + 'a'] = a; prevBtn[id + 'b'] = b;
  }
}
function recenter() {
  const xrCam = renderer.xr.isPresenting ? renderer.xr.getCamera() : camera;
  const p = new THREE.Vector3().setFromMatrixPosition(xrCam.matrixWorld);
  const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(new THREE.Quaternion().setFromRotationMatrix(xrCam.matrixWorld)); dir.y = 0; dir.normalize();
  const yaw = Math.atan2(-dir.x, -dir.z);
  modelRoot.position.set(p.x, p.y - 1.55 + 0.0, p.z).add(new THREE.Vector3(0, 0, 0)); modelRoot.rotation.set(0, yaw, 0); modelRoot.scale.setScalar(1);
  uiRoot.position.copy(modelRoot.position); uiRoot.rotation.copy(modelRoot.rotation);
  S.userZoom = 1;
}

// ------------------------------------------------------------------ desktop HUD + session buttons
const hud = document.getElementById('hud');
const elTitle = document.getElementById('ttl'), elText = document.getElementById('txt'), elSrc = document.getElementById('src');
const slider = document.getElementById('slider'); slider.max = TOTAL; slider.step = 0.05;
slider.addEventListener('input', () => { S.T = +slider.value; });
document.getElementById('bPrev').onclick = BTN[0][2]; document.getElementById('bPlay').onclick = BTN[1][2];
document.getElementById('bNext').onclick = BTN[2][2]; document.getElementById('bSpeed').onclick = BTN[3][2];
document.getElementById('bLbl').onclick = BTN[4][2];
document.getElementById('about').textContent = ABOUT;
const chList = document.getElementById('chlist');
CHAPTERS.forEach((c, i) => { const b = document.createElement('button'); b.textContent = c.title; b.onclick = () => gotoChapter(i); chList.appendChild(b); });
let lastHud = -1;
function updateHud() {
  const k = chapterAt(S.T);
  if (k !== lastHud) {
    lastHud = k; const c = CHAPTERS[k]; elTitle.textContent = c.title; elText.textContent = c.text; elSrc.textContent = 'Estruturas: ' + c.src;
    [...chList.children].forEach((b, i) => b.classList.toggle('on', i === k));
  }
  slider.value = S.T;
  document.getElementById('bPlay').textContent = S.playing ? '❚❚' : '▶';
  document.getElementById('bSpeed').textContent = S.speed + '×';
  document.getElementById('time').textContent = `${fmt(S.T)} / ${fmt(TOTAL)}`;
}

async function startSession(mode) {
  const opts = { optionalFeatures: ['local-floor', 'bounded-floor', 'hand-tracking'] };
  try {
    const session = await navigator.xr.requestSession(mode, opts);
    await renderer.xr.setSession(session);
    const ar = mode === 'immersive-ar';
    scene.background = ar ? null : BG; ambient.visible = !ar;
    hud.style.display = 'none'; needRecenter = 3;
    session.addEventListener('end', () => { scene.background = BG; ambient.visible = true; hud.style.display = ''; modelRoot.position.set(0, 0, 0); modelRoot.rotation.set(0, 0, 0); modelRoot.scale.setScalar(1); uiRoot.position.set(0, 0, 0); uiRoot.rotation.set(0, 0, 0); });
  } catch (e) { const m = document.getElementById('xrmsg'); m.textContent = 'Não foi possível iniciar a sessão XR (' + e.message + '). Abra esta página diretamente no navegador do Quest, via HTTPS.'; m.style.display = 'block'; }
}
let needRecenter = 0;
if (navigator.xr) {
  for (const [id, mode] of [['bVR', 'immersive-vr'], ['bAR', 'immersive-ar']]) {
    const b = document.getElementById(id);
    navigator.xr.isSessionSupported(mode).then(ok => { b.disabled = !ok; if (!ok) b.title = 'Não suportado neste navegador'; });
    b.onclick = () => startSession(mode);
  }
} else { document.getElementById('bVR').disabled = true; document.getElementById('bAR').disabled = true; }

// ------------------------------------------------------------------ loop
addEventListener('resize', () => { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight); });
if (params.has('t')) { S.T = +params.get('t'); S.playing = false; }
if (params.has('paused')) S.playing = false;
if (params.has('cam')) { const c = params.get('cam').split(',').map(Number); camera.position.set(c[0], c[1], c[2]); orbit.update(); }
if (params.has('target')) { const c = params.get('target').split(',').map(Number); orbit.target.set(c[0], c[1], c[2]); orbit.update(); }
const clock = new THREE.Clock();
window.__rqc = { S, gotoChapter, applyState, starts, TOTAL, render: () => { uiRoot.visible = params.has("panel"); applyState(); drawPanel(); renderer.render(scene, camera); } };
renderer.setAnimationLoop(() => {
  const dt = Math.min(0.05, clock.getDelta());
  if (S.playing) { S.T += dt * S.speed; if (S.T >= TOTAL) { S.T = TOTAL - 0.001; S.playing = false; } }
  if (renderer.xr.isPresenting) { pollGamepads(dt); if (needRecenter > 0 && --needRecenter === 0) recenter(); }
  else orbit.update();
  if (grab.a && grab.b) { const d = grab.a.position.distanceTo(grab.b.position); modelRoot.scale.setScalar(clamp(grab.s0 * d / Math.max(0.01, grab.d0), 0.2, 6)); }
  uiRoot.visible = renderer.xr.isPresenting || params.has("panel");
  applyState(); drawPanel(); updateHud();
  ambient.rotation.y += dt * 0.004;
  renderer.render(scene, camera);
});
