// ───────── 場景：把內嵌的模型資料變成 three.js 的東西 ─────────
// 座標：x 向東、y 向上、z 向南（Blender 的 x, z, −y），單位公尺。
let THREE;
try { THREE = await import('./three.module.min.js'); }
catch (e) { THREE = await import('https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.min.js'); }

const $ = id => document.getElementById(id);
const canvas = $('c');
const TOUCH = matchMedia('(pointer:coarse)').matches;
if (TOUCH) document.body.classList.add('touch');

const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.NoToneMapping;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.shadowMap.autoUpdate = false;

const scene = new THREE.Scene();
const HAZE = 0xc6d5e8;
scene.fog = new THREE.Fog(HAZE, 300, 1500);
const camera = new THREE.PerspectiveCamera(45, 1, 1, 6000);

// 天空：上藍下白的漸層球，跟著鏡頭走
const sky = new THREE.Mesh(new THREE.SphereGeometry(3000, 32, 16), new THREE.ShaderMaterial({
  side: THREE.BackSide, depthWrite: false, fog: false,
  uniforms: { top: { value: new THREE.Color(0x4a84d8) }, hor: { value: new THREE.Color(HAZE) } },
  vertexShader: 'varying float h;\nvoid main(){ h = normalize(position).y; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: 'uniform vec3 top; uniform vec3 hor; varying float h;\nvoid main(){ float t = pow(clamp(h, 0.0, 1.0), 0.5);\n gl_FragColor = vec4(mix(hor, top, t), 1.0);\n #include <colorspace_fragment>\n}',
}));
sky.frustumCulled = false; sky.renderOrder = -10;
scene.add(sky);

// 燈：太陽方向和 Blender 檔一樣（東南方、仰角約 50°）；平面上太陽＋天空的量加起來約等於 π，顏色就接近 Blender 的樣子
const SUN = new THREE.Vector3(0.42, 0.76, 0.50).normalize();
const sun = new THREE.DirectionalLight(0xfff5e6, 2.55);
const CENTER = new THREE.Vector3(5, 0, 6);
sun.position.copy(SUN).multiplyScalar(330).add(CENTER);
sun.target.position.copy(CENTER);
sun.castShadow = true;
const SM = Math.min(TOUCH ? 2048 : 4096, renderer.capabilities.maxTextureSize);
sun.shadow.mapSize.set(SM, SM);
Object.assign(sun.shadow.camera, { left: -135, right: 135, top: 112, bottom: -112, near: 80, far: 620 });
sun.shadow.bias = -0.0007; sun.shadow.normalBias = 0.07;
scene.add(sun, sun.target);
scene.add(new THREE.HemisphereLight(0xd4e3ff, 0x8f8c82, 1.2));

const b64 = s => { const t = atob(s), n = t.length, u = new Uint8Array(n); for (let i = 0; i < n; i++) u[i] = t.charCodeAt(i); return u; };
function unpack(p) {                                    // 量化的位置 → 公尺
  const q = new Uint16Array(b64(p.pos).buffer), pos = new Float32Array(p.n * 3), ib = b64(p.idx).buffer;
  for (let i = 0; i < p.n * 3; i++) pos[i] = p.o[i % 3] + q[i] * D.q;
  return { pos, idx: p.i32 ? new Uint32Array(ib) : new Uint16Array(ib) };
}
function toGeom(pos, idx) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setIndex(new THREE.BufferAttribute(idx, 1));
  g.computeVertexNormals(); g.computeBoundingSphere(); g.computeBoundingBox();
  return g;
}

// 材質：顏色照模型的值（線性）；除了樹葉都用平面著色
const MATS = {};
for (const [name, m] of Object.entries(D.mats)) {
  const leaf = name.startsWith('樹葉');
  const mat = new THREE.MeshStandardMaterial({ roughness: m.r, metalness: Math.min(m.m, 0.25), flatShading: !leaf, side: THREE.DoubleSide });
  mat.color.setRGB(m.c[0], m.c[1], m.c[2]);
  if (m.m > 0.5) mat.color.multiplyScalar(0.92);
  if (m.a !== undefined) { mat.transparent = true; mat.opacity = m.a; mat.depthWrite = false; }
  if (m.es) { mat.emissive.setRGB(m.c[0], m.c[1], m.c[2]); mat.emissiveIntensity = m.es; }
  mat.name = name; MATS[name] = mat;
}

// 地面：空照底圖＋遠處一大片淺灰藍（底圖外圈已經淡入這個顏色）
const aimg = new Image(); aimg.src = AERIAL.url; await aimg.decode();
const atex = new THREE.Texture(aimg); atex.colorSpace = THREE.SRGBColorSpace; atex.anisotropy = renderer.capabilities.getMaxAnisotropy(); atex.needsUpdate = true;
const aerial = new THREE.Mesh(new THREE.PlaneGeometry(AERIAL.xe - AERIAL.xw, AERIAL.yn - AERIAL.ys).rotateX(-Math.PI / 2), new THREE.MeshLambertMaterial({ map: atex }));
aerial.position.set((AERIAL.xw + AERIAL.xe) / 2, 0, -(AERIAL.ys + AERIAL.yn) / 2); aerial.receiveShadow = true; aerial.name = '周邊空照';
const farMat = new THREE.MeshLambertMaterial(); farMat.color.setRGB(AERIAL.far[0], AERIAL.far[1], AERIAL.far[2], THREE.SRGBColorSpace);
const far = new THREE.Mesh(new THREE.PlaneGeometry(9000, 9000).rotateX(-Math.PI / 2), farMat); far.position.y = -0.3;
scene.add(aerial, far);

// 校舍和景觀：整塊的（parts）和重複零件（pmesh＋inst：窗、柱、欄杆、圍牆…）全部依材質合併，一種材質只畫一次。
// 材質「碰撞」的面只給 做走路格.py 用，不畫。inst 每個 7 個 uint16：x、上、z、方向、沿牆／深度／高的縮放（見 匯出_遊戲版.py）。
const pickables = [aerial];
{
  const by = {}, add = (m, g, M) => { if (!MATS[m]) throw new Error('模型少了材質：' + m); (by[m] = by[m] || []).push([g, M]); };
  for (const p of D.parts) add(p.m, unpack(p), null);
  const pos = new THREE.Vector3(), rot = new THREE.Quaternion(), scl = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0);
  for (const I of D.inst) {
    const t = new Uint16Array(b64(I.t).buffer), Ms = [];
    for (let k = 0; k < t.length; k += 7) {
      pos.set(I.o[0] + t[k] * D.q, I.o[1] + t[k + 1] * D.q, I.o[2] + t[k + 2] * D.q); rot.setFromAxisAngle(UP, t[k + 3] / 65536 * 2 * Math.PI); scl.set(t[k + 4] / 8192, t[k + 6] / 8192, t[k + 5] / 8192);
      Ms.push(new THREE.Matrix4().compose(pos, rot, scl));
    }
    for (const p of D.pmesh[I.p].parts) if (p.m !== '碰撞') { const g = unpack(p); for (const M of Ms) add(p.m, g, M); }
  }
  for (const [name, list] of Object.entries(by)) {
    let nv = 0, ni = 0; for (const [g] of list) { nv += g.pos.length; ni += g.idx.length; }
    const P = new Float32Array(nv), X = new Uint32Array(ni); let v = 0, x = 0;
    for (const [g, M] of list) {
      const s = g.pos, e = M && M.elements, base = v / 3;
      if (!e) P.set(s, v);
      else for (let i = 0; i < s.length; i += 3) for (let c = 0; c < 3; c++) P[v + i + c] = e[c] * s[i] + e[4 + c] * s[i + 1] + e[8 + c] * s[i + 2] + e[12 + c];
      for (let i = 0; i < g.idx.length; i++) X[x + i] = g.idx[i] + base;
      v += s.length; x += g.idx.length;
    }
    const mat = MATS[name], mesh = new THREE.Mesh(toGeom(P, X), mat);
    mesh.name = name; mesh.castShadow = !mat.transparent; mesh.receiveShadow = true;
    if (mat.transparent) mesh.renderOrder = 2;
    scene.add(mesh); pickables.push(mesh);
  }
}

// 樹：同一種樹只存一份，用實例畫
{
  const by = {}; for (const t of D.trees) (by[t[0]] = by[t[0]] || []).push(t);
  const o = new THREE.Object3D();
  for (const [name, plist] of Object.entries(D.tmesh)) {
    const list = by[name]; if (!list) continue;
    for (const p of plist) {
      const g = unpack(p);
      const im = new THREE.InstancedMesh(toGeom(g.pos, g.idx), MATS[p.m], list.length);
      list.forEach((t, i) => { o.position.set(t[1], 0, -t[2]); o.rotation.set(0, t[5], 0); o.scale.set(t[3], t[4], t[3]); o.updateMatrix(); im.setMatrixAt(i, o.matrix); });
      im.instanceMatrix.needsUpdate = true; im.computeBoundingSphere();
      im.castShadow = true; im.receiveShadow = true; im.name = name; scene.add(im);
    }
  }
}

// 字（校名、樓名）：用畫布寫字貼在平面上，不用字的網格
const FONT = '"PingFang TC","Noto Sans TC","Microsoft JhengHei","Heiti TC",sans-serif';
for (const s of D.signs) {
  const rows = s.t.split('\n'), vert = rows.length > 1;
  const cv = document.createElement('canvas'), g = cv.getContext('2d');
  const col = new THREE.Color().setRGB(s.c[0], s.c[1], s.c[2]).getStyle();
  if (vert) {
    const ch = 160; cv.width = ch; cv.height = Math.round(ch * s.h / s.w);
    g.font = '700 ' + Math.round(ch * 0.94) + 'px ' + FONT; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = col;
    rows.forEach((r, i) => g.fillText(r, ch / 2, cv.height * (i + 0.5) / rows.length + ch * 0.03));
  } else {
    cv.height = 96; cv.width = Math.round(96 * s.w / s.h);
    g.font = '700 ' + 86 + 'px ' + FONT; g.textBaseline = 'middle'; g.fillStyle = col;
    const w = g.measureText(s.t).width, n = s.t.length, gap = (cv.width - w) / Math.max(1, n - 1);
    let x = 0; for (const c of s.t) { g.fillText(c, x, 52); x += g.measureText(c).width + gap; }
  }
  const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
  const m = new THREE.Mesh(new THREE.PlaneGeometry(s.w, s.h), new THREE.MeshBasicMaterial({ map: tex, transparent: true, alphaTest: 0.35, side: THREE.DoubleSide }));
  const a = s.deg * Math.PI / 180;
  m.position.set(s.p[0] + Math.cos(a) * 0.03, s.p[1], s.p[2] - Math.sin(a) * 0.03);
  m.rotation.y = a + Math.PI / 2; m.renderOrder = 3; m.name = '字｜' + rows.join('');
  scene.add(m);
}

// 走路格：1＝走得到
const G = D.grid, WALK = new Uint8Array(G.nx * G.ny);
{ let k = 0, v = 0; for (const n of G.runs) { if (v) WALK.fill(1, k, k + n); k += n; v ^= 1; } }
// 參數是 Blender 的平面座標（x 東、y 北）
const canWalk = (x, y) => { const i = Math.floor((x - G.x0) / G.cell), j = Math.floor((y - G.y0) / G.cell); return i >= 0 && j >= 0 && i < G.nx && j < G.ny && WALK[j * G.nx + i] === 1; };
function nearestWalk(x, y, maxR) {
  if (canWalk(x, y)) return [x, y];
  const n = Math.ceil(maxR / G.cell); let best = null, bd = 1e9;
  for (let dj = -n; dj <= n; dj++) for (let di = -n; di <= n; di++) {
    const d = Math.hypot(di, dj); if (d >= bd || d > n) continue;
    const px = x + di * G.cell, py = y + dj * G.cell; if (canWalk(px, py)) { bd = d; best = [px, py]; }
  }
  return best;
}
