// ───────── 鏡頭和操作：空中繞著看、下到地面用走的 ─────────
const rad = d => d * Math.PI / 180, clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const EYE = 1.6, N = STOPS.length, HOLD = 8;
const S = {
  mode: 'air', cur: 0, auto: null, tween: null, dirty: true,
  air: { t: new THREE.Vector3(2, 0, 6), yaw: 0.6, pitch: 0.6, dist: 260 },   // 繞著 t 轉；yaw=0 時鏡頭在南邊往北看
  walk: { x: 0, y: 0, h: 90, p: 0 },                                         // Blender 平面座標；h 是面朝的方向（東 0°、北 90°）
};
const mark = () => { S.dirty = true; };

function poseOf(st) {
  const C = new THREE.Vector3(st.cam[0], st.cam[2], -st.cam[1]), T = new THREE.Vector3(st.tgt[0], st.tgt[2], -st.tgt[1]);
  const d = C.sub(T), dist = d.length();
  return { t: T, yaw: Math.atan2(d.x, d.z), pitch: Math.asin(d.y / dist), dist };
}
function limitAir() {
  const a = S.air; a.pitch = clamp(a.pitch, 0.1, 1.5); a.dist = clamp(a.dist, 16, 600);
  a.t.x = clamp(a.t.x, -175, 168); a.t.z = clamp(a.t.z, -190, 180); a.t.y = clamp(a.t.y, 0, 25);
}
function flyTo(pose, dur = 1.4) {
  const a = S.air; let dy = (pose.yaw - a.yaw) % (2 * Math.PI);
  if (dy > Math.PI) dy -= 2 * Math.PI; if (dy < -Math.PI) dy += 2 * Math.PI;
  S.tween = { t0: performance.now(), dur: dur * 1000, lift: Math.min(90, a.t.distanceTo(pose.t) * 0.45),
    from: { t: a.t.clone(), yaw: a.yaw, pitch: a.pitch, dist: a.dist }, to: { t: pose.t.clone(), yaw: a.yaw + dy, pitch: pose.pitch, dist: pose.dist } };
  mark();
}
// 窄畫面：把畫面中心挪到「來源標示下緣」和「介紹卡上緣」的中間
const cardShift = () => (S.mode === 'air' && window.innerWidth < 620) ? Math.max(0, Math.round(window.innerHeight / 2 - ($('credit').getBoundingClientRect().bottom + $('card').getBoundingClientRect().top) / 2)) : 0;

function applyCamera() {
  const w = canvas.clientWidth, h = canvas.clientHeight, asp = w / h;
  if (S.mode === 'air') {
    const a = S.air, cp = Math.cos(a.pitch);
    camera.position.set(a.t.x + a.dist * cp * Math.sin(a.yaw), a.t.y + a.dist * Math.sin(a.pitch), a.t.z + a.dist * cp * Math.cos(a.yaw));
    camera.fov = clamp(2 * Math.atan(Math.tan(rad(27)) / asp) * 180 / Math.PI, 45, 68);   // 直式畫面自動看寬一點
    camera.near = Math.max(1, a.dist * 0.02);
    camera.lookAt(a.t);
  } else {
    const k = S.walk, hr = rad(k.h), cp = Math.cos(k.p);
    camera.position.set(k.x, EYE, -k.y);
    camera.fov = asp < 1 ? 80 : 66; camera.near = 0.15;
    camera.lookAt(k.x + Math.cos(hr) * cp, EYE + Math.sin(k.p), -k.y - Math.sin(hr) * cp);
  }
  const off = cardShift();
  if (off) camera.setViewOffset(w, h, 0, off, w, h); else if (camera.view) camera.clearViewOffset();
  camera.updateProjectionMatrix();
  sky.position.copy(camera.position);
}

// 建物外框算哪一站的：模型的每個外框都寫了棟名（zone），和站名對起來就是（打包.py 會檢查每個都對得到）
const inPoly = (x, y, p) => { let r = false; for (let i = 0, j = p.length - 1; i < p.length; j = i++) { const a = p[i], b = p[j]; if ((a[1] > y) !== (b[1] > y) && x < a[0] + (y - a[1]) * (b[0] - a[0]) / (b[1] - a[1])) r = !r; } return r; };
const segDist = (x, y, a, b) => { const dx = b[0] - a[0], dy = b[1] - a[1], t = clamp(((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1), 0, 1); return Math.hypot(x - a[0] - t * dx, y - a[1] - t * dy); };
const polyDist = (x, y, p) => { if (inPoly(x, y, p)) return 0; let d = 1e9; for (let i = 0, j = p.length - 1; i < p.length; j = i++) d = Math.min(d, segDist(x, y, p[i], p[j])); return d; };
const FOOT_STOP = D.zone.map(z => STOPS.findIndex(s => s.name === z));
// 這個位置算哪個導覽點（Blender 平面座標）：先看是不是在某一站的建物上（外框往外 1.5 m 以內），不是再找最近的；沒有就回傳 −1
function stopNear(x, y) {
  let best = -1, bd = 1.5;
  D.foot.forEach((f, k) => { if (FOOT_STOP[k] < 0) return; const d = polyDist(x, y, f); if (d < bd) { bd = d; best = FOOT_STOP[k]; } });
  if (best >= 0) return best;
  bd = 1.25;
  STOPS.forEach((s, i) => { if (!(s.r > 0)) return; const d = Math.hypot(x - s.at[0], y - s.at[1]) / s.r; if (d < bd) { bd = d; best = i; } });
  return best;
}

// ── 滑鼠、觸控 ──
const ptr = new Map(); let moved = 0, downAt = 0, pinch = null;
const pinchState = () => { const [a, b] = [...ptr.values()]; return { d: Math.hypot(a.x - b.x, a.y - b.y), cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2 }; };
function userMoved() { if (S.auto) stopAuto(); S.tween = null; }
function pan(dx, dy) {
  const a = S.air, s = 2 * a.dist * Math.tan(rad(camera.fov / 2)) / canvas.clientHeight, f = s / Math.max(0.35, Math.sin(a.pitch));
  a.t.x += -Math.cos(a.yaw) * dx * s - Math.sin(a.yaw) * dy * f;
  a.t.z += Math.sin(a.yaw) * dx * s - Math.cos(a.yaw) * dy * f;
}
canvas.addEventListener('pointerdown', e => {
  try { canvas.setPointerCapture(e.pointerId); } catch (err) {}
  ptr.set(e.pointerId, { x: e.clientX, y: e.clientY, b: e.button, sh: e.shiftKey || e.ctrlKey || e.metaKey });
  if (ptr.size === 1) { moved = 0; downAt = performance.now(); }
  if (ptr.size === 2) { pinch = pinchState(); moved = 99; }
  canvas.classList.add('drag');
});
canvas.addEventListener('pointermove', e => {
  const p = ptr.get(e.pointerId); if (!p) return;
  const dx = e.clientX - p.x, dy = e.clientY - p.y; p.x = e.clientX; p.y = e.clientY;
  if (ptr.size === 1) {
    moved += Math.abs(dx) + Math.abs(dy); if (moved < 5) return;
    if (S.mode === 'air') {
      userMoved(); const a = S.air;
      if (p.b === 2 || p.b === 1 || p.sh) pan(dx, dy); else { a.yaw -= dx * 0.0055; a.pitch += dy * 0.0045; }
      limitAir();
    } else { const k = S.walk; k.h += dx * (TOUCH ? 0.3 : 0.22); k.p = clamp(k.p + dy * 0.004, -1.0, 1.0); }
    mark();
  } else if (ptr.size === 2 && S.mode === 'air' && pinch) {
    userMoved(); const n = pinchState();
    S.air.dist *= pinch.d / Math.max(20, n.d); pan(n.cx - pinch.cx, n.cy - pinch.cy); pinch = n; limitAir(); mark();
  }
});
const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
function hitAt(cx, cy) {
  const r = canvas.getBoundingClientRect(); ndc.set((cx - r.left) / r.width * 2 - 1, -((cy - r.top) / r.height) * 2 + 1);
  ray.setFromCamera(ndc, camera); const h = ray.intersectObjects(pickables, false)[0]; return h ? h.point : null;
}
function pointerEnd(e) {
  if (!ptr.has(e.pointerId)) return; ptr.delete(e.pointerId);
  if (ptr.size < 2) pinch = null; if (!ptr.size) canvas.classList.remove('drag');
  if (!ptr.size && e.type === 'pointerup' && moved < 6 && performance.now() - downAt < 450 && S.mode === 'air') {   // 點一下建築：跳到那個導覽點
    const p = hitAt(e.clientX, e.clientY), i = p ? stopNear(p.x, -p.z) : -1;
    if (i > 0 && i !== S.cur) { stopAuto(); goStop(i); }
  }
}
canvas.addEventListener('pointerup', pointerEnd); canvas.addEventListener('pointercancel', pointerEnd);
canvas.addEventListener('contextmenu', e => e.preventDefault());
canvas.addEventListener('wheel', e => {
  e.preventDefault(); if (S.mode !== 'air') return;
  userMoved(); S.air.dist *= Math.exp(clamp(e.deltaY, -150, 150) * (e.ctrlKey ? 0.01 : 0.0016)); limitAir(); mark();
}, { passive: false });

// ── 鍵盤 ──
const keys = new Set(), keyOf = e => e.key.length === 1 ? e.key.toLowerCase() : e.key;
window.addEventListener('keydown', e => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const k = keyOf(e); keys.add(k);
  if (S.mode === 'air' && !e.repeat) {
    if (k === 'ArrowRight') { stopAuto(); goStop(S.cur + 1); } else if (k === 'ArrowLeft') { stopAuto(); goStop(S.cur - 1); }
    else if (k === ' ') toggleAuto(); else if (k === 'Enter') enterWalk();
  } else if (S.mode === 'walk' && k === 'Escape') leaveWalk();
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', ' '].includes(k)) e.preventDefault();
  mark();
});
window.addEventListener('keyup', e => { keys.delete(keyOf(e)); });
window.addEventListener('blur', () => keys.clear());

// ── 觸控搖桿（走路用）──
const stick = $('stick'), knob = stick.firstElementChild, joy = { x: 0, y: 0, id: null };
function joyMove(e) {
  const r = stick.getBoundingClientRect(), R = r.width / 2, m = R * 0.62;
  let x = (e.clientX - r.left - R) / m, y = (e.clientY - r.top - R) / m; const l = Math.hypot(x, y); if (l > 1) { x /= l; y /= l; }
  joy.x = x; joy.y = y; knob.style.transform = 'translate(' + (x * m).toFixed(1) + 'px,' + (y * m).toFixed(1) + 'px)'; mark();
}
const joyEnd = e => { if (e.pointerId !== joy.id) return; joy.id = null; joy.x = joy.y = 0; knob.style.transform = ''; };
stick.addEventListener('pointerdown', e => { joy.id = e.pointerId; try { stick.setPointerCapture(e.pointerId); } catch (err) {} joyMove(e); e.preventDefault(); });
stick.addEventListener('pointermove', e => { if (e.pointerId === joy.id) joyMove(e); });
stick.addEventListener('pointerup', joyEnd); stick.addEventListener('pointercancel', joyEnd);

// ── 每一格的更新 ──
let nearT = 0;
function walkStep(dt) {
  const k = S.walk; let f = -joy.y, s = joy.x, turn = 0;
  if (keys.has('w') || keys.has('ArrowUp')) f += 1; if (keys.has('s') || keys.has('ArrowDown')) f -= 1;
  if (keys.has('d')) s += 1; if (keys.has('a')) s -= 1;
  if (keys.has('ArrowLeft') || keys.has('q')) turn += 1; if (keys.has('ArrowRight') || keys.has('e')) turn -= 1;
  if (!f && !s && !turn) return;
  k.h += turn * 95 * dt;
  const l = Math.hypot(f, s); if (l > 1) { f /= l; s /= l; }
  const sp = (keys.has('Shift') ? 9 : 4.5) * dt, hr = rad(k.h);
  const dx = (Math.cos(hr) * f + Math.sin(hr) * s) * sp, dy = (Math.sin(hr) * f - Math.cos(hr) * s) * sp;   // 前＝(cos h, sin h)，右＝(sin h, −cos h)
  if (canWalk(k.x + dx, k.y + dy)) { k.x += dx; k.y += dy; } else if (canWalk(k.x + dx, k.y)) k.x += dx; else if (canWalk(k.x, k.y + dy)) k.y += dy;   // 撞牆就沿著牆滑
  nearT += dt;
  if (nearT > 0.4) { nearT = 0; const i = stopNear(k.x, k.y); if (i > 0 && i !== S.cur) { S.cur = i; syncUI(); } }
  mark();
}
function step(dt) {
  if (S.tween) {
    const w = S.tween, u = clamp((performance.now() - w.t0) / w.dur, 0, 1), e = u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2, a = S.air;
    a.t.lerpVectors(w.from.t, w.to.t, e); a.yaw = w.from.yaw + (w.to.yaw - w.from.yaw) * e; a.pitch = w.from.pitch + (w.to.pitch - w.from.pitch) * e;
    a.dist = w.from.dist + (w.to.dist - w.from.dist) * e + Math.sin(Math.PI * e) * w.lift;
    if (u >= 1) S.tween = null; mark();
  }
  if (S.mode === 'air' && S.auto && !S.tween) {          // 自動導覽：到站後慢慢繞，停 HOLD 秒再去下一站
    S.auto.hold += dt; S.air.yaw += 0.085 * dt; barFill.style.width = Math.min(100, S.auto.hold / HOLD * 100).toFixed(1) + '%';
    if (S.auto.hold >= HOLD) { if (S.cur === N - 1) { stopAuto(); goStop(0); } else { S.auto.hold = 0; goStop(S.cur + 1); } }
    mark();
  }
  if (S.mode === 'walk') walkStep(dt);
}

// ── 換模式 ──
function fade(fn) { const f = $('fade'); f.classList.add('on'); setTimeout(() => { fn(); mark(); setTimeout(() => f.classList.remove('on'), 60); }, 240); }
function putWalker(st) { const k = S.walk; k.x = st.walk[0]; k.y = st.walk[1]; k.h = st.walk[2]; k.p = 0; }
function enterWalk() {
  if (S.mode === 'walk') return; stopAuto();
  fade(() => { S.mode = 'walk'; S.tween = null; putWalker(STOPS[S.cur]); document.body.classList.add('walk'); syncUI();
    showHint(TOUCH ? '左下搖桿走路 · 拖曳畫面轉頭' : 'W A S D 或方向鍵走路 · 拖曳轉頭 · Shift 跑'); });
}
function leaveWalk() {
  if (S.mode !== 'walk') return;
  const c0 = S.cur;
  fade(() => { const k = S.walk, a = S.air, hr = rad(k.h);        // 從站的地方往後上方拉起來
    S.mode = 'air'; a.t.set(k.x, 0, -k.y); a.yaw = Math.atan2(-Math.cos(hr), Math.sin(hr)); a.pitch = 0.72; a.dist = 95; limitAir();
    document.body.classList.remove('walk'); syncUI();
    if (S.cur !== c0) flyTo(poseOf(STOPS[S.cur])); });           // 畫面淡出的那一瞬間又換了站：拉起來後直接飛過去
}
