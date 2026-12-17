// 同じ端末で2つの画面を開いても、書いた話が消えないことを確かめる。使い方: node tests/tabs.e2e.js
const http = require("http"), fs = require("fs"), path = require("path");
const {chromium} = require("playwright");
const ROOT = path.resolve(__dirname, "..");
let bad = 0; const check = (l, c) => { if (!c) bad++; console.log((c ? "OK  " : "NG  ") + l); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function startNew(p) { await p.evaluate(() => window.__aiueo.toNew && window.__aiueo.toNew()); await p.click('[data-act="start"]'); }   // テスト版は「新しく始める」がお題の並びのいちばん最後
async function until(fn, ms = 15000) { const t = Date.now(); while (Date.now() - t < ms) { try { if (await fn()) return true; } catch (e) {} await sleep(200); } return false; }
const store = [], subs = new Set();
const match = (f, e) => (!f.kinds || f.kinds.includes(e.kind)) && (!f.since || e.created_at >= f.since) && Object.keys(f).filter(k => k[0] === "#").every(k => (e.tags || []).some(t => t[0] === k.slice(1) && f[k].includes(t[1])));
function relay(ws) {
  ws.onMessage(m => { const d = JSON.parse(m);
    if (d[0] === "REQ") { for (const f of d.slice(2)) { for (const e of store.filter(e => match(f, e))) ws.send(JSON.stringify(["EVENT", d[1], e])); subs.add({ws, id: d[1], f}); } ws.send(JSON.stringify(["EOSE", d[1]])); }
    if (d[0] === "EVENT") { const e = d[1]; if (e.kind < 20000) store.push(e); for (const s of subs) if (match(s.f, e)) try { s.ws.send(JSON.stringify(["EVENT", s.id, e])); } catch (x) {} ws.send(JSON.stringify(["OK", e.id, true, ""])); }
  });
}
(async () => {
  const srv = http.createServer((q, r) => { if (q.url === "/prev.html" && process.env.PREV) { r.writeHead(200, {"content-type": "text/html; charset=utf-8"}); return r.end(fs.readFileSync(process.env.PREV)); } if (q.url === "/old.html" && process.env.OLD) { r.writeHead(200, {"content-type": "text/html; charset=utf-8"}); return r.end(fs.readFileSync(process.env.OLD)); } const f = path.join(ROOT, q.url === "/" ? "index.html" : q.url.split("?")[0]); if (!fs.existsSync(f)) { r.writeHead(404); return r.end(); } r.writeHead(200, {"content-type": f.endsWith(".js") ? "text/javascript" : "text/html; charset=utf-8"}); r.end(fs.readFileSync(f)); }).listen(0);
  const U = "http://127.0.0.1:" + srv.address().port + "/";
  const b = await chromium.launch(), ctx = await b.newContext({viewport: {width: 390, height: 780}});
  await ctx.routeWebSocket(/.*/, relay);
  await ctx.addInitScript(() => { window.AIUEO_TEST = {turn: 8, pturn: 6, ack: 3, fresh: 20, beat: 2, yield: 2, tick: 700, len: 10}; });
  const errs = [];
  const open = async () => { const p = await ctx.newPage(); p.on("pageerror", e => errs.push(e.message)); await p.goto(U); await p.waitForFunction(() => window.__aiueo && window.__aiueo.net.up === 3);; if (await p.isVisible("#first")) await p.click('[data-act="first"]'); return p; };
  const write = async (p, topic, pub) => { await startNew(p); if (pub) await p.click('[data-pub="1"]'); await p.fill("#tp", topic); await p.fill("#txt", "本文 " + topic); await p.click('[data-act="send"]'); await sleep(1500); };
  const list = p => p.textContent(".list");
  // 初めての端末で、2つの画面をほぼ同時に開く（かぎが2つできうる場面）
  const [t1, t2] = await Promise.all([open(), open()]);
  await write(t1, "一つめの画面の公開", true);
  await write(t2, "二つめの画面の公開", true);
  await write(t1, "一つめの画面の非公開", false);
  await sleep(1500);
  for (const [n, p] of [["一つめ", t1], ["二つめ", t2]]) { const l = await list(p); check(n + "の画面に、両方の画面で書いた3つの話が出る", /一つめの画面の公開/.test(l) && /二つめの画面の公開/.test(l) && /一つめの画面の非公開/.test(l)); }
  await t1.close(); await t2.close();
  const t3 = await open(); await sleep(1500); const l = await list(t3);
  check("開き直しても、3つとも残っている", /一つめの画面の公開/.test(l) && /二つめの画面の公開/.test(l) && /一つめの画面の非公開/.test(l));
  check("自分の話は「受ける」の束に出ない（自分の話と分かっている）", await t3.evaluate(() => window.__aiueo.pool().length === 0));
  // 前の版（端末の小さな保存場所）で書いた話が、新しい保存場所へ移るか
  if (process.env.OLD) {
    const c2 = await b.newContext({viewport: {width: 390, height: 780}}); await c2.routeWebSocket(/.*/, relay);
    await c2.addInitScript(() => { window.AIUEO_TEST = {turn: 8, pturn: 6, ack: 3, fresh: 20, beat: 2, yield: 2, tick: 700, len: 10}; });
    const o = await c2.newPage(); o.on("pageerror", e => errs.push("old: " + e.message));
    await o.goto(U + "old.html"); await o.waitForFunction(() => window.__aiueo && window.__aiueo.net.up === 3);
    await write(o, "前の版で書いた話", false);
    await o.evaluate(() => window.__aiueo.saveNow());
    const had = await o.evaluate(() => (localStorage.getItem("aiueo.v2") || "").length > 0);
    await o.goto(U); await o.waitForFunction(() => window.__aiueo && window.__aiueo.net.up === 3);
    check("前の版の話が、新しい保存場所に移って一覧に出る", had && await until(async () => /前の版で書いた話/.test(await list(o)), 5000));
    check("移したあと、前の保存場所は空になる", await o.evaluate(() => localStorage.getItem("aiueo.v2") === null));
    check("移した話は、自分の話と分かる（受けるに出ない）", await o.evaluate(() => !window.__aiueo.pool().some(s => s.topic === "前の版で書いた話")));
    await o.reload(); await o.waitForFunction(() => window.__aiueo && window.__aiueo.net.up === 3);
    check("開き直しても、移した話が残る", await until(async () => /前の版で書いた話/.test(await list(o)), 5000));
  }
  // ひとつ前の本番（大きな保存場所を使い始めた版）で書いた話が、新しい版でもそのまま読めるか
  if (process.env.PREV) {
    const c3 = await b.newContext({viewport: {width: 390, height: 780}}); await c3.routeWebSocket(/.*/, relay);
    await c3.addInitScript(() => { window.AIUEO_TEST = {turn: 8, pturn: 6, ack: 3, fresh: 20, beat: 2, yield: 2, tick: 700, len: 10}; });
    const v = await c3.newPage(); v.on("pageerror", e => errs.push("prev: " + e.message));
    await v.goto(U + "prev.html"); await v.waitForFunction(() => window.__aiueo && window.__aiueo.net.up === 3);
    if (await v.isVisible("#first")) await v.click('[data-act="first"]');
    await v.click('[data-act="start"]'); await v.fill("#tp", "ひとつ前の版の話"); await v.fill("#txt", "前の版で書いた"); await v.click('[data-act="send"]'); await sleep(1500);
    const nt = f => (fs.readFileSync(f, "utf8").match(/const NOTICE = (\d+)/) || [])[1];
    const renew = nt(process.env.PREV) !== nt(path.join(ROOT, "index.html"));   // 注意の中身を新しくしたときだけ、前に読んだ人にももう一度出す
    await v.evaluate(async renew => { const S = window.__aiueo.S(); S.hide = ["ab".repeat(16)]; await window.__aiueo.saveNow(); await new Promise(r => setTimeout(r, 300)); if (!renew) return;
      const db = await new Promise(ok => { const o = indexedDB.open("aiueo", 1); o.onsuccess = () => ok(o.result); });   // 注意を新しくする前に読んだことにする（保存されている読んだ時刻を古くする）
      await new Promise(ok => { const kv = db.transaction("kv", "readwrite").objectStore("kv"), g = kv.get("meta"); g.onsuccess = () => { const m = g.result || {}; m.seen = 1700000000000; kv.put(m, "meta").onsuccess = ok; }; }); db.close(); }, renew);
    await v.goto(U); await v.waitForFunction(() => window.__aiueo && window.__aiueo.net.up === 3);
    check(renew ? "ひとつ前の版から開くと、新しくなった注意が1回出る" : "注意が同じなら、前の版で読んだ人にはもう出ない", (await v.isVisible("#first")) === renew);
    check("前の版でカクした話の印も、新しい形で引き継ぐ", await v.evaluate(() => { const h = window.__aiueo.S().hide["ab".repeat(16)]; return Array.isArray(h) && h[0] === 1; }));
    if (await v.isVisible("#first")) await v.click('[data-act="first"]');
    check("ひとつ前の版で書いた話が、そのまま自分の話として一覧に出る", await until(async () => /ひとつ前の版の話/.test(await list(v)), 5000) && await v.evaluate(() => !window.__aiueo.pool().some(s => s.topic === "ひとつ前の版の話")));
    await v.click(".list .row");
    check("開くと、自分の行が「あなた」と出る", await until(() => v.evaluate(() => [...document.querySelectorAll("#track .msg.mine .who")].some(w => w.textContent === "あなた"))));
  }
  check("画面のエラーがない", errs.length === 0); if (errs.length) console.log(errs.join("\n"));
  await b.close(); srv.close();
  console.log(bad ? "NG あり" : "すべて OK"); process.exitCode = bad ? 1 : 0;
})();
