// 決まりで自動に見えなくなる仕組みを確かめる（本物の中継には何も送らない）。使い方: node tests/vote.e2e.js（P=test/ でテスト版）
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
  async function dev(name, idle) { const c = await b.newContext({viewport: {width: 390, height: 780}}); await c.routeWebSocket(/.*/, relay); await c.addInitScript(i => { window.AIUEO_TEST = {turn: 8, pturn: 1, ack: 3, fresh: 20, beat: 2, yield: 2, tick: 700, len: 30, idle: i}; }, idle || 7 * 86400); const p = await c.newPage(); p.name = name; p.on("pageerror", e => errs.push(name + ": " + e.message)); await p.goto(U); await p.waitForFunction(() => window.__aiueo && window.__aiueo.net.up === 3); if (await p.isVisible("#first")) await p.click('[data-act="first"]'); return p; }
  const go = async (p, t) => until(async () => { const max = +(await p.getAttribute("#seek", "max")); for (let v = 0; v <= max; v++) { await p.$eval("#seek", (el, v) => { el.value = v; el.dispatchEvent(new Event("input", {bubbles: true})); el.dispatchEvent(new Event("change", {bubbles: true})); }, v); await sleep(80); if (((await p.textContent("#card")) || "").includes(t)) return true; } return false; }, 20000);
  const inPool = (p, t) => p.evaluate(t => window.__aiueo.pool().some(s => s.topic === t), t);
  async function write(p, t, text) { await until(() => inPool(p, t), 20000); await go(p, t); await p.click("#card"); await until(() => p.evaluate(() => !document.getElementById("txt").placeholder.includes("読み込"))); await p.fill("#txt", text); await p.click('[data-act="send"]'); await p.waitForFunction(() => document.getElementById("chat").hidden); await sleep(1300); }
  const open = async (p, t) => { await p.click('[data-act="close"]').catch(() => {}); const rows = await p.$$(".list .row"); for (const r of rows) if ((await r.textContent()).includes(t)) { await r.click(); break; } await sleep(500); };
  async function longPress(p, text) { const bb = await p.evaluateHandle(t => { const l = Object.values(window.__aiueo.S().st).flatMap(s => s.lines).find(l => l.text === t); return l && document.querySelector('#track .bb[data-id="' + l.id + '"]'); }, text); const r = await bb.asElement().boundingBox(); await p.mouse.move(r.x + r.width / 2, r.y + r.height / 2); await p.mouse.down(); await sleep(750); await p.mouse.up(); await sleep(600); }
  const gone = (p, t) => p.evaluate(t => [...document.querySelectorAll("#track .bb")].some(x => x.classList.contains("gone")) && ![...document.querySelectorAll("#track .bb")].some(x => x.textContent === t), t);

  const [A, B, C, D, E] = await Promise.all(["A", "B", "C", "D", "E"].map(n => dev(n)));
  // A がお題をたて、B・C・D・E が順に書く（E の行を荒らしとする）
  await A.fill("#newtp", "みんなで決める話"); await A.click("#tate .newt"); await A.click('[data-pub="1"]'); await A.fill("#txt", "はじめ"); await A.click('[data-act="send"]'); await A.waitForFunction(() => document.getElementById("chat").hidden); await sleep(1300);
  await write(B, "みんなで決める話", "Bの行"); await write(C, "みんなで決める話", "Cの行"); await write(D, "みんなで決める話", "Dの行"); await write(E, "みんなで決める話", "荒らしの行");
  check("5人で5行つながる", await until(() => A.evaluate(() => Object.values(window.__aiueo.S().st).some(s => s.topic === "みんなで決める話" && s.lines.length === 5))));

  // 書いた本人・あとから来た人は票を入れられない
  await open(E, "みんなで決める話"); await longPress(E, "荒らしの行");
  const blurred = (p, t) => p.evaluate(t => { const l = Object.values(window.__aiueo.S().st).flatMap(s => s.lines).find(l => l.text === t); const b = l && document.querySelector('#track .bb[data-id="' + l.id + '"]'); return !!b && b.classList.contains("blur") && getComputedStyle(b).filter.includes("blur"); }, t);
  const myVote = (p, t) => p.evaluate(t => { const s = Object.values(window.__aiueo.S().st).find(s => s.lines.some(l => l.text === t)), l = s.lines.find(l => l.text === t); return Object.values((s.v || {})[l.id] || {}).filter(v => v[0]).length; }, t);
  check("長押しすると、その吹き出しがぼける", await blurred(E, "荒らしの行") && /ぼかしました/.test(await E.textContent("#toast")));
  check("自分の書き込みをぼかしても、票にはならない", (await myVote(E, "荒らしの行")) === 0);
  await longPress(E, "荒らしの行");
  check("もう一度長押しすると、もとに戻る", !(await blurred(E, "荒らしの行")) && /もとに戻しました/.test(await E.textContent("#toast")));
  await longPress(E, "Bの行"); await sleep(800);
  check("その書き込みより前から書いていない人がぼかしても、票にはならない", await blurred(E, "Bの行") && (await myVote(E, "Bの行")) === 0);
  await longPress(E, "Bの行");
  check("ぼかしは自分の画面だけ（ほかの人の画面はぼけない）", await (async () => { await open(A, "みんなで決める話"); return !(await blurred(A, "Bの行")); })());
  // B・C の2票では、まだ見える（3票以上が要る）
  for (const p of [B, C]) { await open(p, "みんなで決める話"); await longPress(p, "荒らしの行"); }
  check("前から書いていた参加者がぼかすと、票になる", await blurred(B, "荒らしの行") && await until(async () => (await myVote(A, "荒らしの行")) === 2, 8000));
  await sleep(1500); await open(A, "みんなで決める話");
  check("2票では、まだ見える", !(await gone(A, "荒らしの行")));
  await open(D, "みんなで決める話"); await longPress(D, "荒らしの行");
  check("3票（前から書いていた4人の過半数）で、全員の画面で見えなくなる", await until(async () => { for (const p of [A, B, C, D, E]) { await open(p, "みんなで決める話"); if (!(await gone(p, "荒らしの行"))) return false; } return true; }, 15000));
  const F = await dev("F"); await go(F, "みんなで決める話"); await F.click("#card"); await until(() => F.evaluate(() => document.querySelectorAll("#track .msg").length === 5));
  check("あとから開いた人の画面でも、見えなくなっている（どの端末も同じ決まりで数える）", await gone(F, "荒らしの行"));
  await F.click('[data-act="close"]');
  // 1票取り消すと、また見える
  await open(D, "みんなで決める話"); await longPress(D, "荒らしの行");
  check("ぼかしを戻すと票も取り消され（2票に戻り）、また見える", /もとに戻しました/.test(await D.textContent("#toast")) && await until(async () => { await open(A, "みんなで決める話"); return !(await gone(A, "荒らしの行")); }, 10000));
  // お題：参加者5人の3票以上かつ過半数で、並びから見えなくなる
  for (const p of [A, B, C, D, E]) await p.click('[data-act="close"]').catch(() => {});
  for (const p of [B, C]) { await go(p, "みんなで決める話"); await p.click('[data-act="hide"]'); await sleep(800); }
  await sleep(1500);
  check("お題の票が2つでは、ほかの人の並びに残る", await inPool(F, "みんなで決める話"));
  await go(D, "みんなで決める話"); await D.click('[data-act="hide"]');
  check("参加者の3票（5人の過半数）で、だれの並びからも見えなくなる", await until(async () => !(await inPool(F, "みんなで決める話")) && !(await inPool(A, "みんなで決める話")), 15000));
  // 動きのないお題は見えなくなる（試験では5秒）
  const G = await dev("G", 5), H = await dev("H", 5);
  await G.fill("#newtp", "だれも来ない話"); await G.click("#tate .newt"); await G.click('[data-pub="1"]'); await G.fill("#txt", "ひとり"); await G.click('[data-act="send"]'); await G.waitForFunction(() => document.getElementById("chat").hidden);
  check("たてたばかりのお題は、ほかの人の並びに出る", await until(() => inPool(H, "だれも来ない話"), 10000));
  check("動きのないまま決めた期間がたつと、並びから見えなくなる", await until(async () => !(await inPool(H, "だれも来ない話")), 15000));
  check("本物の中継へは0本", real === 0);
  check("画面のエラーがない", errs.length === 0, errs.join(" / "));
  await b.close(); srv.close(); console.log(bad ? "NG あり" : "すべて OK"); process.exitCode = bad ? 1 : 0;
})();
