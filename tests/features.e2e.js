// 「同じ文の連投を認めない」「モグル」「カクス」を確かめる（本物の中継には何も送らない）。使い方: node tests/features.e2e.js
const http = require("http"), fs = require("fs"), path = require("path");
const {chromium} = require("playwright");
const ROOT = path.resolve(__dirname, "..");
let bad = 0; const check = (l, c, extra) => { if (!c) bad++; console.log((c ? "OK  " : "NG  ") + l + (extra ? "（" + extra + "）" : "")); };
const PUBT = process.env.P ? "aiueo-test-pub" : "aiueo-pub";
const NEW = true;   // 本番もテスト版と同じ画面になった（前の形の試験は残してある）
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function startNew(p) { await p.evaluate(() => window.__aiueo.toNew && window.__aiueo.toNew()); await p.click('[data-act="start"]'); }   // テスト版は「新しく始める」がお題の並びのいちばん最後
async function until(fn, ms = 15000) { const t = Date.now(); while (Date.now() - t < ms) { try { if (await fn()) return true; } catch (e) {} await sleep(200); } return false; }

const store = [], subs = new Set(), wire = []; let realSockets = 0;
const match = (f, e) => (!f.kinds || f.kinds.includes(e.kind)) && (!f.since || e.created_at >= f.since) && (f.until == null || e.created_at <= f.until) &&
  Object.keys(f).filter(k => k[0] === "#").every(k => (e.tags || []).some(t => t[0] === k.slice(1) && f[k].includes(t[1])));
function relay(ws) {
  if (!/^wss:\/\/(relay\.damus\.io|nos\.lol|relay\.primal\.net)\/?$/.test(ws.url())) realSockets++;
  ws.onMessage(m => { wire.push(String(m)); const d = JSON.parse(m);
    if (d[0] === "REQ") { for (const s of [...subs]) if (s.ws === ws && s.id === d[1]) subs.delete(s);
      for (const f of d.slice(2)) { for (const e of store.filter(e => match(f, e)).sort((a, b) => b.created_at - a.created_at).slice(0, Math.min(f.limit || 500, 500))) ws.send(JSON.stringify(["EVENT", d[1], e])); subs.add({ws, id: d[1], f}); }
      ws.send(JSON.stringify(["EOSE", d[1]])); }
    if (d[0] === "CLOSE") for (const s of [...subs]) if (s.ws === ws && s.id === d[1]) subs.delete(s);
    if (d[0] === "EVENT") { const e = d[1]; if (e.kind < 20000 && !store.some(x => x.id === e.id)) store.push(e); for (const s of subs) if (match(s.f, e)) try { s.ws.send(JSON.stringify(["EVENT", s.id, e])); } catch (x) {} ws.send(JSON.stringify(["OK", e.id, true, ""])); }
  });
}

(async () => {
  const srv = http.createServer((q, r) => { const f = path.join(ROOT, q.url.split("?")[0].replace(/\/$/, "/index.html")); if (!f.startsWith(ROOT) || !fs.existsSync(f)) { r.writeHead(404); return r.end(); } r.writeHead(200, {"content-type": f.endsWith(".js") ? "text/javascript" : "text/html; charset=utf-8"}); r.end(fs.readFileSync(f)); }).listen(0);
  const U = "http://127.0.0.1:" + srv.address().port + "/" + (process.env.P || "");   // P=test/ でテスト版を試す
  const b = await chromium.launch(), errs = [];
  async function device(name) {
    const ctx = await b.newContext({viewport: {width: 390, height: 780}}); await ctx.routeWebSocket(/.*/, relay);
    await ctx.addInitScript(() => { window.AIUEO_TEST = {turn: 8, pturn: 6, ack: 3, fresh: 20, beat: 2, yield: 2, tick: 700, len: 30}; });
    const p = await ctx.newPage(); p.name = name; p.on("pageerror", e => errs.push(name + ": " + e.message));
    await p.goto(U); await p.waitForFunction(() => window.__aiueo && window.__aiueo.net.up === 3);; if (await p.isVisible("#first")) await p.click('[data-act="first"]'); return p;
  }
  const start = async (p, topic, text, pub) => { await startNew(p); if (pub) await p.click('[data-pub="1"]'); await p.fill("#tp", topic); await p.fill("#txt", text); await p.click('[data-act="send"]'); await p.waitForFunction(() => document.getElementById("chat").hidden); };
  const deckTopics = p => p.evaluate(() => { const S = window.__aiueo.S(); return window.__aiueo.pool().filter(s => s.pub).sort((a, b) => (b.bump || 0) - (a.bump || 0)).map(s => s.topic); });
  const cardTopic = p => p.evaluate(() => { const c = document.querySelector("#card div"); return c ? c.textContent : ""; });
  async function goTopic(p, t) { await until(async () => { const min = +(await p.getAttribute("#seek", "min")), max = +(await p.getAttribute("#seek", "max")); for (let v = min; v <= max; v++) { await p.$eval("#seek", (el, v) => { el.value = v; el.dispatchEvent(new Event("input", {bubbles: true})); el.dispatchEvent(new Event("change", {bubbles: true})); }, v); await sleep(60); if ((await cardTopic(p)).includes(t)) return true; } return false; }, 15000); }
  async function openTopic(p, t) { await goTopic(p, t); await p.click('[data-act="recv"]'); await p.waitForFunction(() => !document.getElementById("chat").hidden); await until(() => p.evaluate(() => !document.getElementById("txt").placeholder.includes("読み込"))); }

  const A = await device("A"), B = await device("B");
  // ---- モグル ----
  await start(A, "古い話", "はじめ", true); await sleep(1100);
  await start(A, "新しい話", "はじめ", true);
  check("公開のお題は、動きがあった順（新しい話が先）", await until(async () => JSON.stringify(await deckTopics(B)) === JSON.stringify(["新しい話", "古い話"])), JSON.stringify(await deckTopics(B)));
  await sleep(1100);
  await openTopic(B, "古い話");
  check("公開の話を書くとき、モグラのボタンがある（押されていない）", await B.isVisible('[data-act="mole"]') && await B.getAttribute('[data-act="mole"]', "aria-pressed") === "false");
  await B.click('[data-act="mole"]');
  check("押すとモグラがもぐり、書く欄に「もぐって…」と出る", await B.getAttribute('[data-act="mole"]', "aria-pressed") === "true" && (await B.getAttribute("#txt", "placeholder")).includes("もぐって"));
  await B.fill("#txt", "もぐって書いた"); await B.click('[data-act="send"]'); await B.waitForFunction(() => document.getElementById("chat").hidden);
  const C = await device("C");
  check("モグルで書いても、古い話は上がらない（新しい話が先のまま）", await until(async () => { const d = await deckTopics(C); return d.length === 2 && d[0] === "新しい話"; }, 15000), JSON.stringify(await deckTopics(C)));
  check("モグルで書いた行は、話の中にはふつうに出る", await A.evaluate(() => Object.values(window.__aiueo.S().st).some(s => s.topic === "古い話" && s.lines.some(l => l.text === "もぐって書いた"))));
  await sleep(1100);
  await openTopic(A, "古い話");
  check("話を開き直すと、モグルは押されていない状態に戻る", await A.getAttribute('[data-act="mole"]', "aria-pressed") === "false");
  await A.fill("#txt", "ふつうに書いた"); await A.click('[data-act="send"]'); await A.waitForFunction(() => document.getElementById("chat").hidden);
  check("ふつうに書くと、古い話が上がる（いちばん先になる）", await until(async () => (await deckTopics(C))[0] === "古い話", 15000), JSON.stringify(await deckTopics(C)));
  check("非公開の話には、モグラのボタンは出ない（並びがないため）", await (async () => { await startNew(B); const v = await B.isVisible('[data-act="mole"]'); await B.click('[data-act="close"]'); return !v; })());
  if (NEW) {   // 最初のひとことにも「もぐる」（公開のときだけ）
    await startNew(B);
    const v0 = await B.isVisible('[data-act="mole"]');
    await B.click('[data-pub="1"]'); const v1 = await B.isVisible('[data-act="mole"]');
    await B.click('[data-pub="0"]'); const v2 = await B.isVisible('[data-act="mole"]');
    check("お題をたてる画面では、公開を選んだときだけ「もぐる」が出る", !v0 && v1 && !v2, [v0, v1, v2].join(","));
    await B.click('[data-pub="1"]'); await B.click('[data-act="mole"]');
    await B.fill("#tp", "もぐってたてた話"); await B.fill("#txt", "そっと置く"); await B.click('[data-act="send"]'); await B.waitForFunction(() => document.getElementById("chat").hidden);
    check("もぐってたてたお題は、ほかの人の並びで先頭に出ない（いちばん後ろ）", await until(async () => { const d = await deckTopics(C); return d.includes("もぐってたてた話") && d[d.length - 1] === "もぐってたてた話" && d[0] !== "もぐってたてた話"; }, 15000), JSON.stringify(await deckTopics(C)));
  }

  // ---- 同じ文の連投 ----
  await openTopic(C, "古い話");
  await C.fill("#txt", "ふつうに書いた"); await C.click('[data-act="send"]');
  check("直前の20行と同じ文は、送る前に止まる（知らせが出る）", await until(async () => /同じ文があります/.test(await C.textContent("#toast")), 3000) && !(await C.isHidden("#chat")));
  await C.fill("#txt", ""); await C.click('[data-act="close"]');
  // 改造した道具で、同じ文をむりやり書き込む（話のかぎは公開の話なのでだれでも持てる）
  const sid = await A.evaluate(() => Object.keys(window.__aiueo.S().st).find(k => window.__aiueo.S().st[k].topic === "古い話"));
  const forged = await C.evaluate(async ([sid, PUBT]) => {
    const s = window.__aiueo.S().st[sid], n = s.lines.length, prev = s.lines[n - 1].id, enc = new TextEncoder();
    const key = await Sig.sha(new Uint8Array([...enc.encode("aiueo/key"), ...Sig.unhex(s.K)]));
    const k = await crypto.subtle.importKey("raw", key, "AES-GCM", false, ["encrypt"]), iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(await crypto.subtle.encrypt({name: "AES-GCM", iv, additionalData: enc.encode(sid)}, k, enc.encode(JSON.stringify({t: "l", i: n, prev, text: "ふつうに　書いた", topic: s.topic}))));
    const b64 = u => btoa(String.fromCharCode(...u));
    return Sig.signEvent({kind: 4140, tags: [["s", sid], ["t", PUBT], ["k", s.K], ["c", s.cpk]], content: "1:" + b64(iv) + ":" + b64(ct)}, Sig.newKey());
  }, [sid, PUBT]);
  store.push(forged); for (const s of subs) if (match(s.f, forged)) try { s.ws.send(JSON.stringify(["EVENT", s.id, forged])); } catch (e) {}
  await sleep(1500);
  check("改造した道具で同じ文（空白だけ違う）を書き込んでも、どの端末でもつながらない", await A.evaluate(sid => window.__aiueo.S().st[sid].lines.slice(-1)[0].text === "ふつうに書いた", sid) && await B.evaluate(sid => { const s = window.__aiueo.S().st[sid]; return !s || s.lines.slice(-1)[0].text === "ふつうに書いた"; }, sid));
  const dbgB = async () => console.log("   [B]", await B.evaluate(sid => { const s = window.__aiueo.S().st[sid]; return JSON.stringify({pos: document.getElementById("pos").textContent, pool: window.__aiueo.pool().map(x => x.topic), lines: s && s.lines.length, cl: s && s.cl, ready: s && window.__aiueo.ready(s), orphan: s && s.orphan, marks: s && s.marks.slice(-3).map(m => [m.t, m.n, Math.floor(Date.now() / 1000) - m.at]), chat: !document.getElementById("chat").hidden}); }, sid));
  check("同じ文の行のあとにも、ふつうの続きが書ける", await (async () => { await openTopic(B, "古い話"); await B.fill("#txt", "ちがう文"); await B.click('[data-act="send"]'); const ok = await until(() => A.evaluate(sid => window.__aiueo.S().st[sid].lines.slice(-1)[0].text === "ちがう文", sid), 10000); if (!ok) await dbgB(); return ok; })());

  // テスト版だけの確かめ：見えない文字や記号でのすり抜け・リンク・モグルの文字・はじめての注意
  {   // 見えない文字・リンク・左右交互・ボタンなし・はじめての注意（本番とテスト版の両方で）
    const forge = async text => { const ev = await C.evaluate(async ([sid, PUBT, text]) => {
      const s = window.__aiueo.S().st[sid], n = s.lines.length, prev = s.lines[n - 1].id, enc = new TextEncoder();
      const key = await Sig.sha(new Uint8Array([...enc.encode("aiueo/key"), ...Sig.unhex(s.K)]));
      const k = await crypto.subtle.importKey("raw", key, "AES-GCM", false, ["encrypt"]), iv = crypto.getRandomValues(new Uint8Array(12));
      const ct = new Uint8Array(await crypto.subtle.encrypt({name: "AES-GCM", iv, additionalData: enc.encode(sid)}, k, enc.encode(JSON.stringify({t: "l", i: n, prev, text, topic: s.topic}))));
      const b64 = u => btoa(String.fromCharCode(...u));
      return Sig.signEvent({kind: 4140, tags: [["s", sid], ["t", PUBT], ["k", s.K], ["c", s.cpk]], content: "1:" + b64(iv) + ":" + b64(ct)}, Sig.newKey());
    }, [sid, PUBT, text]); store.push(ev); for (const s of subs) if (match(s.f, ev)) try { s.ws.send(JSON.stringify(["EVENT", s.id, ev])); } catch (e) {} await sleep(1500); };
    const last = () => A.evaluate(sid => window.__aiueo.S().st[sid].lines.slice(-1)[0].text, sid);
    await forge("ちが\u200bう\u200d文！！");
    check("見えない文字や記号を足して同じ文をすり抜けようとしても、つながらない", await last() === "ちがう文", await last());
    await forge("ＣＨＩＧＡＵ");
    await forge("chigau");
    check("全角と半角だけ違う同じ文も、つながらない", await last() === "ＣＨＩＧＡＵ", await last());
    await forge("😂");
    check("記号だけの短い行は、ふつうに書ける（ほかの記号だけの行と同じ扱いにしない）", await last() === "😂", await last());
    await forge("\u202eくまにせ\u202chttps://example.com/x");
    check("向きを入れ替える制御文字は取り除かれ、リンクは押せない文字として出る", await last() === "くまにせhttps://example.com/x" && await (async () => { await A.click(".list .row"); const ok = (await A.$$("#track a")).length === 0 && /example\.com/.test(await A.textContent("#track")); await A.click('[data-act="close"]'); return ok; })());
    await openTopic(B, "古い話");
    if (NEW) check("話の画面の書き込みに、時刻が出る（ふつうのチャットと同じ）", await B.$$eval("#track .msg", ms => ms.length > 0 && ms.every(m => /^\d{1,2}:\d\d$/.test((m.querySelector(".tm") || {}).textContent || ""))));
    if (NEW) check("最初の書き込みの前に日付が出る", await B.evaluate(() => { const d = document.querySelector("#track .day"); return !!d && /\d+月\d+日（.）/.test(d.textContent) && d.nextElementSibling.classList.contains("msg"); }));
    const sides = await B.$$eval("#track .msg", ms => ms.map(m => (m.classList.contains("r") ? "r" : "l") + (m.classList.contains("mine") ? "*" : "")));
    check("話の画面は、1行ごとに左右が入れ替わる", sides.every((x, i) => x[0] === (i % 2 ? "r" : "l")), sides.join(" "));
    check("自分の行は「あなた」と色で見分けられる", await B.$$eval("#track .msg.mine .who", w => w.length > 0 && w.every(x => x.textContent === "あなた")));
    await B.click('[data-act="mole"]');
    check("モグルは文字のボタンで、押すと「モグル中」になる", /^(モグル中|もぐり中)$/.test(await B.textContent('[data-act="mole"]')) && await B.getAttribute('[data-act="mole"]', "aria-pressed") === "true");
    await B.click('[data-act="mole"]'); await B.click('[data-act="close"]');
    // 「受ける」「送る」のボタンなしで成り立つか
    check("「受ける」「送る」の大きなボタンはない", (await B.$$("#home .btns, #home .big")).length === 0);
    await goTopic(B, "古い話");
    check("お題に「続きを書く ›」が添えてある", /続きを書く/.test(await B.textContent("#card")));
    await B.click("#card .go");
    check("お題を押すと、その話がそのまま開く", await until(() => B.evaluate(() => !document.getElementById("chat").hidden && /古い話/.test(document.getElementById("track").textContent))));
    await B.click('[data-act="close"]');
    await goTopic(B, "古い話");
    await B.$eval("#seek", el => { el.value = 0; el.dispatchEvent(new Event("input", {bubbles: true})); el.dispatchEvent(new Event("change", {bubbles: true})); }); await sleep(600);   // いちばん左から
    const p0 = await B.textContent("#pos");
    const tp = await B.$eval("#strip", el => { const r = el.getBoundingClientRect(); return {x: r.x + r.width / 2, y: r.y + r.height / 2}; });
    await B.mouse.move(tp.x, tp.y); await B.mouse.wheel(260, 0); await sleep(700);   // 横に滑らせる（タッチの指と同じく、ふつうの横スクロール）
    check("横に滑らせると、真ん中に来たお題に切り替わる（つまみの位置も追いつく）", (await B.textContent("#pos")) !== p0 && await (async () => { const v = Math.round(+(await B.$eval("#seek", el => el.value))), ps = await B.textContent("#pos"); return /新しく/.test(ps) ? v === +(await B.getAttribute("#seek", "max")) : v + 1 === +ps.split(" ")[0]; })(), p0 + " → " + await B.textContent("#pos"));
    await goTopic(B, "古い話");
    const vals = await B.evaluate(async () => { const out = []; document.querySelector('[data-act="next"]').click(); for (let k = 0; k < 14; k++) { await new Promise(r => setTimeout(r, 25)); out.push(+document.getElementById("seek").value); } return out; });
    check("お題が流れているあいだ、つまみも途中を通って連続して動く（カクカク飛ばない）", new Set(vals.map(v => v.toFixed(2))).size >= 4 && vals.some(v => Math.abs(v - Math.round(v)) > 0.05), vals.map(v => v.toFixed(2)).join(" "));
    const off = await B.$eval("#strip", el => { const c = document.getElementById("card"); return Math.abs(c.offsetLeft + c.offsetWidth / 2 - (el.scrollLeft + el.clientWidth / 2)); });
    check("止まると、いちばん近いお題が真ん中に寄る", off < 30, Math.round(off) + "px ずれ");
    check("滑らせたときは、話は開かない", await B.isHidden("#chat"));
    const nb = await B.evaluate(() => { const c = document.getElementById("card"), n = c.previousElementSibling && c.previousElementSibling.dataset.i ? c.previousElementSibling : c.nextElementSibling; return n ? n.dataset.i : null; });
    if (nb != null) { await B.click(`[data-i="${nb}"]`); await sleep(600); }
    check("隣のお題を押すと、そのお題が真ん中に来る（開きはしない）", nb != null && await B.isHidden("#chat") && await B.evaluate(i => document.getElementById("card") === document.querySelector("#strip").children[+i], nb));
    if (NEW) {   // プレーヤーの形（いまはテスト版だけ）
    check("お題の上に「＋ お題」の入力欄がいつも出ていて、「たてる」がその中にある（並びの最後には置かない）", await B.isVisible("#newtp") && /^＋ お題/.test(await B.getAttribute("#newtp", "placeholder")) && await B.evaluate(() => { const f = document.getElementById("tate").getBoundingClientRect(), b = document.querySelector("#tate .newt").getBoundingClientRect(); return b.left >= f.left && b.right <= f.right && b.top >= f.top && b.bottom <= f.bottom; }) && await B.evaluate(() => document.getElementById("tate").getBoundingClientRect().bottom <= document.getElementById("strip").getBoundingClientRect().top + 1) && !/新しく始める/.test(await B.textContent("#strip")));
    // さがす：「＋ お題（さがす・たてる）」に書くと、その言葉を含むお題だけが並ぶ
    check("入力欄の薄い字は「＋ お題（さがす・たてる）」", (await B.getAttribute("#newtp", "placeholder")) === "＋ お題（さがす・たてる）");
    const tts = () => B.evaluate(() => [...document.querySelectorAll("#strip .tile .tt")].map(x => x.textContent));
    const all = await tts(), pick = all.find(t => t.length >= 3 && all.filter(u => u.includes(t.slice(0, 3))).length < all.length);
    await B.fill("#newtp", pick.slice(0, 3)); await sleep(500);
    const got = await tts();
    check("書いた言葉を含むお題だけが並ぶ", got.length >= 1 && got.length < all.length && got.every(t => t.includes(pick.slice(0, 3))), all.length + "→" + got.length);
    await B.fill("#newtp", "ｚｚｚ　ない言葉"); await sleep(500);
    check("見つからないときは、そう出て「たてる」で始められると伝える", /見つかりません/.test(await B.textContent("#card")));
    await B.fill("#newtp", ""); await sleep(500);
    check("消すと、元の並びに戻る", (await tts()).length === all.length);
    check("さがした言葉は中継へ送らない", !wire.some(m => m.includes("ない言葉") || m.includes("ｚｚｚ")));
    await B.fill("#newtp", "トップで書いたお題"); await B.press("#newtp", "Enter");
    check("トップでお題を書いて改行すると、お題が入った状態で最初のひとことを書く画面になる", await until(() => B.isVisible("#tp")) && (await B.inputValue("#tp")) === "トップで書いたお題" && await B.evaluate(() => document.activeElement && document.activeElement.id === "txt") && (await B.inputValue("#newtp").catch(() => "")) === "");
    await B.click('[data-act="close"]');
    check("かかわった話は、お題・最新の時刻・最新の書き込み・#何レス目（または完成）", /かかわった話/.test(await B.textContent("#home")) && await B.evaluate(() => [...document.querySelectorAll(".list .row")].every(r => r.querySelector(".r1 b") && /^\d{1,2}:\d\d$|^\d+\/\d+$/.test(r.querySelector(".r1 .tm").textContent) && r.querySelector(".r2 .lt").textContent.length > 0 && (/#\d+$/.test(r.querySelector(".r2 .no") ? r.querySelector(".r2 .no").textContent : "") || r.querySelector(".fin")) && !r.querySelector(".pbar"))), await B.textContent(".list"));
    check("最新の書き込みが長いときは「…」で切れて、1行に収まる", await B.evaluate(() => [...document.querySelectorAll(".list .row .lt")].every(x => getComputedStyle(x).textOverflow === "ellipsis" && getComputedStyle(x).whiteSpace === "nowrap")));
    check("かくすはお題ごとに並べず、操作欄に1つだけ", (await B.$$('[data-act="hide"]')).length === 1 && (await B.$$('#seekrow [data-act="hide"]')).length === 1);
    check("戻す・飛ばすは、つまみの両端にある", await B.evaluate(() => { const r = s => document.querySelector(s).getBoundingClientRect(); const sk = r("#seek"), p = r('[data-act="prev"]'), n = r('[data-act="next"]'); return p.right <= sk.left + 2 && n.left >= sk.right - 2 && Math.abs(p.top + p.height / 2 - (sk.top + sk.height / 2)) < 6; }));
    check("「✕ かくす」は ←→ と同じ列の右端にあり、はみ出さない", await B.evaluate(() => { const r = s => document.querySelector(s).getBoundingClientRect(); const k = r(".kk3"), n = r('[data-act="next"]'), row = r("#seekrow"); return k.left >= n.right - 1 && Math.abs(k.top + k.height / 2 - (n.top + n.height / 2)) < 4 && k.right <= row.right + 1 && document.documentElement.scrollWidth <= innerWidth && /✕ かくす/.test(document.querySelector(".kk3").textContent); }));
    await goTopic(B, "古い話"); await sleep(500);
    check("お題が止まると、そのお題の中に話の行が出る（ほかの欄は増えない）", await until(async () => await B.isVisible("#card #pvin") && /名無しの/.test(await B.textContent("#card #pvin")), 5000) && (await B.$$("#pv")).length === 0);
    await B.click("#card #pvin");
    check("流れている行を押すと、その話が開く", await until(() => B.evaluate(() => !document.getElementById("chat").hidden && /古い話/.test(document.getElementById("track").textContent))));
    await B.click('[data-act="close"]');
    }

    await B.click('.newt[data-act="start"]');
    check("押すと新しく始める画面になる（はじめは非公開）", await until(() => B.isVisible("#tp")) && await B.getAttribute('[data-pub="0"]', "aria-checked") === "true");
    await B.click('[data-act="close"]');
    await goTopic(B, "古い話"); await B.keyboard.press("Enter");
    check("Enter キーでも、見ているお題が開く", await until(() => B.evaluate(() => !document.getElementById("chat").hidden)));
    await B.click('[data-act="close"]');
    // はじめての注意
    const ctxN = await b.newContext({viewport: {width: 390, height: 780}}); await ctxN.routeWebSocket(/.*/, relay);
    await ctxN.addInitScript(() => { window.AIUEO_TEST = {turn: 8, pturn: 6, ack: 3, fresh: 20, beat: 2, yield: 2, tick: 700, len: 30}; });
    const N = await ctxN.newPage(); N.on("pageerror", e => errs.push("N: " + e.message));
    await N.goto(U); await N.waitForFunction(() => window.__aiueo && window.__aiueo.net.up === 3);
    const ft = await N.textContent("#first");
    check("はじめて開くと、だれにでも注意が出る（消せない・個人情報・会う約束やお金・荒らし・リンク）", await N.isVisible("#first") && /だれにも消せません/.test(ft) && /住所・電話番号/.test(ft) && /会う約束/.test(ft) && /カクス|かくす/.test(ft) && /リンク/.test(ft));
    const nPk = await N.evaluate(() => window.__aiueo.herePk);
    await sleep(4500);
    check("注意を読むまでは、受け取る人として手を挙げない（話が手渡されない）", !(await A.evaluate(pk => window.__aiueo.here.has(pk), nPk)));
    await N.click('[data-act="first"]');
    check("「わかりました」で閉じ、手を挙げる", await N.isHidden("#first") && await until(() => A.evaluate(pk => window.__aiueo.here.has(pk), nPk), 6000));
    await sleep(400); await N.reload(); await N.waitForFunction(() => window.__aiueo && window.__aiueo.net.up === 3);
    check("2回目からは出ない", await N.isHidden("#first"));
    await N.click('[data-act="info"]');
    check("同じ注意は「しくみ」でいつでも読める", /気をつけること/.test(await N.textContent("#chat")) && /会う約束/.test(await N.textContent("#chat")));
    await N.screenshot({path: path.join(ROOT, "tests", "shots", "info-test.png")});
    await ctxN.close();
  }

  // ---- かくす ----
  const D = await device("D");
  await until(async () => (await deckTopics(D)).length >= 2);
  await goTopic(D, "新しい話");
  if (NEW) {   // テスト版：✕ かくす はお題の一番下。押すとぼかし、場所はそのまま。もう一度押すと見える
    check("操作欄の右端に「✕ かくす」がある（お題の中には重ねない）", await D.isVisible("#seekrow .kk3") && !(await D.$("#card [data-act=\"hide\"]")) && (await D.textContent(".kk3")) === "✕ かくす");
    const n0 = (await deckTopics(D)).length;
    const geo = () => D.evaluate(() => ["#seek", '[data-act="prev"]', '[data-act="next"]', ".kk3"].map(q => { const r = document.querySelector(q).getBoundingClientRect(); return [Math.round(r.left), Math.round(r.width)]; }).join());
    const g0 = await geo();
    await D.click('[data-act="hide"]');
    check("押しても、つまみの幅と ←→ の位置は変わらない", await until(async () => (await D.textContent(".kk3")) === "かくし中") && (await geo()) === g0, g0 + " / " + await geo());
    check("押すと「かくし中」になり、お題と中身がぼける（場所はそのまま、並びの数も同じ）", await until(async () => (await D.textContent(".kk3")) === "かくし中" && (await D.getAttribute(".kk3", "aria-pressed")) === "true" && await D.evaluate(() => document.getElementById("card").classList.contains("hid") && getComputedStyle(document.querySelector("#card .hd")).filter.includes("blur"))) && (await deckTopics(D)).length === n0);
    await D.click("#card .hd", {force: true}).catch(() => {}); await sleep(400);
    check("かくし中のお題は、押しても開かない", await D.isHidden("#chat"));
    check("ほかの人の画面は、ぼけない", await (async () => { await goTopic(C, "新しい話"); return !(await C.evaluate(() => document.getElementById("card").classList.contains("hid"))); })());
    await sleep(300); await D.reload(); await D.waitForFunction(() => window.__aiueo && window.__aiueo.net.up === 3); await sleep(1500);
    await goTopic(D, "新しい話");
    check("開き直しても、かくし中のまま", await D.evaluate(() => document.getElementById("card").classList.contains("hid")));
    await D.click('[data-act="hide"]');
    check("もう一度押すと見える（「かくす」に戻る）", await until(async () => !(await D.evaluate(() => document.getElementById("card").classList.contains("hid"))) && (await D.textContent(".kk3")) === "✕ かくす"));
  } else {
    check("お題のカードに「カクス」がある", await D.isVisible('[data-act="hide"]'));
    await D.click('[data-act="hide"]');
    check("カクスと、その話が自分の「受ける」から消える", await until(async () => !(await deckTopics(D)).includes("新しい話")) && /カクしました|かくしました/.test(await D.textContent("#toast")));
    check("ほかの人の画面には、そのまま出る", (await deckTopics(C)).includes("新しい話"));
    await sleep(300);   // しまい終わるのを待つ（押してすぐ閉じる場合を除く）
    await D.reload(); await D.waitForFunction(() => window.__aiueo && window.__aiueo.net.up === 3); await sleep(1500);
    await until(async () => (await deckTopics(D)).includes("古い話"), 15000);
    check("開き直しても、カクしたまま（ほかの話は出る）", !(await deckTopics(D)).includes("新しい話") && (await deckTopics(D)).includes("古い話"));
    await D.click('[data-act="info"]');
    check("「しくみ」に、カクした話の数と「すべて戻す」が出る", /(カク|かく)した話：1件/.test(await D.textContent("#chat")));
    await D.click('[data-act="unhide"]');
    check("「すべて戻す」で、また出る", await until(async () => (await deckTopics(D)).includes("新しい話")) && !/(カク|かく)した話：/.test(await D.textContent("#chat")));
    await D.click('[data-act="close"]');
  }
  // 非公開で受けていた話をかくすと、すぐ次の人へ回る
  const E = await device("E");
  await startNew(E); await E.fill("#tp", "非公開の話"); await E.fill("#txt", "だれか"); await E.click('[data-act="send"]');
  let holderP = null;
  await until(async () => { for (const p of [A, B, C, D]) if (await p.evaluate(() => window.__aiueo.pool().some(s => s.topic === "非公開の話"))) { holderP = p; return true; } return false; }, 20000);
  check("非公開の話が、だれかに手渡される", !!holderP, holderP && holderP.name);
  await goTopic(holderP, "非公開の話");
  await holderP.click('[data-act="hide"]');
  check("受けていた非公開の話をかくすと、返して、ほかの人へすぐ回る", await until(async () => { for (const p of [A, B, C, D]) if (p !== holderP && await p.evaluate(() => window.__aiueo.pool().some(s => s.topic === "非公開の話"))) return true; return false; }, 20000));
  if (!NEW) check("返した人には、もう回ってこない", await holderP.evaluate(() => !window.__aiueo.pool().some(s => s.topic === "非公開の話")));

  // 見た目
  fs.mkdirSync(path.join(ROOT, "tests", "shots"), {recursive: true});
  // 見た目の確かめ（「新しい話」を最後に書いたのは A なので、A の並びには出ない。書いていない C で開く）
  await goTopic(C, "新しい話"); await C.screenshot({path: path.join(ROOT, "tests", "shots", "home-kakusu.png")});
  await openTopic(C, "新しい話"); await C.screenshot({path: path.join(ROOT, "tests", "shots", "mole-off.png")});
  await C.click('[data-act="mole"]'); await sleep(400); await C.screenshot({path: path.join(ROOT, "tests", "shots", "mole-on.png")});
  check("本物の中継へは0本", realSockets === 0);
  check("画面のエラーがない", errs.length === 0); if (errs.length) console.log(errs.join("\n"));
  await b.close(); srv.close();
  console.log(bad ? "NG あり" : "すべて OK"); process.exitCode = bad ? 1 : 0;
})();
