import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {gzipSync} from 'node:zlib';
const types = {'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.json':'application/json','.css':'text/css; charset=utf-8','.txt':'text/plain; charset=utf-8','.svg':'image/svg+xml','.png':'image/png','.jpg':'image/jpeg','.woff2':'font/woff2'};
const assets = {};
for (const name of fs.readdirSync('web',{recursive:true}).sort()) {
  const local = path.join('web',name);
  if (!fs.statSync(local).isFile()) continue;
  const type = types[path.extname(name)];
  assert(type && !name.includes('..') && !name.startsWith('.'));
  const bytes = fs.readFileSync(local);
  const zipped = bytes.length > 1500 && /^(text|application)|svg/.test(type);
  assets['/'+name.replaceAll('\\','/')] = [type,zipped,(zipped?gzipSync(bytes,{level:9}):bytes).toString('base64')];
}
const html = fs.readFileSync('web/index.html','utf8');
for (const [,file] of html.matchAll(/(?:src|href)="([^"]+\.(?:js|css|svg|json|png))"/g)) assert(assets['/'+file],file);
assert(!fs.readFileSync('web/account-session.js','utf8').includes('/api/account/'));
const feed = (file,fn)=>'const '+fn+'=(()=>{\n'+fs.readFileSync('feeds/'+file+'.mjs','utf8').replace(/^export /gm,'')+'\nreturn '+fn+';})();\n';
const data = fs.readFileSync('web/venues.js','utf8').split("if (typeof window")[0];
const script = 'const assets='+JSON.stringify(assets)+';\n'+data+
  feed('bus-positions','getBusPositions')+feed('live-stop-board','getLiveStopBoard')+
  feed('event-feed','getEvents')+feed('ratings-feed','getRatings')+fs.readFileSync('handler.js','utf8');
fs.mkdirSync('dist/server',{recursive:true});
fs.mkdirSync('dist/.openai',{recursive:true});
if (fs.existsSync('.openai/hosting.json')) fs.copyFileSync('.openai/hosting.json','dist/.openai/hosting.json');
fs.writeFileSync('dist/server/index.js',script);
const {default:worker}=await import('./dist/server/index.js');
for(const [url,code] of [['/',200],['/assets/map/dobrich.js',200],['/api/account/me',404],['/.private-data/accounts.sqlite',404],['/.env.local',404],['/feeds/bus-positions.mjs',404]]) {
  const res=await worker.fetch(new Request('https://localhost'+url));
  assert.equal(res.status,code,url);
  if(code===200)assert.deepEqual(Buffer.from(await res.arrayBuffer()),fs.readFileSync('web'+(url==='/'?'/index.html':url)));
}
console.log('Guest website ready:',Object.keys(assets).length,'assets, bytes:',Buffer.byteLength(script));
