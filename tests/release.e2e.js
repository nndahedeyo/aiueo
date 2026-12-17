// 公開の話を開いて、書かずに戻ったら、すぐほかの人の並びに戻ることを確かめる（本物の中継には何も送らない）。使い方: node tests/vote.e2e.js（P=test/ でテスト版）
// 書き込み：その行より前から書いていた参加者（本人を除く）の3票以上かつ過半数 → 全員の画面で見えなくなる
// お題：参加者の3票以上かつ過半数 → お題の並びから見えなくなる。公開のお題は一定期間動きがなければ見えなくなる
const http = require("http"), fs = require("fs"), path = require("path");
const {chromium} = require("playwright");
const ROOT = path.resolve(__dirname, "..");
let bad = 0; const check = (l, c, x) => { if (!c) bad++; console.log((c ? "OK  " : "NG  ") + l + (x ? "（" + x + "）" : "")); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function until(fn, ms = 15000) { const t = Date.now(); while (Date.now() - t < ms) { try { if (await fn()) return true; } catch (e) {} await sleep(200); } return false; }
const store = [], subs = new Set(); let real = 0;
const match = (f, e) => (!f.kinds || f.kinds.includes(e.kind)) && (!f.since || e.created_at >= f.since) && (f.until == null || e.created_at <= f.until) && Object.keys(f).filter(k => k[0] === "#").every(k => (e.tags || []).some(t => t[0] === k.slice(1) && f[k].includes(t[1])));
function relay(ws) { if (!/^wss:\/\/(relay\.damus\.io|nos\.lol|relay\.primal\.net)\/?$/.test(ws.url())) real++; ws.onMessage(m => { const d = JSON.parse(m); if (d[0] === "REQ") { for (const s of [...subs]) if (s.ws === ws && s.id === d[1]) subs.delete(s); for (const f of d.slice(2)) { for (const e of store.filter(e => match(f, e)).sort((a, b) => b.created_at - a.created_at).slice(0, Math.min(f.limit || 500, 500))) ws.send(JSON.stringify(["EVENT", d[1], e])); subs.add({ws, id: d[1], f}); } ws.send(JSON.stringify(["EOSE", d[1]])); } if (d[0] === "CLOSE") for (const s of [...subs]) if (s.ws === ws && s.id === d[1]) subs.delete(s); if (d[0] === "EVENT") { const e = d[1]; if (e.kind < 20000 && !store.some(x => x.id === e.id)) store.push(e); for (const s of subs) if (match(s.f, e)) try { s.ws.send(JSON.stringify(["EVENT", s.id, e])); } catch (x) {} ws.send(JSON.stringify(["OK", e.id, true, ""])); } }); }
(async () => {
  const srv = http.createServer((q, r) => { const f = path.join(ROOT, q.url.split("?")[0].replace(/\/$/, "/index.html")); if (!fs.existsSync(f)) { r.writeHead(404); return r.end(); } r.writeHead(200, {"content-type": f.endsWith(".js") ? "text/javascript" : "text/html; charset=utf-8"}); r.end(fs.readFileSync(f)); }).listen(0);
  const U = "http://127.0.0.1:" + srv.address().port + "/" + (process.env.P || "");
  const b = await chromium.launch(), errs = [];
  async function dev(name, idle) { const c = await b.newContext({viewport: {width: 390, height: 780}}); await c.routeWebSocket(/.*/, relay); await c.addInitScript(i => { window.AIUEO_TEST = {turn: 8, pturn: 300, ack: 3, fresh: 20, beat: 2, yield: 2, tick: 700, len: 30, idle: i}; }, idle || 7 * 86400); const p = await c.newPage(); p.name = name; p.on("pageerror", e => errs.push(name + ": " + e.message)); await p.goto(U); await p.waitForFunction(() => window.__aiueo && window.__aiueo.net.up === 3); if (await p.isVisible("#first")) await p.click('[data-act="first"]'); return p; }
  const go = async (p, t) => until(async () => { const max = +(await p.getAttribute("#seek", "max")); for (let v = 0; v <= max; v++) { await p.$eval("#seek", (el, v) => { el.value = v; el.dispatchEvent(new Event("input", {bubbles: true})); el.dispatchEvent(new Event("change", {bubbles: true})); }, v); await sleep(80); if (((await p.textContent("#card")) || "").includes(t)) return true; } return false; }, 20000);
  const inPool = (p, t) => p.evaluate(t => window.__aiueo.pool().some(s => s.topic === t), t);
  async function write(p, t, text) { await until(() => inPool(p, t), 20000); await go(p, t); await p.click("#card"); await until(() => p.evaluate(() => !document.getElementById("txt").placeholder.includes("読み込"))); await p.fill("#txt", text); await p.click('[data-act="send"]'); await p.waitForFunction(() => document.getElementById("chat").hidden); await sleep(1300); }
  const open = async (p, t) => { await p.click('[data-act="close"]').catch(() => {}); const rows = await p.$$(".list .row"); for (const r of rows) if ((await r.textContent()).includes(t)) { await r.click(); break; } await sleep(500); };
  async function longPress(p, text) { const bb = await p.evaluateHandle(t => { const l = Object.values(window.__aiueo.S().st).flatMap(s => s.lines).find(l => l.text === t); return l && document.querySelector('#track .bb[data-id="' + l.id + '"]'); }, text); const r = await bb.asElement().boundingBox(); await p.mouse.move(r.x + r.width / 2, r.y + r.height / 2); await p.mouse.down(); await sleep(750); await p.mouse.up(); await sleep(600); }
  const gone = (p, t) => p.evaluate(t => [...document.querySelectorAll("#track .bb")].some(x => x.classList.contains("gone")) && ![...document.querySelectorAll("#track .bb")].some(x => x.textContent === t), t);

  const [A, B] = await Promise.all(["A", "B"].map(n => dev(n)));
  await A.fill("#newtp", "開いて戻る話"); await A.click("#tate .newt"); await A.click('[data-pub="1"]'); await A.fill("#txt", "はじめ"); await A.click('[data-act="send"]'); await A.waitForFunction(() => document.getElementById("chat").hidden);
  check("B の並びに出る", await until(() => inPool(B, "開いて戻る話"), 15000));
  const C = await dev("C");
  check("C の並びにも出る", await until(() => inPool(C, "開いて戻る話"), 15000));
  await go(B, "開いて戻る話"); await B.click("#card"); await B.waitForFunction(() => !document.getElementById("chat").hidden);
  check("B が開いて書いているあいだは、C の並びから外れる（同じ番を2人で書かない）", await until(async () => !(await inPool(C, "開いて戻る話")), 10000));
  await B.click('[data-act="close"]');
  check("B が書かずに戻ると、すぐ C の並びに戻る（5分待たない）", await until(() => inPool(C, "開いて戻る話"), 8000));
  await go(C, "開いて戻る話"); await C.click("#card"); await C.waitForFunction(() => !document.getElementById("chat").hidden);
  await until(() => C.evaluate(() => !document.getElementById("txt").placeholder.includes("読み込")));
  await C.fill("#txt", "C が続けた"); await C.click('[data-act="send"]'); await C.waitForFunction(() => document.getElementById("chat").hidden);
  check("そのあと C が続きを書ける", await until(() => A.evaluate(() => Object.values(window.__aiueo.S().st).some(s => s.topic === "開いて戻る話" && s.lines.slice(-1)[0].text === "C が続けた")), 10000));
  check("書いたあとは、B の並びにまた出る", await until(() => inPool(B, "開いて戻る話"), 10000));
  check("本物の中継へは0本", real === 0);
  check("画面のエラーがない", errs.length === 0, errs.join(" / "));
  await b.close(); srv.close(); console.log(bad ? "NG あり" : "すべて OK"); process.exitCode = bad ? 1 : 0;
})();
