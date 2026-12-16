# テスト版 test/index.html から本番 index.html を作る（目印・保存場所・連続投稿の基準日は本番のまま。テスト版だけの印と試しの話は外す）
import re, sys
s = open('test/index.html').read(); prod = open('index.html').read()
def rep(a, b):
    global s
    assert a in s, a[:80]; s = s.replace(a, b)
rep('<title>あいうえおチャット（テスト版）</title>', '<title>あいうえおチャット</title>')
rep('<script src="../sig.js"></script>', '<script src="sig.js"></script>')
rep('const OLD = "aiueo-test.v2";   // テスト版：本番の前の保存場所には触れない', 'const OLD = "aiueo.v2";')
s = re.sub(r'const DUP2 = \d+;', re.search(r'const DUP2 = \d+;', prod).group(0), s)
s = re.sub(r'const NOTICE = \d+;', re.search(r'const NOTICE = \d+;', prod).group(0), s)
rep('indexedDB.open("aiueo-test", 1)', 'indexedDB.open("aiueo", 1)')
rep('new BroadcastChannel("aiueo-test")', 'new BroadcastChannel("aiueo")')
rep('const PUB = "aiueo-test-pub";   // テスト版：本番とは別の目印（話が混ざらない）', 'const PUB = "aiueo-pub";')
s = s.replace('"#t": ["aiueo-test"]', '"#t": ["aiueo"]').replace('[["t", "aiueo-test"]]', '[["t", "aiueo"]]')
rep('<span class="tb">テスト版</span>', '')
s = re.sub(r'\.tb\{[^\n]*\n', '', s, count=1); s = re.sub(r'\.seed\{[^\n]*\n', '', s, count=1)
rep('\n    <div id="seedbox"></div>`;', '`;')
i = s.index('// ---------- テスト版だけ：試しの話 ----------'); j = s.index('// ---------- 時刻 ----------'); s = s[:i] + s[j:]
s = '\n'.join(l for l in s.split('\n') if 'home.sh' not in l and 'if (a === "seed")' not in l and 'const sh = `<p class="seed">' not in l)
for bad in ['aiueo-test', 'テスト版', 'seedDemo', 'seedbox']: assert bad not in s, bad
open('index.html', 'w').write(s)
