// テスト版：お題が止まると中身がゆっくり縦に流れるか（本物の中継には何も送らない）。使い方: node tests/preview.e2e.js
const http = require("http"), fs = require("fs"), path = require("path"), {webcrypto} = require("crypto");
const {chromium} = require("playwright");
const Sig = require("../sig.js");
const ROOT = path.resolve(__dirname, "..");
let bad = 0; const check = (l, c, x) => { if (!c) bad++; console.log((c ? "OK  " : "NG  ") + l + (x ? "（" + x + "）" : "")); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function until(fn, ms = 15000) { const t = Date.now(); while (Date.now() - t < ms) { try { if (await fn()) return true; } catch (e) {} await sleep(200); } return false; }
const enc = new TextEncoder(), cat = (...a) => Buffer.concat(a.map(x => Buffer.from(x)));
const H = (label, ...p) => Sig.sha(new Uint8Array(cat(enc.encode("aiueo/" + label), ...p.map(x => typeof x === "string" ? enc.encode(x) : x))));
async function seal(key, obj, ad) { const k = await webcrypto.subtle.importKey("raw", key, "AES-GCM", false, ["encrypt"]), iv = webcrypto.getRandomValues(new Uint8Array(12)); const ct = new Uint8Array(await webcrypto.subtle.encrypt({name: "AES-GCM", iv, additionalData: enc.encode(ad)}, k, enc.encode(JSON.stringify(obj)))); return "1:" + Buffer.from(iv).toString("base64") + ":" + Buffer.from(ct).toString("base64"); }
async function strand(topic, n, t0, gap = 1) {
  const K = webcrypto.getRandomValues(new Uint8Array(32)), keys = [0, 1, 2, 3].map(() => Sig.newKey()), cpk = Sig.hex(Sig.pubkey(Sig.unhex(keys[0])));
  const sid = Sig.hex(await H("sid2", K, Sig.unhex(cpk))).slice(0, 32), key = await H("key", K), tags = [["s", sid], ["t", "aiueo-test-pub"], ["k", Sig.hex(K)], ["c", cpk]], out = [];
  let prev = ""; for (let i = 0; i < n; i++) { const ev = await Sig.signEvent({kind: 4140, tags, created_at: t0 + i * gap, content: await seal(key, {t: "l", i, prev, text: `${i + 1}行目のひとこと`, topic}, sid)}, i ? keys[1 + i % 3] : keys[0]); out.push(ev); prev = ev.id; }
  return out;
}
const store = [], subs = new Set();
const match = (f, e) => (!f.kinds || f.kinds.includes(e.kind)) && (!f.since || e.created_at >= f.since) && (f.until == null || e.created_at <= f.until) && Object.keys(f).filter(k => k[0] === "#").every(k => (e.tags || []).some(t => t[0] === k.slice(1) && f[k].includes(t[1])));
function relay(ws) { ws.onMessage(m => { const d = JSON.parse(m); if (d[0] === "REQ") { for (const f of d.slice(2)) { for (const e of store.filter(e => match(f, e)).sort((a, b) => b.created_at - a.created_at).slice(0, Math.min(f.limit || 500, 500))) ws.send(JSON.stringify(["EVENT", d[1], e])); subs.add({ws, id: d[1], f}); } ws.send(JSON.stringify(["EOSE", d[1]])); } if (d[0] === "EVENT") { const e = d[1]; if (e.kind < 20000 && !store.some(x => x.id === e.id)) store.push(e); for (const s of subs) if (match(s.f, e)) try { s.ws.send(JSON.stringify(["EVENT", s.id, e])); } catch (x) {} ws.send(JSON.stringify(["OK", e.id, true, ""])); } }); }
(async () => {
  const t0 = Math.floor(Date.now() / 1000) - 3000;
  store.push(...await strand("長めの話", 40, t0), ...await strand("短い話", 2, t0 + 100), ...await strand("120行の話", 120, t0 + 200));
  // 日付をまたぐ話（きのうの夜から今日へ）
  const day = (() => { const d = new Date(); d.setHours(0, 0, 0, 0); return Math.floor(d / 1000); })();
  store.push(...await strand("日付をまたぐ話", 4, day - 2, 1800));   // 0:00 の2秒前から30分おき
  const srv = http.createServer((q, r) => { const f = path.join(ROOT, q.url.split("?")[0].replace(/\/$/, "/index.html")); if (!fs.existsSync(f)) { r.writeHead(404); return r.end(); } r.writeHead(200, {"content-type": f.endsWith(".js") ? "text/javascript" : "text/html; charset=utf-8"}); r.end(fs.readFileSync(f)); }).listen(0);
  const U = "http://127.0.0.1:" + srv.address().port + "/" + (process.env.P === undefined ? "test/" : process.env.P);
  const b = await chromium.launch(), errs = [];
  async function dev(opts = {}) { const c = await b.newContext({viewport: {width: 390, height: 780}, reducedMotion: opts.calm ? "reduce" : "no-preference"}); await c.routeWebSocket(/.*/, relay); const p = await c.newPage(); p.on("pageerror", e => errs.push(e.message)); await p.goto(U); await p.waitForFunction(() => window.__aiueo && window.__aiueo.net.up === 3); if (await p.isVisible("#first")) await p.click('[data-act="first"]'); return p; }
  const go = async (p, t) => { await until(async () => { const max = +(await p.getAttribute("#seek", "max")); for (let v = 0; v <= max; v++) { await p.$eval("#seek", (el, v) => { el.value = v; el.dispatchEvent(new Event("input", {bubbles: true})); el.dispatchEvent(new Event("change", {bubbles: true})); }, v); await sleep(120); if ((await p.textContent("#card")).includes(t)) return true; } return false; }); };
  const A = await dev();
  await go(A, "長めの話");
  check("お題が止まると、中身が出る（読み込みが済むと40行）", await until(() => A.evaluate(() => document.querySelectorAll("#pvin .msg").length === 40), 15000));
  const y0 = await A.$eval("#pvin", el => el.scrollTop); await sleep(3000); const y1 = await A.$eval("#pvin", el => el.scrollTop);
  check("中身が、ゆっくり縦に流れる（3秒で40〜140pxほど）", y1 - y0 > 40 && y1 - y0 < 140, `${y0}→${y1}`);
  await A.dispatchEvent("#pvin", "pointerdown"); const z0 = await A.$eval("#pvin", el => el.scrollTop); await sleep(1200);
  check("指で触れると、流れが止まる", (await A.$eval("#pvin", el => el.scrollTop)) === z0);
  await go(A, "短い話"); await sleep(400);
  check("ほかのお題に止まると、その中身に変わり、上から始まる", await until(() => A.evaluate(() => /短い話/.test(document.getElementById("card").textContent) && document.querySelectorAll("#pvin .msg").length === 2 && document.getElementById("pvin").scrollTop === 0), 8000));
  await go(A, "120行の話");
  check("長い話は、新しい60行だけを流し、前は「開くと読めます」", await until(() => A.evaluate(() => document.querySelectorAll("#pvin .msg").length === 60 && /前の60行は、開くと読めます/.test(document.getElementById("pvin").textContent)), 15000));
  // すぐ流れる：止まってから流れ始めるまで
  await go(A, "長めの話"); await sleep(200);
  await A.$eval("#seek", el => { el.value = 0; el.dispatchEvent(new Event("input", {bubbles: true})); el.dispatchEvent(new Event("change", {bubbles: true})); });
  const tA = Date.now(); let moved = false;
  await go(A, "長めの話");
  const tStop = Date.now(); while (Date.now() - tStop < 3000) { if (await A.$eval("#pvin", el => el.scrollTop > 2)) { moved = true; break; } await sleep(50); }
  check("お題が止まってから、1秒以内に流れ始める", moved && Date.now() - tStop < 1000, (Date.now() - tStop) + "ミリ秒");
  // 日付をまたぐ話：話の画面で日付が2つ出る
  await go(A, "日付をまたぐ話"); await sleep(800);
  await A.click("#card"); await until(() => A.evaluate(() => document.querySelectorAll("#track .msg").length === 4));
  check("日付をまたぐと、そこに日付が出る（2つ）", await A.evaluate(() => document.querySelectorAll("#track .day").length === 2), await A.evaluate(() => [...document.querySelectorAll("#track .day")].map(d => d.textContent).join(" / ")));
  await A.click('[data-act="close"]');
  // 長押し
  const pos = async () => +(await A.textContent("#pos")).split(" ")[0];
  await A.$eval("#seek", el => { el.value = 0; el.dispatchEvent(new Event("input", {bubbles: true})); el.dispatchEvent(new Event("change", {bubbles: true})); }); await sleep(600);
  const nb = await A.$eval('[data-act="next"]', el => { const r = el.getBoundingClientRect(); return {x: r.x + r.width / 2, y: r.y + r.height / 2}; });
  await A.mouse.move(nb.x, nb.y); await A.mouse.down(); await sleep(900); await A.mouse.up(); await sleep(700);
  const p1 = await pos();
  check("→を長押しすると、押している間つづけて送る（離したあとの1回は数えない）", p1 >= 3, "1 → " + p1);
  const pb = await A.$eval('[data-act="prev"]', el => { const r = el.getBoundingClientRect(); return {x: r.x + r.width / 2, y: r.y + r.height / 2}; });
  await A.mouse.move(pb.x, pb.y); await A.mouse.down(); await sleep(900); await A.mouse.up(); await sleep(700);
  check("←を長押しすると、つづけて戻す", await pos() === 1, p1 + " → " + await pos());
  await A.click('[data-act="next"]'); await sleep(600);
  check("ふつうに押すと、1つだけ進む", await pos() === 2);
  const C = await dev({calm: true});
  await go(C, "長めの話"); await until(() => C.evaluate(() => document.querySelectorAll("#pvin .msg").length === 40), 15000);
  await sleep(2500);
  check("画面の動きを減らす設定の端末では、流さない（指で読める）", (await C.$eval("#pvin", el => el.scrollTop)) === 0);
  check("画面のエラーがない", errs.length === 0, errs.join(" / "));
  await A.screenshot({path: "/tmp/pv.png"});
  await b.close(); srv.close(); console.log(bad ? "NG あり" : "すべて OK"); process.exitCode = bad ? 1 : 0;
})();
