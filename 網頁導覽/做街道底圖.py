# 用 OpenStreetMap 資料畫一張周邊街道底圖（build/街道底圖.json），公開版網頁鋪在地面上用。
# 用法：python3 -I 網頁導覽/做街道底圖.py <overpass 原始檔.json> 網頁導覽/build/模型_遊戲版.json 網頁導覽/build/街道底圖.json [寬度=2048] [品質=78]
# - 範圍和座標跟模型一樣：公尺，原點＝校地中心，x 東、y 北。
# - 只畫道路、公園、水面、少數有外框的建物；校地裡面被模型的鋪面蓋住，塗平色。
# - 外圈 42 m 淡入「遠處地面」的顏色，和天邊的霧色接起來。
# 地圖資料 © OpenStreetMap 貢獻者，ODbL 授權。
import sys, os, json, io, math, base64
sys.path.append(os.path.expanduser('~/Library/Python/3.9/lib/python/site-packages'))   # -I 不會自動找使用者裝的套件
from PIL import Image, ImageDraw

osm_p, model_p, out = sys.argv[1:4]
W = int(sys.argv[4]) if len(sys.argv) > 4 else 2048
Q = int(sys.argv[5]) if len(sys.argv) > 5 else 78
LAT0, LON0 = 25.0797859, 121.5805729
KX, KY = 111320 * math.cos(math.radians(LAT0)), 110574
XW, XE, YS, YN = -176.04, 170.11, -182.42, 195.80          # 和原本的空照底圖同一塊範圍
SS = 2                                                      # 先畫兩倍大再縮，邊緣比較平滑
w, h = W * SS, round(W * SS * (YN - YS) / (XE - XW))
mpp = (XE - XW) / w
px = lambda x, y: ((x - XW) / mpp, (YN - y) / mpp)
xy = lambda p: ((p['lon'] - LON0) * KX, (p['lat'] - LAT0) * KY)

LAND, FAR = (211, 210, 202), (186, 196, 208)
PARK, GRASS, WATER = (170, 199, 151), (183, 207, 165), (150, 187, 219)
WALK, ROAD, PATH = (184, 185, 184), (133, 137, 144), (196, 193, 184)
BLD, BLD_EDGE, LOT = (197, 192, 183), (154, 149, 141), (190, 190, 190)
ROAD_W = dict(secondary=10, tertiary=9, residential=6, unclassified=6, living_street=5, service=4.0)   # 路寬（公尺）是看路的等級給的，不是量的

els = json.load(open(osm_p, encoding='utf-8'))['elements']
campus = json.load(open(model_p, encoding='utf-8'))['campus']
im = Image.new('RGB', (w, h), LAND)
d = ImageDraw.Draw(im)


def rings(e):
    """一個 way 或 multipolygon 的外圈（公尺座標）。multipolygon 的外圈可能拆成好幾段，接回一圈。"""
    if e['type'] == 'way':
        g = [xy(p) for p in e.get('geometry') or []]
        return [g] if len(g) >= 4 and g[0] == g[-1] else []
    segs = [[xy(p) for p in m['geometry']] for m in e.get('members', []) if m.get('role') in ('outer', '') and m.get('geometry')]
    done = []
    while segs:
        r = segs.pop(0)
        while r[0] != r[-1]:
            for i, s in enumerate(segs):
                if s[0] == r[-1]: r += s[1:]; segs.pop(i); break
                if s[-1] == r[-1]: r += s[-2::-1]; segs.pop(i); break
            else: break
        if len(r) >= 4 and r[0] == r[-1]: done.append(r)
    return done


def fill(tagtest, color, edge=None):
    n = 0
    for e in els:
        t = e.get('tags') or {}
        if e['type'] == 'node' or not tagtest(t): continue
        for r in rings(e):
            d.polygon([px(*p) for p in r], fill=color, outline=edge); n += 1
    return n


def line(pts, width_m, color):
    q = [px(*p) for p in pts]; wpx = max(1, round(width_m / mpp)); r = wpx / 2
    d.line(q, fill=color, width=wpx, joint='curve')
    for x, y in (q[0], q[-1]): d.ellipse([x - r, y - r, x + r, y + r], fill=color)


n_park = fill(lambda t: t.get('leisure') in ('park', 'playground', 'pitch'), PARK)
n_grass = fill(lambda t: t.get('landuse') == 'grass', GRASS)
n_water = fill(lambda t: t.get('natural') == 'water', WATER)
fill(lambda t: t.get('amenity') == 'parking', LOT)

roads = [(t['highway'], [xy(p) for p in e['geometry']]) for e in els for t in [e.get('tags') or {}]
         if e['type'] == 'way' and e.get('geometry') and t.get('highway') in ROAD_W and t.get('tunnel') != 'yes']
paths = [[xy(p) for p in e['geometry']] for e in els for t in [e.get('tags') or {}]
         if e['type'] == 'way' and e.get('geometry') and t.get('highway') in ('footway', 'path', 'pedestrian', 'steps')]
for g in paths: line(g, 2.0, PATH)
order = sorted(roads, key=lambda r: ROAD_W[r[0]])
for k, g in order: line(g, ROAD_W[k] + 3.6, WALK)          # 先畫寬一點的淺色當人行道
for k, g in order: line(g, ROAD_W[k], ROAD)                # 再蓋上車道
n_bld = fill(lambda t: 'building' in t, BLD, BLD_EDGE)

d.polygon([px(x, y) for x, y in campus], fill=(107, 107, 102))      # 校地：模型的鋪面會蓋住

im = im.resize((W, h // SS), Image.LANCZOS)
H = im.height
edge = Image.new('L', (W, H), 0)                                    # 外圈淡入遠處地面
n = int(42 / (mpp * SS)); de = ImageDraw.Draw(edge)
for i in range(n):
    t = i / n; de.rectangle([i, i, W - 1 - i, H - 1 - i], outline=round(255 * (1 - t * t * (3 - 2 * t))))
im.paste(Image.new('RGB', (W, H), FAR), (0, 0), edge)

buf = io.BytesIO(); im.save(buf, 'JPEG', quality=Q, optimize=True, progressive=True)
b = buf.getvalue()
json.dump(dict(url='data:image/jpeg;base64,' + base64.b64encode(b).decode(), xw=XW, xe=XE, ys=YS, yn=YN, far=[v / 255 for v in FAR]),
          open(out, 'w', encoding='utf-8'), separators=(',', ':'))
open(out.replace('.json', '_看.jpg'), 'wb').write(b)
print('街道底圖 %d × %d，%.0f KB（一格 %.2f m）；道路 %d 條、步道 %d 條、公園綠地 %d 塊、草地 %d 塊、水面 %d 塊、建物 %d 棟'
      % (W, H, len(b) / 1024, mpp * SS, len(roads), len(paths), n_park, n_grass, n_water, n_bld))
