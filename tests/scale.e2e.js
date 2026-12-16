// 長い話（999行）と、たくさんのお題で確かめる（本物の中継には何も送らない）。使い方: node tests/scale.e2e.js
// - 999行の公開の話を、分けて読み込めるか・どれくらいかかるか・1000行目を書いて完成するか
// - 端末にしまう大きさ、開き直しても残るか
// - お題が41あるとき、つまみ・矢印キーで送れるか
// - お題（最初の行）を、話を始めた人以外が書き換えられないか
const http = require("http"), fs = require("fs"), path = require("path"), {webcrypto} = require("crypto");
const {chromium} = require("playwright");
const Sig = require("../sig.js");
const ROOT = path.resolve(__dirname, "..");
let bad = 0; const check = (l, c, extra) => { if (!c) bad++; console.log((c ? "OK  " : "NG  ") + l + (extra ? "（" + extra + "）" : "")); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function startNew(p) { await p.evaluate(() => window.__aiueo.toNew && window.__aiueo.toNew()); await p.click('[data-act="start"]'); }   // テスト版は「新しく始める」がお題の並びのいちばん最後
async function until(fn, ms = 20000) { const t = Date.now(); while (Date.now() - t < ms) { try { if (await fn()) return true; } catch (e) {} await sleep(200); } return false; }

// ---- ページと同じ作り方で、話の記録を作る ----
const enc = new TextEncoder(), cat = (...a) => Buffer.concat(a.map(x => Buffer.from(x)));
const H = (label, ...p) => Sig.sha(new Uint8Array(cat(enc.encode("aiueo/" + label), ...p.map(x => typeof x === "string" ? enc.encode(x) : x))));
async function seal(key, obj, ad) {
  const k = await webcrypto.subtle.importKey("raw", key, "AES-GCM", false, ["encrypt"]), iv = webcrypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await webcrypto.subtle.encrypt({name: "AES-GCM", iv, additionalData: enc.encode(ad)}, k, enc.encode(JSON.stringify(obj))));
  return "1:" + Buffer.from(iv).toString("base64") + ":" + Buffer.from(ct).toString("base64");
}
async function makeStrand({topic, n, authors, t0, lineText}) {
  const K = webcrypto.getRandomValues(new Uint8Array(32)), keys = Array.from({length: authors}, () => Sig.newKey());
  const cpk = Sig.hex(Sig.pubkey(Sig.unhex(keys[0])));
  const sid = Sig.hex(await H("sid2", K, Sig.unhex(cpk))).slice(0, 32), key = await H("key", K), Kh = Sig.hex(K);
  const tags = [["s", sid], ["t", "aiueo-pub"], ["k", Kh], ["c", cpk]], evs = [];
  let prev = "";
  for (let i = 0; i < n; i++) {
    const sk = i === 0 ? keys[0] : keys[1 + (i % (authors - 1))];   // 同じ人が続けて書かない
    const ev = await Sig.signEvent({kind: 4140, tags, created_at: t0 + i, content: await seal(key, {t: "l", i, prev, text: lineText(i), topic}, sid)}, sk);
    evs.push(ev); prev = ev.id;
  }
  return {sid, K, Kh, key, tags, evs, cpk};
}

const store = [], subs = new Set(); let realSockets = 0, bReqs = 0;
const match = (f, e) => (!f.kinds || f.kinds.includes(e.kind)) && (!f.since || e.created_at >= f.since) && (f.until == null || e.created_at <= f.until) &&
  Object.keys(f).filter(k => k[0] === "#").every(k => (e.tags || []).some(t => t[0] === k.slice(1) && f[k].includes(t[1])));
function relay(ws) {
  if (!/^wss:\/\/(relay\.damus\.io|nos\.lol|relay\.primal\.net)\/?$/.test(ws.url())) realSockets++;
  ws.onMessage(m => { const d = JSON.parse(m);
    if (d[0] === "REQ") { if (d[1] === "b") bReqs++;
      for (const s of [...subs]) if (s.ws === ws && s.id === d[1]) subs.delete(s);
      for (const f of d.slice(2)) { for (const e of store.filter(e => match(f, e)).sort((a, b) => b.created_at - a.created_at).slice(0, Math.min(f.limit || 500, 500))) ws.send(JSON.stringify(["EVENT", d[1], e])); subs.add({ws, id: d[1], f}); }
      ws.send(JSON.stringify(["EOSE", d[1]])); }
    if (d[0] === "CLOSE") for (const s of [...subs]) if (s.ws === ws && s.id === d[1]) subs.delete(s);
    if (d[0] === "EVENT") { const e = d[1]; if (e.kind < 20000 && !store.some(x => x.id === e.id)) store.push(e); for (const s of subs) if (match(s.f, e)) try { s.ws.send(JSON.stringify(["EVENT", s.id, e])); } catch (x) {} ws.send(JSON.stringify(["OK", e.id, true, ""])); }
  });
}

(async () => {
  const t0 = Math.floor(Date.now() / 1000) - 4000;
  const long = "とても長い話のつづき。".repeat(27).slice(0, 300);
  console.log("記録を作っています…");
  const big = await makeStrand({topic: "長い長い話", n: 999, authors: 40, t0, lineText: i => i % 50 === 0 ? long : `${i + 1}行目のひとこと`});
  store.push(...big.evs);
  // 別の人が、もっと古い時刻で「最初の行」を書いて、お題を乗っ取ろうとする
  const evil = Sig.newKey();
  store.push(await Sig.signEvent({kind: 4140, tags: big.tags, created_at: t0 - 100, content: await seal(big.key, {t: "l", i: 0, prev: "", text: "乗っ取り", topic: "乗っ取ったお題"}, big.sid)}, evil));
  // ほかに短い公開の話を40個
  for (let j = 0; j < 40; j++) { const s = await makeStrand({topic: "短い話" + (j + 1), n: 1 + (j % 3), authors: 3, t0: t0 + 2000 + j * 10, lineText: i => "ひとこと" + i}); store.push(...s.evs); }
  console.log("記録", store.length, "件");

  const srv = http.createServer((q, r) => { const f = path.join(ROOT, q.url === "/" ? "index.html" : q.url.split("?")[0]); if (!f.startsWith(ROOT) || !fs.existsSync(f)) { r.writeHead(404); return r.end(); } r.writeHead(200, {"content-type": f.endsWith(".js") ? "text/javascript" : "text/html; charset=utf-8"}); r.end(fs.readFileSync(f)); }).listen(0);
  const U = "http://127.0.0.1:" + srv.address().port + "/";
  const b = await chromium.launch(), ctx = await b.newContext({viewport: {width: 390, height: 780}});
  await ctx.routeWebSocket(/.*/, relay);
  await ctx.addInitScript(() => { window.AIUEO_TEST = {tick: 700}; });   // 長さ（1000回）・読み込みの区切り（300件）は本番のまま
  const errs = [];
  const open = async () => { const p = await ctx.newPage(); p.on("pageerror", e => errs.push(e.message)); await p.goto(U); await p.waitForFunction(() => window.__aiueo && window.__aiueo.net.up === 3); if (await p.isVisible("#first")) await p.click('[data-act="first"]'); return p; };
  const p = await open();
  const pos = () => p.textContent("#pos"), card = () => p.textContent("#card");   // 真ん中のお題

  // お題がたくさんあるとき
  check("41のお題が届き、つまみに「1 / 41」と出る", await until(async () => /^1 \/ 41$/.test(await pos())), await pos());
  await p.keyboard.press("ArrowRight"); await p.keyboard.press("ArrowRight"); await p.keyboard.press("ArrowRight");
  check("→キーを続けて押すと、すぐ先へ進む（3回で4番目）", await until(async () => /^4 \/ 41$/.test(await pos()), 2000), await pos());
  await p.keyboard.press("ArrowLeft");
  check("←キーで戻る", await until(async () => /^3 \/ 41$/.test(await pos()), 2000));
  for (let i = 0; i < 8; i++) await p.click('[data-act="next"]');
  check("→ボタンをすばやく8回押しても、取りこぼさない（11番目）", await until(async () => /^11 \/ 41$/.test(await pos()), 2000), await pos());
  await p.$eval("#seek", el => { el.value = 29; el.dispatchEvent(new Event("input", {bubbles: true})); el.dispatchEvent(new Event("change", {bubbles: true})); });
  check("つまみを動かすと、そのお題がすぐ出る（30番目）", await until(async () => /^30 \/ 41$/.test(await pos()) && /公開・\d+\/1000/.test(await card()), 2000), await pos());
  // 長い話のカードを探す
  let found = false;
  for (let v = 0; v <= 40 && !found; v++) { await p.$eval("#seek", (el, v) => { el.value = v; el.dispatchEvent(new Event("input", {bubbles: true})); el.dispatchEvent(new Event("change", {bubbles: true})); }, v); await sleep(80); if (/長い長い話/.test(await card())) found = true; }
  check("長い話のカードが、乗っ取られていないお題で出る", found && !/乗っ取/.test(await card()), await card());
  const tf = Date.now();
  check("カードに 999/1000 と出る", await until(async () => /999\/1000/.test(await card()), 30000), await card());
  const rd = await until(() => p.evaluate(() => { const s = Object.values(window.__aiueo.S().st).find(s => s.topic === "長い長い話"); return s && s.lines.length === 999; }), 90000);
  check("カードに出たところで、先に読み込みが始まり、999行がつながる", rd, ((Date.now() - tf) / 1000).toFixed(1) + "秒");

  // 開いて、分けて読み込む
  const t1 = Date.now();
  await p.click('#card[data-act="recv"], button[data-act="recv"]');
  const loaded = await until(() => p.evaluate(() => document.querySelectorAll("#track .msg").length === 999 && !document.querySelector("#txt").placeholder.includes("読み込")), 90000);
  const secs = ((Date.now() - t1) / 1000).toFixed(1);
  check("999行を分けて読み込み、全部出る", loaded, secs + "秒・読み込みの依頼 " + bReqs + "回");
  check("読み込みは何回かに分けて頼んでいる（一度に全部ではない）", bReqs >= 4, bReqs + "回");
  check("最初の吹き出しは本物（乗っ取りの行ではない）", !/乗っ取/.test(await p.textContent("#track")) && /長い長い話/.test(await p.textContent("#track .topic")));
  check("26人目からの名前に数字がつく（名無しのあ2 など）", /名無しのあ2/.test(await p.textContent("#track")));
  check("300字の行がそのまま出る", await p.evaluate(l => [...document.querySelectorAll(".bb")].some(x => x.textContent === l), long));
  await p.fill("#txt", "あ".repeat(400));
  check("入力は300字までしか入らない", (await p.inputValue("#txt")).length === 300 && /300\/300/.test(await p.textContent("#cnt")));
  await p.fill("#txt", "1000行目、ここで完成"); await p.click('[data-act="send"]');
  check("1000行目を書くと完成し、関わった話に「完成」と出る", await until(async () => /完成/.test(await p.textContent(".list")) && /長い長い話/.test(await p.textContent(".list"))));
  check("長い話は「受ける」から消える", await p.evaluate(() => !window.__aiueo.pool().some(s => s.topic === "長い長い話")));
  const size = await p.evaluate(async () => { await window.__aiueo.saveNow(); return (await window.__aiueo.dump()).length; });
  check("端末にしまう大きさが小さい（1000行で 200,000 字以内の目安）", size < 200000, size.toLocaleString() + " 字");

  // 開き直す
  await p.reload(); await p.waitForFunction(() => window.__aiueo && window.__aiueo.net.up === 3);
  check("開き直しても完成した話が残る", await until(async () => /完成/.test(await p.textContent(".list"))));
  await p.click(".list .row");
  check("開くと1000の吹き出しと「1000回つながって、できあがりました」", await until(() => p.evaluate(() => document.querySelectorAll("#track .msg").length === 1000 && /1000回つながって/.test(document.getElementById("track").textContent)), 10000));
  check("自分の行（1000行目）は右側に出る", await p.evaluate(() => { const m = [...document.querySelectorAll("#track .msg")]; return m[999].classList.contains("mine") && m[999].textContent.includes("1000行目"); }));
  await p.$eval("#body", el => { el.scrollTop = 0; el.dispatchEvent(new Event("scroll")); });
  check("上へ戻ると「↓」ボタンが出て、押すといちばん下へ戻る", await until(() => p.isVisible("#jump"), 2000) && (await p.click("#jump"), await until(() => p.isHidden("#jump"), 2000)));
  // スマホくらいの遅さ（計算を4倍遅く）で、新しい端末が長い話を読み込む時間
  const big2 = await makeStrand({topic: "長い話その2", n: 999, authors: 40, t0: t0 - 3000, lineText: i => i % 50 === 0 ? long : `${i + 1}行目`}); store.push(...big2.evs);
  const ctx2 = await b.newContext({viewport: {width: 390, height: 780}}); await ctx2.routeWebSocket(/.*/, relay);
  await ctx2.addInitScript(() => { window.AIUEO_TEST = {tick: 700}; });
  const q = await ctx2.newPage(); q.on("pageerror", e => errs.push(e.message));
  const cdp = await ctx2.newCDPSession(q); await cdp.send("Emulation.setCPUThrottlingRate", {rate: 4});
  await q.goto(U); await q.waitForFunction(() => window.__aiueo && window.__aiueo.net.up === 3, null, {timeout: 30000}); if (await q.isVisible("#first")) await q.click('[data-act="first"]');
  const t1b = Date.now();
  check("遅い端末でも、さかのぼって探して、埋もれていたお題も届く（41）", await until(async () => /\/ 41/.test(await q.textContent("#pos")), 60000), ((Date.now() - t1b) / 1000).toFixed(1) + "秒");
  let v = 0; for (; v <= 45; v++) { await q.$eval("#seek", (el, v) => { el.value = v; el.dispatchEvent(new Event("input", {bubbles: true})); el.dispatchEvent(new Event("change", {bubbles: true})); }, v); await sleep(150); if (/長い話その2/.test(await q.textContent("#card"))) break; }
  const t2 = Date.now();
  const ok2 = await until(() => q.evaluate(() => { const s = Object.values(window.__aiueo.S().st).find(s => s.topic === "長い話その2"); return s && s.lines.length >= 999; }), 120000);
  check("遅い端末（計算4倍遅く）でも、1000行の話を読み込める", ok2, ((Date.now() - t2) / 1000).toFixed(1) + "秒");
  await q.click('[data-act="recv"]');
  const t3 = Date.now(); await until(() => q.evaluate(() => document.querySelectorAll(".msg").length >= 999), 30000);
  check("遅い端末でも、1000行の画面がすぐ出る", Date.now() - t3 < 5000, ((Date.now() - t3) / 1000).toFixed(1) + "秒");
  fs.mkdirSync(path.join(ROOT, "tests", "shots"), {recursive: true});
  await q.screenshot({path: path.join(ROOT, "tests", "shots", "chat-long.png")});
  await q.click(".back"); await sleep(400); await q.screenshot({path: path.join(ROOT, "tests", "shots", "home-many.png")});
  check("本物の中継へは0本", realSockets === 0);
  check("画面のエラーがない", errs.length === 0); if (errs.length) console.log(errs.join("\n"));
  await b.close(); srv.close();
  console.log(bad ? "NG あり" : "すべて OK"); process.exitCode = bad ? 1 : 0;
})();
