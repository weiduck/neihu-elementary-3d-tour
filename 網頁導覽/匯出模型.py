# 把 內湖國小.blend 匯出成網頁導覽用的精簡資料（build/模型.json）
# 用法：blender -b 內湖國小.blend -P 網頁導覽/匯出模型.py -- 網頁導覽/build/模型.json 網頁導覽/導覽點.json
#
# 做的事：
# - 三角化，位置壓成 16 位元（一格約 3 mm），依「集合 × 材質」合併。不匯出法線（網頁用平面著色）。
# - 樹：9 種樹網格各匯出一次，另外列出 66 棵的位置、大小、方向（網頁用實例畫）。
# - 字（校名、樓名）不匯出網格（太吃資料），只匯出位置和大小，網頁用貼字。
# - 周邊空照、遠處地面不匯出（網頁自己鋪）。
# - 走路格：0.25 m 一格，離地 0.45／1.0／1.7 m 打橫向射線，碰到牆、柱、圍牆就不能走；
#   校地外不能走；再從各導覽點的落腳處往外填，只留走得到的格子。
# - 座標：Blender (x 東, y 北, z 上) → three.js (x 東, y 上, z 南)，單位公尺。
import bpy, sys, json, base64, os, math
from collections import deque
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
OUT, STOPS = argv[0], argv[1]
SKIP_OBJ = ('周邊空照', '遠處地面')
QSTEP = 0.0032

scene = bpy.context.scene
info = json.loads(scene['外框資料'])
stops = json.load(open(STOPS, encoding='utf-8'))
dg = bpy.context.evaluated_depsgraph_get()


def to3(v):
    return np.stack([v[:, 0], v[:, 2], -v[:, 1]], axis=1)


def mat_info(m):
    b = next(n for n in m.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
    d = dict(c=[round(float(v), 4) for v in b.inputs['Base Color'].default_value[:3]],
             r=round(float(b.inputs['Roughness'].default_value), 3), m=round(float(b.inputs['Metallic'].default_value), 3))
    a = float(b.inputs['Alpha'].default_value)
    if a < 0.999: d['a'] = round(a, 3)
    es = float(b.inputs['Emission Strength'].default_value)
    if es > 0: d['es'] = round(es, 2)
    return d


def tris_of(me, M=None):
    """回傳 [(材質索引, (n,3,3) 位置)]。"""
    me.calc_loop_triangles()
    nv, nt = len(me.vertices), len(me.loop_triangles)
    if nt == 0: return []
    co = np.empty(nv * 3, 'f4'); me.vertices.foreach_get('co', co); co = co.reshape(-1, 3).astype('f8')
    if M is not None:
        M = np.array(M, dtype='f8'); co = co @ M[:3, :3].T + M[:3, 3]
    tv = np.empty(nt * 3, 'i4'); me.loop_triangles.foreach_get('vertices', tv); tv = tv.reshape(-1, 3)
    tm = np.empty(nt, 'i4'); me.loop_triangles.foreach_get('material_index', tm)
    return [(int(mi), co[tv[tm == mi]]) for mi in sorted(set(tm.tolist()))]


mats = {}
acc = {}            # (集合, 材質) → [位置…]
colls = []
tree_mesh = {}      # 網格名 → {材質: 位置}
trees = []
signs = []
solid = []          # 擋路用的三角形（Blender 座標）

for ob in sorted(bpy.data.objects, key=lambda o: o.name):
    if ob.type != 'MESH': continue
    cname = ob.users_collection[0].name
    if cname.startswith('09') or ob.name in SKIP_OBJ: continue
    if '字' in ob.keys():                                   # 字：只記位置
        bb = [ob.matrix_world @ Vector(c) for c in ob.bound_box]
        lo = Vector((min(p.x for p in bb), min(p.y for p in bb), min(p.z for p in bb)))
        hi = Vector((max(p.x for p in bb), max(p.y for p in bb), max(p.z for p in bb)))
        ce = (lo + hi) / 2; deg = float(ob['朝向'])
        m = ob.material_slots[0].material
        signs.append(dict(t=ob['字'], p=[round(ce.x, 3), round(ce.z, 3), round(-ce.y, 3)], deg=deg,
                          w=round(math.hypot(hi.x - lo.x, hi.y - lo.y), 3), h=round(hi.z - lo.z, 3),
                          c=[round(float(v), 4) for v in m.diffuse_color[:3]]))
        continue
    if cname.startswith('08'):                              # 樹：實例
        me = ob.data
        if me.name not in tree_mesh:
            d = {}
            for mi, P in tris_of(me):
                m = me.materials[mi]; mats.setdefault(m.name, mat_info(m)); d[m.name] = P
            tree_mesh[me.name] = d
        trees.append([me.name, round(ob.location.x, 3), round(ob.location.y, 3), round(ob.scale.x, 3), round(ob.scale.z, 3), round(ob.rotation_euler.z, 3)])
        continue
    if cname not in colls: colls.append(cname)
    ev = ob.evaluated_get(dg); me = ev.to_mesh()
    for mi, P in tris_of(me, ob.matrix_world):
        m = ob.material_slots[mi].material
        mats.setdefault(m.name, mat_info(m))
        acc.setdefault((cname, m.name), []).append(P)
        if cname[:2] not in ('01', '02'): solid.append(P)   # 地面、操場的線不擋路（籃球架另外算）
        elif P[:, :, 2].max() > 0.6: solid.append(P[P[:, :, 2].max(axis=1) > 0.6])
    ev.to_mesh_clear()


def pack(P3, origin=None):
    """(n,3,3) three.js 座標 → 量化、去重、索引。"""
    P = P3.reshape(-1, 3)
    o = P.min(axis=0) if origin is None else np.array(origin)
    q = np.round((P - o) / QSTEP).astype('i8')
    assert q.max() < 65536, '超出 16 位元：' + str(q.max())
    uniq, inv = np.unique(q, axis=0, return_inverse=True)
    idx = inv.reshape(-1, 3)
    ok = (idx[:, 0] != idx[:, 1]) & (idx[:, 1] != idx[:, 2]) & (idx[:, 0] != idx[:, 2])
    idx = idx[ok]
    i32 = len(uniq) > 65535
    return dict(o=[round(float(v), 4) for v in o], n=int(len(uniq)), i32=bool(i32),
                pos=base64.b64encode(uniq.astype('<u2').tobytes()).decode(),
                idx=base64.b64encode(idx.astype('<u4' if i32 else '<u2').tobytes()).decode()), len(uniq), len(idx)


parts = []; tv = tt = 0
for (c, m), Pl in sorted(acc.items()):
    d, nv, nt = pack(to3(np.concatenate(Pl).reshape(-1, 3)).reshape(-1, 3, 3))
    d.update(g=colls.index(c), m=m); parts.append(d); tv += nv; tt += nt
tparts = {}
for name, d in sorted(tree_mesh.items()):
    tparts[name] = []
    for m, P in sorted(d.items()):
        pd, nv, nt = pack(to3(P.reshape(-1, 3)).reshape(-1, 3, 3)); pd['m'] = m; tparts[name].append(pd); tv += nv; tt += nt

# ───────── 走路格 ─────────
CELL = 0.25
X0, Y0, X1, Y1 = -92.0, -86.0, 102.0, 74.0
NX, NY = int(round((X1 - X0) / CELL)), int(round((Y1 - Y0) / CELL))
S = np.concatenate(solid).reshape(-1, 3)
bvh = BVHTree.FromPolygons([tuple(p) for p in S.tolist()], [(i, i + 1, i + 2) for i in range(0, len(S), 3)])


def inside(p, poly):
    x, y = p; r = False; n = len(poly)
    for i in range(n):
        x1, y1 = poly[i]; x2, y2 = poly[(i + 1) % n]
        if (y1 > y) != (y2 > y) and x < x1 + (y - y1) * (x2 - x1) / (y2 - y1): r = not r
    return r


campus = info['campus']
xs = X0 + (np.arange(NX) + 0.5) * CELL; ys = Y0 + (np.arange(NY) + 0.5) * CELL
# 校地內（向量化的射線法）
gx, gy = np.meshgrid(xs, ys); inc = np.zeros((NY, NX), bool)
for i in range(len(campus)):
    x1, y1 = campus[i]; x2, y2 = campus[(i + 1) % len(campus)]
    cond = ((y1 > gy) != (y2 > gy)) & (gx < x1 + (gy - y1) * (x2 - x1) / (y2 - y1 + 1e-12))
    inc ^= cond
free = inc.copy()
DX, DY = Vector((1, 0, 0)), Vector((0, 1, 0)); h2 = CELL / 2
for j in range(NY):
    y = float(ys[j])
    for i in np.nonzero(inc[j])[0]:
        x = float(xs[i]); hit = False
        for z in (0.45, 1.0, 1.7):
            if bvh.ray_cast(Vector((x - h2, y, z)), DX, CELL)[0] is not None or bvh.ray_cast(Vector((x, y - h2, z)), DY, CELL)[0] is not None:
                hit = True; break
        if hit: free[j, i] = False
for t in trees:                                             # 樹幹
    r = 0.45
    i0, i1 = int((t[1] - r - X0) / CELL), int((t[1] + r - X0) / CELL) + 1
    j0, j1 = int((t[2] - r - Y0) / CELL), int((t[2] + r - Y0) / CELL) + 1
    for j in range(max(j0, 0), min(j1, NY)):
        for i in range(max(i0, 0), min(i1, NX)):
            if math.hypot(xs[i] - t[1], ys[j] - t[2]) < r: free[j, i] = False
# 人有寬度：離障礙不到 0.3 m 的格子也不能站（把障礙往外長一格多）
blk = ~free
grow = blk.copy()
for dj, di in ((0, 1), (0, -1), (1, 0), (-1, 0), (1, 1), (1, -1), (-1, 1), (-1, -1)):
    grow |= np.roll(np.roll(blk, dj, axis=0), di, axis=1)
free = ~grow
# 從各導覽點的落腳處往外填
reach = np.zeros_like(free); snapped = {}
for s in stops:
    wx, wy = s['walk'][0], s['walk'][1]
    ci, cj = int((wx - X0) / CELL), int((wy - Y0) / CELL)
    best = None
    for r in range(0, 60):
        for j in range(cj - r, cj + r + 1):
            for i in range(ci - r, ci + r + 1):
                if max(abs(i - ci), abs(j - cj)) != r or not (0 <= i < NX and 0 <= j < NY) or not free[j, i]: continue
                d = math.hypot(i - ci, j - cj)
                if best is None or d < best[0]: best = (d, i, j)
        if best: break
    assert best, '找不到落腳處：' + s['id']
    for fi, f in enumerate(info['foot'][:-2]):               # 建物裡面是空的，落腳處不能掉進去（最後兩個外框是司令臺和校門，不算）
        assert not inside((xs[best[1]], ys[best[2]]), f), '落腳處在建物裡面：%s（外框 %d）' % (s['id'], fi)
    _, i, j = best; snapped[s['id']] = [round(float(xs[i]), 2), round(float(ys[j]), 2), round(best[0] * CELL, 2)]
    if reach[j, i]: continue
    dq = deque([(i, j)]); reach[j, i] = True
    while dq:
        a, b = dq.popleft()
        for da, db in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            u, v = a + da, b + db
            if 0 <= u < NX and 0 <= v < NY and free[v, u] and not reach[v, u]: reach[v, u] = True; dq.append((u, v))
flat = reach.reshape(-1).astype('i1')
ch = np.nonzero(np.diff(flat))[0] + 1
runs = np.diff(np.concatenate([[0], ch, [len(flat)]])).tolist()
if flat[0]: runs = [0] + runs                               # 第一段一律是「不能走」
grid = dict(x0=X0, y0=Y0, cell=CELL, nx=NX, ny=NY, runs=runs)

# 區塊數（看各落腳處是不是連在一起）
D = dict(mats=mats, colls=colls, parts=parts, tmesh=tparts, trees=trees, signs=signs, q=QSTEP, grid=grid,
         campus=info['campus'], foot=[[[round(x, 2), round(y, 2)] for x, y in f] for f in info['foot']], pg=info['pg'], gate=info['gate'],
         snap=snapped)
os.makedirs(os.path.dirname(os.path.abspath(OUT)), exist_ok=True)
json.dump(D, open(OUT, 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
# 走路格檢查圖（白＝走得到、灰＝校地內走不到、黑＝校地外）
try:
    img = bpy.data.images.new('走路格', NX, NY)
    px = np.zeros((NY, NX, 4), 'f4'); px[..., 3] = 1
    px[inc] = (0.35, 0.35, 0.35, 1); px[free & inc] = (0.6, 0.3, 0.3, 1); px[reach] = (1, 1, 1, 1)
    img.pixels.foreach_set(px.reshape(-1)); img.filepath_raw = os.path.join(os.path.dirname(os.path.abspath(OUT)), '走路格.png'); img.file_format = 'PNG'; img.save()
except Exception as e:
    print('走路格檢查圖略過：', e)
print('匯出 %d 塊、樹 %d 種 %d 棵、字 %d 組；%d 頂點、%d 三角形、%d 種材質；%.0f KB' % (len(parts), len(tparts), len(trees), len(signs), tv, tt, len(mats), os.path.getsize(OUT) / 1024))
print('走路格 %d × %d，走得到 %d 格（%.0f m²），%d 段' % (NX, NY, int(reach.sum()), reach.sum() * CELL * CELL, len(runs)))
print('落腳處（x, y, 離原定幾公尺）：', snapped)
print('字：', [(s['t'].replace('\n', ''), s['p'], s['w'], s['h'], s['deg']) for s in signs])
print('外框數', len(info['foot']), [(round(sum(p[0] for p in f) / len(f)), round(sum(p[1] for p in f) / len(f))) for f in info['foot']])
