// ───────── 介面：導覽點按鈕、浮動標籤、說明卡、小地圖、自動導覽 ─────────
const card = $('card'), chips = $('chips'), labels = $('labels'), bar = $('bar'), barFill = bar.firstElementChild;
STOPS.forEach((s, i) => {
  const pick = () => { stopAuto(); goStop(i); };
  const b = document.createElement('button'); b.textContent = s.short; b.addEventListener('click', pick); chips.appendChild(b); s.chip = b;
  if (s.r > 0) {
    const l = document.createElement('button'); l.className = 'lab'; l.textContent = s.name; l.addEventListener('click', pick); labels.appendChild(l);
    s.lab = l; s.P = new THREE.Vector3(s.at[0], s.at[2], -s.at[1]);
  }
});

function syncUI() {
  const s = STOPS[S.cur], bd = $('cBadge');
  $('cName').textContent = s.name; $('cIdx').textContent = (S.cur + 1) + ' / ' + N;
  bd.textContent = s.badge; bd.className = s.badge === '官方數字' ? 'ok' : s.badge === '推定' ? 'est' : '';
  const ul = $('cLines'); ul.textContent = ''; for (const t of s.lines) { const li = document.createElement('li'); li.textContent = t; ul.appendChild(li); }
  $('cSrc').textContent = '資料：' + s.src;
  STOPS.forEach((o, i) => { o.chip.classList.toggle('on', i === S.cur); if (o.lab) o.lab.classList.toggle('on', i === S.cur); });
  chips.scrollTo({ left: s.chip.offsetLeft - chips.clientWidth / 2 + s.chip.offsetWidth / 2, behavior: 'smooth' });
  const w = $('bWalk'), a = $('bAuto');
  w.textContent = S.mode === 'walk' ? '回空中' : '走進去';
  a.textContent = S.auto ? '停止導覽' : '自動導覽'; a.classList.toggle('act', !!S.auto);
  bar.classList.toggle('on', !!S.auto); if (!S.auto) barFill.style.width = '0';
  mark();
}
function goStop(i) {
  S.cur = (i % N + N) % N; const s = STOPS[S.cur];
  if (S.mode === 'air') flyTo(poseOf(s), S.auto ? 2.4 : 1.5); else fade(() => putWalker(s));
  if (S.auto) { S.auto.hold = 0; barFill.style.width = '0'; }
  syncUI();
}
function stopAuto() { if (!S.auto) return; S.auto = null; syncUI(); }
function toggleAuto() {
  if (S.auto) return stopAuto();
  if (S.mode !== 'air') return;
  S.auto = { hold: 0 }; card.classList.remove('fold'); goStop(S.cur === N - 1 ? 0 : S.cur);
}
$('bPrev').addEventListener('click', () => { stopAuto(); goStop(S.cur - 1); });
$('bNext').addEventListener('click', () => { stopAuto(); goStop(S.cur + 1); });
$('bAuto').addEventListener('click', toggleAuto);
$('bWalk').addEventListener('click', () => (S.mode === 'walk' ? leaveWalk() : enterWalk()));
$('bFold').addEventListener('click', () => { const f = card.classList.toggle('fold'); $('bFold').textContent = f ? '▴' : '▾'; mark(); });

// 標籤不能壓到的介面（標題、按鈕列、小地圖、來源、介紹卡）：[左, 上, 右, 下]
let uiBoxes = []; const CARD_BOX = 4;
function measureUI() { uiBoxes = ['title', 'chips', 'mini', 'credit', 'card'].map(k => { const r = $(k).getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom]; }); }

let hintT = 0;
function showHint(t, ms = 6500) { const h = $('hint'); h.textContent = t; h.classList.remove('off'); clearTimeout(hintT); hintT = setTimeout(() => h.classList.add('off'), ms); }

// 浮動標籤：把導覽點的位置投影到畫面上；會互相疊到的只留一個（現在這一站優先，其餘照站序）
const pv = new THREE.Vector3(), labOrder = STOPS.filter(s => s.lab);
function placeLabels() {
  const w = canvas.clientWidth, h = canvas.clientHeight, k = S.walk, cur = STOPS[S.cur], kept = [];
  labOrder.sort((p, q) => (q === cur) - (p === cur) || STOPS.indexOf(p) - STOPS.indexOf(q));
  for (const s of labOrder) {
    pv.copy(s.P).project(camera);
    const here = s === cur && S.mode === 'air';                 // 空中的這一站一定要標：碰到介面就挪開，不藏起來
    let vis = pv.z > -1 && pv.z < 1 && Math.abs(pv.x) < 1.08 && Math.abs(pv.y) < (here ? 1.6 : 1.1);
    if (vis && S.mode === 'walk' && Math.hypot(k.x - s.at[0], k.y - s.at[1]) < Math.max(12, s.r * 0.6)) vis = false;   // 人就站在那裡，不用再標
    let ly = (-pv.y * 0.5 + 0.5) * h - 7;
    let lx = 0, lw = 0;
    if (vis) {
      const t = w < 620 ? s.short : s.name;                     // 窄畫面用短名
      if (s.labT !== t) { s.lab.textContent = t; s.labT = t; s.labW = 0; }
      if (!s.labW) { s.lab.style.display = ''; s.labW = s.lab.offsetWidth; }
      lw = s.labW;
      lx = Math.min(Math.max((pv.x * 0.5 + 0.5) * w, lw / 2 + 4), w - lw / 2 - 4);   // 不要被畫面邊緣切掉
      const top = uiBoxes[1][3] + 29;                         // 標題和按鈕列那一帶不放標籤
      if (here) ly = Math.max(ly, top);
      const hit = () => uiBoxes.findIndex(r => lx + lw / 2 > r[0] - 3 && lx - lw / 2 < r[2] + 3 && ly > r[1] - 3 && ly - 25 < r[3] + 3);
      for (let n = 0, b; here && n < 3 && (b = hit()) >= 0; n++) ly = b === CARD_BOX ? uiBoxes[b][1] - 8 : uiBoxes[b][3] + 29;   // 介紹卡往上挪，其餘往下挪
      if (ly < top || ly > h - 7 || hit() >= 0) vis = false;
      if (vis) for (const r of kept) if (Math.abs(lx - r[0]) < (lw + r[2]) / 2 + 3 && Math.abs(ly - r[1]) < 25.5) { vis = false; break; }
    }
    if (!vis) { s.lab.style.display = 'none'; continue; }
    kept.push([lx, ly, lw]);
    s.lab.style.display = '';
    s.lab.style.transform = 'translate(-50%,-100%) translate(' + lx.toFixed(1) + 'px,' + ly.toFixed(1) + 'px)';
  }
}

// 小地圖：校地、建物外框、操場、導覽點、現在的位置和方向
const mini = $('mini'), mc = $('mc'), mg = mc.getContext('2d');
const MX0 = -92, MX1 = 102, MY0 = -86, MY1 = 74;
function drawMini() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2), W = Math.round(mini.clientWidth * dpr), H = Math.round(mini.clientHeight * dpr);
  if (mc.width !== W || mc.height !== H) { mc.width = W; mc.height = H; }
  const k = W / (MX1 - MX0), X = x => (x - MX0) * k, Y = y => (MY1 - y) * k, g = mg;
  const poly = (p, fill, stroke) => { g.beginPath(); p.forEach((q, i) => (i ? g.lineTo(X(q[0]), Y(q[1])) : g.moveTo(X(q[0]), Y(q[1])))); g.closePath(); if (fill) { g.fillStyle = fill; g.fill(); } if (stroke) { g.strokeStyle = stroke; g.stroke(); } };
  g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, W, H); g.lineWidth = dpr;
  poly(D.campus, '#f1eee4', '#8793a1');
  const pg = D.pg; g.save(); g.translate(X(pg.c[0]), Y(pg.c[1])); g.rotate(-rad(pg.deg));
  const rr = (hs, r, c) => { g.beginPath(); g.roundRect(-(hs + r) * k, -r * k, 2 * (hs + r) * k, 2 * r * k, r * k); g.fillStyle = c; g.fill(); };
  rr(pg.hs, pg.ro, '#2f62b5'); rr(pg.hs, pg.ri, '#6f9fd8'); g.restore();
  D.foot.forEach((f, i) => (FOOT_STOP[i] === S.cur ? poly(f, '#f0b176', '#c4691a') : poly(f, '#b9ad9a', '#978b78')));   // 現在這一站的那一棟標橘色
  STOPS.forEach((s, i) => { if (!(s.r > 0)) return; g.beginPath(); g.arc(X(s.at[0]), Y(s.at[1]), (i === S.cur ? 4.2 : 2.6) * dpr, 0, 7); g.fillStyle = i === S.cur ? '#e07a1f' : '#1c2733'; g.fill(); if (i === S.cur) { g.strokeStyle = '#fff'; g.lineWidth = 1.5 * dpr; g.stroke(); g.lineWidth = dpr; } });
  // 現在的位置：走路時是人，空中時是鏡頭（超出地圖就貼在邊上）
  let px, py, ang;
  if (S.mode === 'walk') { px = S.walk.x; py = S.walk.y; ang = rad(S.walk.h); }
  else { const a = S.air; px = camera.position.x; py = -camera.position.z; ang = Math.atan2(-(a.t.z - camera.position.z), a.t.x - camera.position.x); }
  const cx = clamp(X(px), 7 * dpr, W - 7 * dpr), cy = clamp(Y(py), 7 * dpr, H - 7 * dpr);
  g.save(); g.translate(cx, cy); g.rotate(-ang);
  g.beginPath(); g.moveTo(0, 0); g.arc(0, 0, 19 * dpr, -0.5, 0.5); g.closePath(); g.fillStyle = 'rgba(27,86,176,.28)'; g.fill();
  g.beginPath(); g.moveTo(7 * dpr, 0); g.lineTo(-4.5 * dpr, 4.5 * dpr); g.lineTo(-2 * dpr, 0); g.lineTo(-4.5 * dpr, -4.5 * dpr); g.closePath(); g.fillStyle = '#1b56b0'; g.fill(); g.strokeStyle = '#fff'; g.lineWidth = dpr; g.stroke();
  g.restore();
}
mini.addEventListener('pointerdown', e => {
  const r = mc.getBoundingClientRect(), x = MX0 + (e.clientX - r.left) / r.width * (MX1 - MX0), y = MY1 - (e.clientY - r.top) / r.height * (MY1 - MY0);
  stopAuto();
  const near = stopNear(x, y);
  if (S.mode === 'air' && near > 0) goStop(near);               // 點在某一站上：直接去那一站，卡片跟著換
  else if (S.mode === 'air') { const a = S.air; flyTo({ t: new THREE.Vector3(x, 0, -y), yaw: a.yaw, pitch: a.pitch, dist: Math.min(a.dist, 150) }, 0.9); }
  else { const p = nearestWalk(x, y, 8); if (p) fade(() => { S.walk.x = p[0]; S.walk.y = p[1]; }); }
});

// ── 畫面 ──
function render() { measureUI(); applyCamera(); renderer.render(scene, camera); placeLabels(); drawMini(); }
function resize() {
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(window.innerWidth, window.innerHeight, false); camera.aspect = window.innerWidth / Math.max(1, window.innerHeight); mark();
}
window.addEventListener('resize', resize);
resize();

// 開場：從遠一點的地方飛到全校鳥瞰
{ const p = poseOf(STOPS[0]), a = S.air; a.t.copy(p.t); a.yaw = p.yaw + 0.9; a.pitch = Math.min(1.2, p.pitch + 0.25); a.dist = p.dist * 1.5; }
syncUI();
renderer.shadowMap.needsUpdate = true;
render();
$('load').style.display = 'none';
flyTo(poseOf(STOPS[0]), 2.6);
showHint(TOUCH ? '單指拖曳轉動 · 雙指縮放、平移 · 點標籤看介紹' : '拖曳轉動 · 滾輪縮放 · 右鍵拖曳平移 · 點標籤看介紹', 8000);

let last = performance.now();
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.05, Math.max(0, (now - last) / 1000)); last = now;
  step(dt);
  if (S.dirty) { S.dirty = false; render(); }
}
requestAnimationFrame(frame);

// 測試用
window.__tour = { ready: true, S, STOPS, goStop, enterWalk, leaveWalk, toggleAuto, stopAuto, canWalk, renderer, scene, camera, render, mark };
