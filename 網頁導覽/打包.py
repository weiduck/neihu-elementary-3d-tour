# 把模型資料、地面底圖、導覽點和程式打包成單一 index.html（校園導覽網頁）
# 用法：python3 -I 網頁導覽/打包.py
# 一次打包兩版（哪一版的底圖在，就打包哪一版）：
#   公開版 → ../docs/index.html       地面鋪 OpenStreetMap 畫的街道底圖（build/街道底圖.json），GitHub Pages 讀這個資料夾
#   本機版 → 成品/index.html          地面鋪空照圖（build/空照.json）。空照圖不能公開轉載，這一版和它的底圖都不上 GitHub
# 先要有：
#   網頁導覽/build/模型.json（blender -b 內湖國小.blend -P 網頁導覽/匯出模型.py -- 網頁導覽/build/模型.json 網頁導覽/導覽點.json）
#   網頁導覽/build/街道底圖.json（python3 -I 網頁導覽/做街道底圖.py …）
# src/ 裡的 NN_*.js 照檔名順序接起來，塞進 導覽.html 的 /*__CODE__*/。
import os, glob, json, shutil, unicodedata
HERE = os.path.dirname(os.path.abspath(__file__))
rd = lambda *p: open(os.path.join(HERE, *p), encoding='utf-8').read()
dump = lambda o: json.dumps(o, ensure_ascii=False, separators=(',', ':'))
T = os.path.join(HERE, '成品', 'three.module.min.js')     # three.js r170（MIT 授權）；頁面先讀同資料夾的，讀不到才連 CDN
if not os.path.exists(T): T = os.path.join(HERE, '..', 'docs', 'three.module.min.js')

VERSIONS = [   # (名稱, 底圖, 輸出, 畫面右上角的來源標示)
    ('公開版', '街道底圖.json', os.path.join(HERE, '..', 'docs', 'index.html'),
     '周邊地圖、校地外框：© OpenStreetMap 貢獻者<br>個人做的非官方模型，不是學校製作'),
    ('本機版', '空照.json', os.path.join(HERE, '成品', 'index.html'),
     '空照：國土測繪中心（2024）・只供自己看<br>校地外框：© OpenStreetMap 貢獻者'),
]

tpl = rd('導覽.html')
model = json.loads(rd('build', '模型.json'))
stops = json.loads(rd('導覽點.json'))
snap = model.pop('snap')
for s in stops:                                  # 走路的落腳處用匯出時貼齊過的位置
    s['walk'] = [snap[s['id']][0], snap[s['id']][1], s['walk'][2]]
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
    kb = len(html.encode('utf-8')) / 1024
    print(name, '寫出', out, '%.0f KB' % kb)
    assert kb < 2000, '超過 2 MB：把底圖縮小或把量化調粗'
    done += 1
assert done, '兩版的底圖都沒有'
print('程式檔', [os.path.basename(f) for f in files])
