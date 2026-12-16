// 300人ほどが同時に開いているときを試す（本物の中継には何も送らない）。使い方: node tests/crowd.e2e.js（P=test/ でテスト版）
// 300人分の「開いています」が30秒ごとに3つの中継から届く状態を、時間を縮めて流し込み、覚えておく量が増え続けないこと・画面が動くことを確かめる
const http = require("http"), fs = require("fs"), path = require("path"), crypto = require("crypto");
const {chromium} = require("playwright");
const ROOT = path.resolve(__dirname, "..");
let bad = 0; const check = (l, c, x) => { if (!c) bad++; console.log((c ? "OK  " : "NG  ") + l + (x ? "（" + x + "）" : "")); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const socks = []; let real = 0;
(async () => {
  const srv = http.createServer((q, r) => { const f = path.join(ROOT, q.url.split("?")[0].replace(/\/$/, "/index.html")); if (!fs.existsSync(f)) { r.writeHead(404); return r.end(); } r.writeHead(200, {"content-type": f.endsWith(".js") ? "text/javascript" : "text/html; charset=utf-8"}); r.end(fs.readFileSync(f)); }).listen(0);
  const U = "http://127.0.0.1:" + srv.address().port + "/" + (process.env.P || ""), TAG = process.env.P ? "aiueo-test" : "aiueo";
  const b = await chromium.launch(), errs = [];
  const c = await b.newContext({viewport: {width: 390, height: 780}});
  await c.routeWebSocket(/.*/, ws => { if (!/^wss:\/\/(relay\.damus\.io|nos\.lol|relay\.primal\.net)\/?$/.test(ws.url())) real++; const me = {ws, here: null}; socks.push(me); ws.onMessage(m => { const d = JSON.parse(m); if (d[0] === "REQ") { if (d.slice(2).some(f => (f.kinds || []).includes(24140))) me.here = d[1]; ws.send(JSON.stringify(["EOSE", d[1]])); } if (d[0] === "EVENT") ws.send(JSON.stringify(["OK", d[1].id, true, ""])); }); });
  const p = await c.newPage(); p.on("pageerror", e => errs.push(e.message)); await p.goto(U);
  await p.waitForFunction(() => window.__aiueo && window.__aiueo.net.up === 3); if (await p.isVisible("#first")) await p.click('[data-act="first"]');
  await sleep(1000);
  const keys = Array.from({length: 300}, () => crypto.randomBytes(32).toString("hex"));
  const t0 = Date.now(); let sent = 0;
  for (let round = 0; round < 40; round++) {   // 40回分（本当なら20分）。1回ごとに300人 × 3つの中継
    const now = Math.floor(Date.now() / 1000);
    for (const pk of keys) { const ev = {id: crypto.randomBytes(32).toString("hex"), pubkey: pk, kind: 24140, created_at: now, tags: [["t", TAG]], content: "", sig: "0".repeat(128)}; for (const s of socks) if (s.here) { s.ws.send(JSON.stringify(["EVENT", s.here, ev])); sent++; } }
    await sleep(150);
  }
  const st = await p.evaluate(() => { const n = window.__aiueo.net; return {eph: n.eph.size + n.eph0.size, seen: n.seen.size}; });
  check("300人分の「開いています」（のべ" + sent + "通）を受けても、覚えておく量は一定以下", st.eph <= 6002, JSON.stringify(st));
  const t1 = Date.now(); await p.fill("#newtp", "人が多いときのお題"); await p.click("#tate .newt"); await p.waitForSelector("#chat:not([hidden])"); const dt = Date.now() - t1;
  check("そのあいだも、画面はすぐ動く（お題をたてる画面が開くまで " + dt + "ms）", dt < 1500);
  check("本物の中継へは0本", real === 0);
  check("画面のエラーがない", errs.length === 0, errs.join(" / "));
  await b.close(); srv.close(); console.log(bad ? "NG あり" : "すべて OK"); process.exitCode = bad ? 1 : 0;
})();
