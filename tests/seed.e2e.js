// テスト版の「試しの話を入れる」を確かめる（本物の中継には何も送らない）。使い方: node tests/seed.e2e.js
const http=require("http"),fs=require("fs"),path=require("path");const {chromium}=require("playwright");const ROOT=path.resolve(__dirname,"..");
const store=[],subs=new Set();let real=0;const match=(f,e)=>(!f.kinds||f.kinds.includes(e.kind))&&(!f.since||e.created_at>=f.since)&&(f.until==null||e.created_at<=f.until)&&Object.keys(f).filter(k=>k[0]==="#").every(k=>(e.tags||[]).some(t=>t[0]===k.slice(1)&&f[k].includes(t[1])));
function relay(ws){if(!/^wss:\/\/(relay\.damus\.io|nos\.lol|relay\.primal\.net)\/?$/.test(ws.url()))real++;ws.onMessage(m=>{const d=JSON.parse(m);if(d[0]==="REQ"){for(const f of d.slice(2)){for(const e of store.filter(e=>match(f,e)).sort((a,b)=>b.created_at-a.created_at).slice(0,Math.min(f.limit||500,500)))ws.send(JSON.stringify(["EVENT",d[1],e]));subs.add({ws,id:d[1],f});}ws.send(JSON.stringify(["EOSE",d[1]]));}if(d[0]==="EVENT"){const e=d[1];if(e.kind<20000&&!store.some(x=>x.id===e.id))store.push(e);for(const s of subs)if(match(s.f,e))try{s.ws.send(JSON.stringify(["EVENT",s.id,e]))}catch(x){}ws.send(JSON.stringify(["OK",e.id,true,""]));}});}
const ok=(l,c,x)=>console.log((c?"OK  ":"NG  ")+l+(x?"（"+x+"）":""));const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn,ms=20000){const t=Date.now();while(Date.now()-t<ms){try{if(await fn())return true}catch(e){}await sleep(200)}return false}
(async()=>{const srv=http.createServer((q,r)=>{const f=path.join(ROOT,q.url.split("?")[0].replace(/\/$/,"/index.html"));if(!fs.existsSync(f)){r.writeHead(404);return r.end();}r.writeHead(200,{"content-type":f.endsWith(".js")?"text/javascript":"text/html; charset=utf-8"});r.end(fs.readFileSync(f));}).listen(0);
const U="http://127.0.0.1:"+srv.address().port+"/";const b=await chromium.launch();const errs=[];
const dev=async(path)=>{const c=await b.newContext({viewport:{width:390,height:780}});await c.routeWebSocket(/.*/,relay);const p=await c.newPage();p.on("pageerror",e=>errs.push(e.message));await p.goto(U+path);await p.waitForFunction(()=>window.__aiueo&&window.__aiueo.net.up===3);if(await p.isVisible("#first"))await p.click('[data-act="first"]');return p;};
const prod=await dev("");ok("本番には「試しの話を入れる」がない",!(await prod.isVisible('[data-act="seed"]')));
const A=await dev("test/");ok("テスト版のトップに「試しの話を入れる」がある",await A.isVisible('[data-act="seed"]'));
await A.click('[data-act="seed"]');
ok("押すと8つのお題が届き、「1 / 8」と出る",await until(async()=>/1 \/ 8/.test(await A.textContent("#pos"))),await A.textContent("#pos"));
ok("ボタンは「試しの話を入れました」になり、もう押せない",await A.isDisabled('[data-act="seed"]'));
ok("操作欄に「かくす」がある",await A.isVisible('[data-act="hide"]'));
await A.click('[data-act="recv"]');await until(()=>A.evaluate(()=>document.querySelectorAll(".msg").length>0));
ok("受けると話が読め、入力欄の左に「モグル」がある",await A.isVisible('[data-act="mole"]')&&/^(モグル|もぐる)$/.test(await A.textContent('[data-act="mole"]')),await A.textContent("#track"));
await A.click('[data-act="close"]');
const B=await dev("test/");ok("テスト版の別の端末にも届く（Aが開いて書かずに戻った話も、すぐ並びに戻るので8つ）",await until(async()=>/\/ 8/.test(await B.textContent("#pos"))),await B.textContent("#pos")+" "+await B.evaluate(()=>Object.keys(window.__aiueo.S().st).length));
ok("本番には届かない",await prod.evaluate(()=>window.__aiueo.pool().length===0));
ok("中継に送った記録は、テスト版の目印だけ",store.filter(e=>e.kind===4140).every(e=>e.tags.some(t=>t[0]==="t"&&t[1]==="aiueo-test-pub")),store.filter(e=>e.kind===4140).length+"件");
ok("本物の中継へは0本",real===0);ok("画面のエラーなし",errs.length===0,errs.join(" / "));
await b.close();srv.close();})();
