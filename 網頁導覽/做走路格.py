# 從新模型的碰撞資料算「哪裡走得到」（build/走路格.json），網頁走路模式用。
# 用法：python3 -I 網頁導覽/做走路格.py        # 改了 build/模型_遊戲版.json 或 導覽點.json 的 walk 之後重跑，再跑 打包.py
#
# - 擋路的東西＝模型裡離地 0.30–1.75 公尺之間的所有面。細節多的零件（窗、欄杆）改用它的「碰撞」面，規則和空拍機遊戲一樣；
#   樹直接用樹的網格（樹幹、低枝）。低於 0.30 公尺的（鋪面、線、矮緣石）跨得過去。
# - 建物外框（foot）裡面一律不能走，只有八角亭 1 樓川堂例外。校地外不能走，所以出不了校門。
# - 人的半徑 0.3 公尺。最後從校門內側往外填，只留連得到的格子；每一站的走路起點都要落在同一片裡。
import sys, os, json, base64, math
sys.path.append(os.path.expanduser('~/Library/Python/3.9/lib/python/site-packages'))   # -I 不會自動找使用者裝的套件
import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
D = json.load(open(os.path.join(HERE, 'build', '模型_遊戲版.json'), encoding='utf-8'))
STOPS = json.load(open(os.path.join(HERE, '導覽點.json'), encoding='utf-8'))
CELL, X0, Y0, X1, Y1 = 0.25, -92.0, -86.0, 102.0, 74.0
NX, NY = round((X1 - X0) / CELL), round((Y1 - Y0) / CELL)
LO, HI, BODY = 0.30, 1.75, 0.30
OPEN = '八角亭'                                     # 1 樓打通的那一棟
raw = lambda s, t: np.frombuffer(base64.b64decode(s), t)


def tri(p):
    v = raw(p['pos'], '<u2').reshape(-1, 3) * D['q'] + np.array(p['o'])
    return v[raw(p['idx'], '<u4' if p['i32'] else '<u2').reshape(-1, 3)]


def place(P, x, y, z, a, sx, sy, sz):               # three.js 的擺法：縮放 → 繞 y 轉 a → 平移
    X, Y, Z = P[..., 0] * sx, P[..., 1] * sy, P[..., 2] * sz
    c, s = math.cos(a), math.sin(a)
    return np.stack([X * c + Z * s + x, Y + y, -X * s + Z * c + z], -1)


T = [tri(p) for p in D['parts']]
for I in D['inst']:
    M = D['pmesh'][I['p']]; ps = [tri(p) for p in M['parts'] if not M['free'] or p['m'] == '碰撞']
    if not ps: continue
    P = np.concatenate(ps); t = raw(I['t'], '<u2').reshape(-1, 7)
    for r in t: T.append(place(P, *(r[:3] * D['q'] + np.array(I['o'])), r[3] / 65536 * 2 * math.pi, r[4] / 8192, r[6] / 8192, r[5] / 8192))
for n, x, y, s, h, a in D['trees']:
    for p in D['tmesh'][n]: T.append(place(tri(p), x, 0, -y, a, s, h, s))
T = np.concatenate(T)
T = T[(T[:, :, 1].max(1) > LO) & (T[:, :, 1].min(1) < HI)]

solid = np.zeros((NY, NX), bool)
def clip(poly, h, keep):                            # 把多邊形切到高度 h 的一側
    out = []
    for a, b in zip(poly, poly[1:] + poly[:1]):
        ka, kb = keep(a[1], h), keep(b[1], h)
        if ka: out.append(a)
        if ka != kb: out.append(a + (b - a) * (h - a[1]) / (b[1] - a[1]))
    return out
for t in T:
    g = clip(list(t), LO, lambda v, h: v >= h)
    g = clip(g, HI, lambda v, h: v <= h) if len(g) > 2 else []
    for k in range(1, len(g) - 1):                  # 每一片小三角形撒點，間隔不到半格
        a, b, c = g[0], g[k], g[k + 1]
        A, B, C = (np.array([q[0], -q[2]]) for q in (a, b, c))
        n = max(1, math.ceil(max(np.hypot(*(B - A)), np.hypot(*(C - A)), np.hypot(*(C - B))) / (CELL * .45)))
        u, v = np.meshgrid(np.arange(n + 1) / n, np.arange(n + 1) / n); ok = u + v <= 1 + 1e-9; u, v = u[ok][:, None], v[ok][:, None]
        q = A + u * (B - A) + v * (C - A)
        i, j = np.floor((q[:, 0] - X0) / CELL).astype(int), np.floor((q[:, 1] - Y0) / CELL).astype(int)
        m = (i >= 0) & (j >= 0) & (i < NX) & (j < NY); solid[j[m], i[m]] = True

gx, gy = np.meshgrid(X0 + (np.arange(NX) + .5) * CELL, Y0 + (np.arange(NY) + .5) * CELL)
def inside(poly):
    r = np.zeros_like(solid)
    for (x1, y1), (x2, y2) in zip(poly, poly[1:] + poly[:1]):
        if y1 != y2: r ^= ((y1 > gy) != (y2 > gy)) & (gx < x1 + (gy - y1) * (x2 - x1) / (y2 - y1))
    return r
campus = inside(D['campus']); house = np.zeros_like(solid); hall = np.zeros_like(solid)
for z, f in zip(D['zone'], D['foot']):
    if z == OPEN: hall |= inside(f)
    else: house |= inside(f)
block = solid | ~campus | house

R = math.ceil(BODY / CELL); grow = block.copy()     # 人有寬度
for dj in range(-R, R + 1):
    for di in range(-R, R + 1):
        if math.hypot(dj, di) * CELL <= BODY + CELL * .45: grow |= np.roll(np.roll(block, dj, 0), di, 1)
free = ~grow

cell = lambda x, y: (int((x - X0) / CELL), int((y - Y0) / CELL))
reach = np.zeros_like(free); g = next(s for s in STOPS if s['id'] == 'gate')['walk']; i, j = cell(*g[:2])
assert free[j, i], '校門那一站的走路起點不能站人'
todo = [(i, j)]; reach[j, i] = True
while todo:
    a, b = todo.pop()
    for u, v in ((a + 1, b), (a - 1, b), (a, b + 1), (a, b - 1)):
        if 0 <= u < NX and 0 <= v < NY and free[v, u] and not reach[v, u]: reach[v, u] = True; todo.append((u, v))

im = np.zeros((NY, NX), 'u1'); im[campus] = 90; im[free & campus] = 160; im[reach] = 255
Image.fromarray(im[::-1]).save(os.path.join(HERE, 'build', '走路格.png'))
bj, bi = np.nonzero(block); bad = []
for s in STOPS:
    x, y = s['walk'][:2]; i, j = cell(x, y); d = np.hypot(X0 + (bi + .5) * CELL - x, Y0 + (bj + .5) * CELL - y).min()
    ok = reach[j, i]; print('%-9s 起點 (%.1f, %.1f) %s，離最近的障礙 %.1f m' % (s['id'], x, y, '走得到' if ok else '✗ 走不到', d))
    if not ok or d < 1: bad.append(s['id'])
flat = reach.reshape(-1).astype('i1'); ch = np.nonzero(np.diff(flat))[0] + 1
runs = np.diff(np.concatenate([[0], ch, [flat.size]])).tolist()
if flat[0]: runs = [0] + runs                       # 第一段一律是「不能走」
json.dump(dict(x0=X0, y0=Y0, cell=CELL, nx=NX, ny=NY, runs=runs), open(os.path.join(HERE, 'build', '走路格.json'), 'w'), separators=(',', ':'))
print('可走 %.0f ㎡；八角亭川堂裡 %.0f ㎡；校地內不連通的空格 %.0f ㎡' % tuple(k.sum() * CELL ** 2 for k in (reach, reach & hall, free & ~reach)))
if bad: sys.exit('這幾站的走路起點要改（走不到，或離障礙不到 1 公尺）：' + '、'.join(bad))
