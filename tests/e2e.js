// あいうえおチャットを、まねの中継で確かめる（本物の中継には何も送らない）。使い方: node tests/e2e.js
// 3〜4台の端末（別々のブラウザの箱）を開き、話を渡し、書き、10回で完成するまでを見る。
const http = require("http"), fs = require("fs"), path = require("path");
const {chromium} = require("playwright");
const ROOT = path.resolve(__dirname, "..");
const log = []; const check = (l, c) => { if (!c) process.exitCode = 1; log.push((c ? "OK  " : "NG  ") + l); console.log((c ? "OK  " : "NG  ") + l); };
const PUBT = process.env.P ? "aiueo-test-pub" : "aiueo-pub";
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function startNew(p) { await p.evaluate(() => window.__aiueo.toNew && window.__aiueo.toNew()); await p.click('[data-act="start"]'); }   // テスト版は「新しく始める」がお題の並びのいちばん最後
async function until(fn, ms = 15000) { const t = Date.now(); while (Date.now() - t < ms) { try { if (await fn()) return true; } catch (e) {} await sleep(200); } return false; }

// ---- まねの中継：残る種類はしまい、残らない種類（20000〜29999）は、いまつながっている人に流すだけ ----
const store = [], subs = new Set(); let down = false, realSockets = 0, sockets = 0;
const match = (f, e) => (!f.kinds || f.kinds.includes(e.kind)) && (!f.since || e.created_at >= f.since) && (f.until == null || e.created_at <= f.until) &&
  Object.keys(f).filter(k => k[0] === "#").every(k => (e.tags || []).some(t => t[0] === k.slice(1) && f[k].includes(t[1])));
async function relay(ws) {
  sockets++;
  if (!/^wss:\/\/(relay\.damus\.io|nos\.lol|relay\.primal\.net)\/?$/.test(ws.url())) realSockets++;
  if (down) { ws.close(); return; }
  const mine = new Set();
  ws.onMessage(m => { const d = JSON.parse(m);
    if (down) return;
    if (d[0] === "REQ") { for (const s of [...mine]) if (s.id === d[1]) { subs.delete(s); mine.delete(s); }
      for (const f of d.slice(2)) for (const e of store.filter(e => match(f, e)).sort((a, b) => b.created_at - a.created_at).slice(0, Math.min(f.limit || 500, 500))) ws.send(JSON.stringify(["EVENT", d[1], e]));
      ws.send(JSON.stringify(["EOSE", d[1]])); for (const f of d.slice(2)) { const s = {ws, id: d[1], f}; subs.add(s); mine.add(s); } }
    if (d[0] === "EVENT") { const e = d[1], eph = e.kind >= 20000 && e.kind < 30000;
      if (!eph && store.some(x => x.id === e.id)) { ws.send(JSON.stringify(["OK", e.id, true, "duplicate"])); return; }
      if (!eph) store.push(e);
      for (const s of subs) if (match(s.f, e)) { try { s.ws.send(JSON.stringify(["EVENT", s.id, e])); } catch (x) {} }
      ws.send(JSON.stringify(["OK", e.id, true, ""])); }
  });
  ws.onClose(() => { for (const s of mine) subs.delete(s); });
  relay.all.push({ws, mine});
}
relay.all = [];
function cut() { down = true; for (const r of relay.all) { for (const s of r.mine) subs.delete(s); try { r.ws.close(); } catch (e) {} } relay.all = []; }

(async () => {
  const srv = http.createServer((q, r) => { const f = path.join(ROOT, decodeURIComponent(q.url.split("?")[0]).replace(/\/$/, "/index.html")); if (!f.startsWith(ROOT) || !fs.existsSync(f)) { r.writeHead(404); return r.end(); } r.writeHead(200, {"content-type": f.endsWith(".js") ? "text/javascript" : "text/html; charset=utf-8"}); r.end(fs.readFileSync(f)); }).listen(0);
  const URL0 = "http://127.0.0.1:" + srv.address().port + "/" + (process.env.P || "");   // P=test/ でテスト版を試す
  const browser = await chromium.launch();
  const errs = [];
  async function device(name, opts = {}) {
    const ctx = await browser.newContext({viewport: {width: 390, height: 780}, colorScheme: opts.dark ? "dark" : "light"});
    await ctx.routeWebSocket(/.*/, relay);
    await ctx.addInitScript(() => { window.AIUEO_TEST = {turn: 8, pturn: 6, ack: 3, fresh: 20, beat: 2, yield: 2, tick: 700, len: 10}; });
    const p = await ctx.newPage(); p.name = name;
    p.on("pageerror", e => errs.push(name + ": " + e.message)); p.on("console", m => { if (m.type() === "error") errs.push(name + ": " + m.text()); });
    await p.goto(URL0); await p.waitForFunction(() => window.__aiueo && window.__aiueo.net.up === 3, null, {timeout: 10000});; if (await p.isVisible("#first")) await p.click('[data-act="first"]')
    p.ctx = ctx; return p;
  }
  const deckTopic = p => p.evaluate(() => { const c = document.getElementById("card"); return c ? c.textContent : "";   /* 「いまは届いていません」のカードには id がない */ });
  const canRecv = p => p.evaluate(() => (r => !!r && !r.disabled)(document.querySelector('#card[data-act="recv"], button[data-act="recv"]')));
  async function write(p, text) {
    await p.click('#card[data-act="recv"], button[data-act="recv"]'); await p.fill("#txt", text); await p.click('[data-act="send"]');
    await p.waitForFunction(() => document.getElementById("chat").hidden);
  }
  const lines = (p, topic) => p.evaluate(t => { const s = Object.values(window.__aiueo.S().st).find(s => s.topic === t); return s ? s.lines.map(l => l.text) : null; }, topic);

  const A = await device("A"), B = await device("B");
  check("3つの中継につながる（すべて試験の中のまね。本物の中継へは0本）", realSockets === 0 && sockets >= 6);
  check("最初の画面には長い説明がなく、「しくみ」ボタンがある", !/数分から数日/.test(await A.textContent("#home")) && await A.isVisible('[data-act="info"]'));
  await A.click('[data-act="info"]');
  check("「しくみ」に、公開・非公開と、非公開の遅れと、つながりの説明がまとまっている", /どちらもこの画面を開いているときだけ/.test(await A.textContent("#chat")) && /数分から数日/.test(await A.textContent("#chat")) && /公開：だれでも読めます/.test(await A.textContent("#chat")) && /つながっています/.test(await A.textContent("#chat")));
  await A.click('[data-act="close"]');
  check("最初は受ける話がない（押せない）", !(await canRecv(A)));
  check("話がなくても、お題のカードと←戻す・飛ばす→は残り、「いまは届いていません」と出る（ボタンは押せない）", await A.isVisible(".deckrow .topic") && /いまは届いていません/.test(await A.textContent(".deckrow")) && await A.isDisabled('[data-act="prev"]') && await A.isDisabled('[data-act="next"]'));

  // 1. A が新しく始める（はじめから非公開が選ばれている） → 開いている B に渡る
  await startNew(A);
  check("新しく始めるとき、はじめは非公開が選ばれている", await A.getAttribute('[data-pub="0"]', "aria-checked") === "true" && await A.getAttribute('[data-pub="1"]', "aria-checked") === "false"); await A.fill("#tp", "テストの話"); await A.fill("#txt", "はじめのひとこと"); await A.click('[data-act="send"]');
  check("A：書いたら関わった話に出る（1/10）", await until(async () => /テストの話/.test(await A.innerHTML(".list")) && /1\/10/.test(await A.innerHTML(".list"))));
  check("B：手渡されて、受けるの束にお題が出る", await until(async () => /テストの話/.test(await deckTopic(B)) && /1\/10/.test(await deckTopic(B)) && await canRecv(B)));
  check("A：次の人が書いていると表示される", await until(async () => /次の人が書いています/.test(await A.innerHTML(".list"))));
  const kl = () => store.filter(e => e.kind === 4140);
  check("中継に残る記録は、中身が閉じてある（本文もお題も読めない）", kl().length > 0 && kl().every(e => /^1:/.test(e.content) && !/はじめ|テスト/.test(JSON.stringify(e))));
  check("中継に残る記録の目印は、話の番号だけ（アプリ名や手渡し先は残らない）", kl().every(e => e.tags.length === 1 && e.tags[0][0] === "s"));
  check("手渡しと『開いています』は中継に残らない", store.every(e => e.kind < 20000));

  // 2. B が書く → A（最後に書いた人ではない）に渡る。交互に10回まで
  await B.click('#card[data-act="recv"], button[data-act="recv"]');
  check("B：話の画面に A の行が「名無しのあ」で出る", /名無しのあ/.test(await B.textContent("#chat")) && /はじめのひとこと/.test(await B.textContent("#chat")));
  await B.fill("#txt", "ふたつめ"); await B.click('[data-act="send"]'); await B.waitForFunction(() => document.getElementById("chat").hidden);
  check("B：書いたら関わった話に移る（2/10）", await until(async () => /2\/10/.test(await B.innerHTML(".list"))));
  check("A：最後に書いた人でなければ、また受けられる", await until(async () => /2\/10/.test(await deckTopic(A))));
  const C = await device("C");
  let turn = 3, stuck = false;
  while (turn <= 10 && !stuck) {
    let who = null;
    const ok = await until(async () => { for (const p of [A, B, C]) if (/テストの話/.test(await deckTopic(p)) && new RegExp(`${turn - 1}/10`).test(await deckTopic(p))) { who = p; return true; } return false; }, 20000);
    if (!ok) { stuck = true; break; }
    await write(who, turn + "番目（" + who.name + "）"); turn++;
  }
  check("3台で回して、10回つながる", !stuck);
  check("書いた3台すべてで「完成」になる", await until(async () => { for (const p of [A, B, C]) if (!/完成/.test(await p.textContent(".list"))) return false; return true; }));
  const la = await lines(A, "テストの話"), lb = await lines(B, "テストの話"), lc = await lines(C, "テストの話");
  check("3台とも同じ10行で、同じ順番", la && la.length === 10 && JSON.stringify(la) === JSON.stringify(lb) && JSON.stringify(lb) === JSON.stringify(lc));
  check("同じ人が続けて書いた行はない", await A.evaluate(() => { const s = Object.values(window.__aiueo.S().st).find(s => s.topic === "テストの話"); return s.lines.every((l, i) => !i || l.pk !== s.lines[i - 1].pk); }));
  await A.click(".list .row");
  check("完成した話を開くと、10の吹き出しと「できあがりました」", (await A.$$("#track .msg")).length === 10 && /できあがりました/.test(await A.textContent("#chat")));
  check("自分の行は、自分の色（「あなた」）で出る", await A.evaluate(() => { const s = Object.values(window.__aiueo.S().st).find(s => s.topic === "テストの話"); const mine = document.querySelectorAll("#track .msg.mine").length; const mineN = s.lines.filter(l => [...document.querySelectorAll("#track .msg.mine .bb")].some(b => b.dataset.id === l.id)).length; return mine >= 1 && mine === mineN && [...document.querySelectorAll("#track .msg.mine .who")].every(w => w.textContent === "あなた"); }));
  await A.click('[data-act="close"]');

  // 3. 前に関わった人のだれからでも渡し直せる：最後に書いた人も、受けた人もいなくなったとき
  await startNew(A); await A.fill("#tp", "渡し直しの話"); await A.fill("#txt", "1"); await A.click('[data-act="send"]');
  let first = null;
  await until(async () => { for (const p of [B, C]) if (/渡し直しの話/.test(await deckTopic(p))) { first = p; return true; } return false; });
  check("新しい話がだれかに渡る", !!first);
  await write(first, "2");
  const other = first === B ? C : B;
  let third = null;
  await until(async () => { for (const p of [A, other]) if (/渡し直しの話/.test(await deckTopic(p)) && /2\/10/.test(await deckTopic(p))) { third = p; return true; } return false; });
  check("2行目のあと、だれかが受ける", !!third);
  // 2行目を書いた人（最後に書いた人）を閉じる。受けた人は書かずにそのまま
  await first.ctx.close();
  const D = await device("D");
  // 受けた人が A なら、A は書いた人なので自分では渡し直さない（自分以外へ）。受けた人が other なら、A（1行目を書いた人）が渡し直す
  check("最後に書いた人がいなくても、30分（試験では8秒）たつと、前に書いた人の端末から別の人へ渡し直す", await until(async () => { for (const p of [D, A, other]) if (p !== third && /渡し直しの話/.test(await deckTopic(p)) && /2\/10/.test(await deckTopic(p))) return true; return false; }, 30000));

  // 4. つながっていないあいだに書いたものは、つながったら送られる
  cut();
  await until(() => A.evaluate(() => window.__aiueo.net.up === 0), 5000);
  await A.click('[data-act="info"]');
  check("つながっていないと、「しくみ」に「つながっていません」と出る", await until(async () => /つながっていません/.test(await A.textContent("#chat"))));
  await A.click('[data-act="close"]');
  const before = kl().length;
  await startNew(A); await A.fill("#tp", "切れていた話"); await A.fill("#txt", "あとで届く"); await A.click('[data-act="send"]');
  await sleep(500);
  check("切れているあいだは中継に届かず、端末に残る", kl().length === before && await A.evaluate(() => window.__aiueo.S().out.length > 0));
  down = false;
  check("つながり直すと送られ、端末の送り待ちが空になる", await until(async () => kl().length > before && await A.evaluate(() => window.__aiueo.S().out.length === 0 && window.__aiueo.net.up > 0), 40000));

  // 5. いたずら：お題に HTML を入れても、そのまま文字として出る。かぎのない記録は無視される
  const C2 = D;
  await startNew(C2); await C2.fill("#tp", "<img src=x onerror=alert(1)>"); await C2.fill("#txt", "<b>太字?</b>"); await C2.click('[data-act="send"]');
  await until(async () => /onerror/.test(await C2.textContent(".list")));
  check("HTML は文字として出る（実行されない）", (await C2.$$(".list img")).length === 0 && /<img src=x/.test(await C2.textContent(".list")));
  const sid = await C2.evaluate(() => Object.keys(window.__aiueo.S().st).find(k => window.__aiueo.S().st[k].topic.startsWith("<img")));
  const fake = await C2.evaluate(async sid => { const sk = Sig.newKey(); return Sig.signEvent({kind: 4140, tags: [["s", sid]], content: "1:AAAAAAAAAAAAAAAA:AAAA"}, sk); }, sid);
  for (const s of subs) if (match(s.f, fake)) { try { s.ws.send(JSON.stringify(["EVENT", s.id, fake])); } catch (e) {} }
  await sleep(800);
  check("話のかぎを持たない人の記録は、話に入らない", await C2.evaluate(sid => window.__aiueo.S().st[sid].lines.length === 1, sid));

  // 6. 見た目：明るい・暗い、ホームと話の画面
  const shots = path.join(ROOT, "tests", "shots"); fs.mkdirSync(shots, {recursive: true});
  await A.screenshot({path: path.join(shots, "home-light.png")});
  await A.click(".list .row:last-child"); await A.screenshot({path: path.join(shots, "chat-light.png")}); await A.click('[data-act="close"]');
  const E = await device("E", {dark: true});
  await E.evaluate(() => document.documentElement.removeAttribute("data-theme"));
  await E.screenshot({path: path.join(shots, "home-dark.png")});
  check("横にはみ出さない（390px）", await A.evaluate(() => document.documentElement.scrollWidth <= 390) && await E.evaluate(() => document.documentElement.scrollWidth <= 390));

  // 7. 公開の話：書いた人が閉じていても、あとから開いた人がすぐ受けられる（掲示板のように）
  const P1 = await device("P1");
  await startNew(P1); await P1.click('[data-pub="1"]'); await P1.fill("#tp", "公開の話"); await P1.fill("#txt", "だれでもどうぞ"); await P1.click('[data-act="send"]');
  check("公開で書くと、関わった話に「公開」と出る", await until(async () => /公開・1\/10/.test(await P1.innerHTML(".list"))));
  const pubEv = () => store.filter(e => e.kind === 4140 && e.tags.some(t => t[0] === "t" && t[1] === PUBT));
  check("公開の話の記録には、かぎが見える形でついている（だれでも読める）", pubEv().length > 0 && pubEv().every(e => e.tags.some(t => t[0] === "k")));
  check("非公開の話の記録には、かぎはついていない", store.filter(e => e.kind === 4140 && !e.tags.some(t => t[1] === PUBT)).every(e => !e.tags.some(t => t[0] === "k")));
  await P1.ctx.close();
  const P2 = await device("P2"), P3 = await device("P3");
  check("書いた人が閉じたあとに開いた人も、すぐ受けられる", await until(async () => /公開の話/.test(await deckTopic(P2)) && /公開・1\/10/.test(await deckTopic(P2)), 8000));
  const goTo = async (p, topic) => { for (let i = 0; i < 40 && !new RegExp(topic).test(await deckTopic(p)); i++) { await p.click('[data-act="next"]'); await sleep(300); } };
  await goTo(P2, "公開の話"); await P2.click('[data-act="recv"]');
  check("P2 が開いているあいだ（5分・試験では6秒）は、ほかの人の束から外れる", await until(async () => { return !(await P3.evaluate(() => window.__aiueo.pool().some(s => s.topic === "公開の話"))); }, 5000));
  await P2.fill("#txt", "続けました"); await P2.click('[data-act="send"]'); await P2.waitForFunction(() => document.getElementById("chat").hidden);
  check("P2 が書くと、P3 の束に 2/10 で出る", await until(() => P3.evaluate(() => window.__aiueo.pool().some(s => s.topic === "公開の話" && s.lines.length === 2)), 10000));
  check("見ただけの公開の話は、端末にしまわない", await P3.evaluate(async () => { await window.__aiueo.saveNow(); return !/公開の話/.test(await window.__aiueo.dump()); }));
  check("書いた公開の話は、端末に残る", await P2.evaluate(async () => { await window.__aiueo.saveNow(); return /公開の話/.test(await window.__aiueo.dump()); }));
  check("本物の中継へは最後まで0本", realSockets === 0);
  check("画面のエラーがない", errs.length === 0); if (errs.length) console.log(errs.slice(0, 5).join("\n"));
  await browser.close(); srv.close();
  console.log(log.filter(l => l.startsWith("NG")).length ? "NG あり" : "すべて OK（" + log.length + "件）");
})();
