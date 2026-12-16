// 本番とテスト版が混ざらないことを確かめる（本物の中継には何も送らない）。使い方: node tests/sep.e2e.js
const http=require("http"),fs=require("fs"),path=require("path");const {chromium}=require("playwright");const ROOT=path.resolve(__dirname,"..");
const store=[],subs=new Set();const match=(f,e)=>(!f.kinds||f.kinds.includes(e.kind))&&(!f.since||e.created_at>=f.since)&&(f.until==null||e.created_at<=f.until)&&Object.keys(f).filter(k=>k[0]==="#").every(k=>(e.tags||[]).some(t=>t[0]===k.slice(1)&&f[k].includes(t[1])));
function relay(ws){ws.onMessage(m=>{const d=JSON.parse(m);if(d[0]==="REQ"){for(const f of d.slice(2)){for(const e of store.filter(e=>match(f,e)).slice(-500))ws.send(JSON.stringify(["EVENT",d[1],e]));subs.add({ws,id:d[1],f});}ws.send(JSON.stringify(["EOSE",d[1]]));}if(d[0]==="EVENT"){const e=d[1];if(e.kind<20000)store.push(e);for(const s of subs)if(match(s.f,e))try{s.ws.send(JSON.stringify(["EVENT",s.id,e]))}catch(x){}ws.send(JSON.stringify(["OK",e.id,true,""]));}});}
(async()=>{const srv=http.createServer((q,r)=>{const f=path.join(ROOT,q.url.split("?")[0].replace(/\/$/,"/index.html"));if(!fs.existsSync(f)){r.writeHead(404);return r.end();}r.writeHead(200,{"content-type":f.endsWith(".js")?"text/javascript":"text/html; charset=utf-8"});r.end(fs.readFileSync(f));}).listen(0);
const U="http://127.0.0.1:"+srv.address().port+"/";const b=await chromium.launch();const ctx=await b.newContext();await ctx.routeWebSocket(/.*/,relay);
const prod=await ctx.newPage(),test=await ctx.newPage();await prod.goto(U);await test.goto(U+"test/");
for(const p of [prod,test]){await p.waitForFunction(()=>window.__aiueo&&window.__aiueo.net.up===3);if(await p.isVisible("#first"))await p.click('[data-act="first"]');}
const w=async(p,t)=>{await p.click('[data-act="start"]');await p.click('[data-pub="1"]');await p.fill("#tp",t);await p.fill("#txt","x");await p.click('[data-act="send"]');await p.waitForTimeout(1500);};
await w(prod,"本番の話");await w(test,"テスト版の話");await prod.waitForTimeout(2000);
const tp=async p=>p.evaluate(()=>window.__aiueo.pool().map(s=>s.topic).concat(Object.values(window.__aiueo.S().st).map(s=>s.topic)));
const a=await tp(prod),c=await tp(test);
console.log((!a.includes("テスト版の話")&&a.includes("本番の話")?"OK":"NG")+"  本番にはテスト版の話が混ざらない");
console.log((!c.includes("本番の話")&&c.includes("テスト版の話")?"OK":"NG")+"  テスト版には本番の話が混ざらない");
const dbs=await prod.evaluate(async()=>(await indexedDB.databases()).map(d=>d.name).sort().join(","));
console.log((dbs==="aiueo,aiueo-test"?"OK":"NG")+"  保存場所も別（"+dbs+"）");
console.log((await test.isVisible(".tb")&&!(await prod.isVisible(".tb"))&&await test.isVisible('[data-act="seed"]')&&!(await prod.isVisible('[data-act="seed"]'))?"OK":"NG")+"  テスト版にだけ「テスト版」の印と「試しの話を入れる」");
await b.close();srv.close();})();
