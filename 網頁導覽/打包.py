# 把模型資料、地面底圖、導覽點和程式打包成單一 index.html（校園導覽網頁）
# 用法：python3 -I 網頁導覽/打包.py
# 一次打包兩版（哪一版的底圖在，就打包哪一版）：
#   公開版 → ../docs/index.html       地面鋪 OpenStreetMap 畫的街道底圖（build/街道底圖.json），GitHub Pages 讀這個資料夾
#   本機版 → 成品/index.html          地面鋪空照圖（build/空照.json）。空照圖不能公開轉載，這一版和它的底圖都不上 GitHub
# 先要有：
#   網頁導覽/build/模型_遊戲版.json（精細模型，直接內嵌，不壓縮；舊的 build/模型.json 和 匯出模型.py 留著，成品不用）
#   網頁導覽/build/走路格.json（python3 -I 網頁導覽/做走路格.py）
#   網頁導覽/build/街道底圖.json（python3 -I 網頁導覽/做街道底圖.py …）
# src/ 裡的 NN_*.js 照檔名順序接起來，塞進 導覽.html 的 /*__CODE__*/。
import os, glob, json, shutil, unicodedata
HERE = os.path.dirname(os.path.abspath(__file__))
rd = lambda *p: open(os.path.join(HERE, *p), encoding='utf-8').read()
dump = lambda o: json.dumps(o, ensure_ascii=False, separators=(',', ':'))
T = os.path.join(HERE, '成品', 'three.module.min.js')     # three.js r170（MIT 授權）；頁面先讀同資料夾的，讀不到才連 CDN
if not os.path.exists(T): T = os.path.join(HERE, '..', 'docs', 'three.module.min.js')

OSM = '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> 貢獻者（ODbL）'
TPE = '臺北市政府開放資料：建築執照套繪圖、歷年使用執照摘要<br>（<a href="https://data.gov.tw/license" target="_blank" rel="noopener">政府資料開放授權條款－第 1 版</a>）'
VERSIONS = [   # (名稱, 底圖, 輸出, 畫面右上角的來源標示)
    ('公開版', '街道底圖.json', os.path.join(HERE, '..', 'docs', 'index.html'),
     '校舍外框、周邊地圖：' + OSM + '；<br>' + TPE + '；<br>個人做的非官方模型，不是學校製作'),
    ('本機版', '空照.json', os.path.join(HERE, '成品', 'index.html'),
     '空照：國土測繪中心（2024）・只供自己看；<br>校舍外框：' + OSM + '；<br>' + TPE + '；非官方'),
]
LIMIT = 1_900_000                                # index.html 的上限（位元組）

tpl = rd('導覽.html')
model = json.loads(rd('build', '模型_遊戲版.json'))
model['grid'] = json.loads(rd('build', '走路格.json'))
stops = json.loads(rd('導覽點.json'))
for k in ('colls', 'h', 'stat'): model.pop(k)    # 網頁用不到


def inside(x, y, poly):
    r = False
    for (x1, y1), (x2, y2) in zip(poly, poly[1:] + poly[:1]):
        if (y1 > y) != (y2 > y) and x < x1 + (y - y1) * (x2 - x1) / (y2 - y1): r = not r
    return r


names = [s['name'] for s in stops]; g = model['grid']; walk = []
for n, k in enumerate(g['runs']): walk += [n % 2] * k
for z in model['zone']: assert z in names, '外框對不到站：' + z
for s in stops:
    mine = [f for z, f in zip(model['zone'], model['foot']) if z == s['name']]
    assert not mine or s['id'] == 'gate' or any(inside(*s['at'][:2], f) for f in mine), '標籤位置不在自己那一棟裡：' + s['name']
    x, y = s['walk'][:2]
    assert walk[int((y - g['y0']) / g['cell']) * g['nx'] + int((x - g['x0']) / g['cell'])], '走路起點走不到（先跑 做走路格.py）：' + s['name']
data, stp = dump(model), dump(stops)
files = sorted(glob.glob(os.path.join(HERE, 'src', '*.js')), key=lambda p: unicodedata.normalize('NFC', os.path.basename(p)))
code = '\n'.join(open(f, encoding='utf-8').read() for f in files)
MARKS = ('/*__DATA__*/null', '/*__STOPS__*/null', '/*__AERIAL__*/null', '/*__CODE__*/', '<!--__CREDIT__-->')
for mark in MARKS: assert tpl.count(mark) == 1, mark

done = 0
for name, base, out, credit in VERSIONS:
    if not os.path.exists(os.path.join(HERE, 'build', base)):
        print(name, '：沒有 build/' + base + '，跳過'); continue
    aer = rd('build', base).strip()
    for what, t in (('模型', data), ('導覽點', stp), ('底圖', aer), ('程式', code)):
        assert '</script' not in t.lower(), what + ' 裡有 </script'
    html = tpl
    for mark, t in zip(MARKS, (data, stp, aer, code, credit)): html = html.replace(mark, t)
    out = os.path.abspath(out); os.makedirs(os.path.dirname(out), exist_ok=True)
    open(out, 'w', encoding='utf-8').write(html)
    if not os.path.exists(os.path.join(os.path.dirname(out), 'three.module.min.js')): shutil.copy(T, os.path.dirname(out))
    size = len(html.encode('utf-8'))
    print(name, '寫出', out, '%s 位元組' % format(size, ','))
    assert size <= LIMIT, '超過 %d 位元組' % LIMIT
    done += 1
assert done, '兩版的底圖都沒有'
print('程式檔', [os.path.basename(f) for f in files])
