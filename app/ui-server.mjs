/** Minimal static server for the built web UI (dist/). Dependency-free, GET/HEAD only, loopback by default. */
import fs from 'node:fs';import http from 'node:http';import path from 'node:path';import {fileURLToPath} from 'node:url';
const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
export const DEFAULT_UI_PORT=8780;
export const DEFAULT_DIST=path.join(ROOT,'dist');
const TYPES={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.json':'application/json; charset=utf-8','.svg':'image/svg+xml','.png':'image/png','.woff2':'font/woff2','.txt':'text/plain; charset=utf-8','.ico':'image/x-icon','.map':'application/json; charset=utf-8','.wasm':'application/wasm'};
// connect-src https: lets the app call any https RPC host; scripts stay same-origin only.
// 'unsafe-inline' is for style attributes only; wasm-unsafe-eval is for bundled WebAssembly, never for eval().
export const CONTENT_SECURITY_POLICY=["default-src 'self'","script-src 'self' 'wasm-unsafe-eval'","style-src 'self' 'unsafe-inline'","img-src 'self' data:","font-src 'self' data:","connect-src 'self' https: http://127.0.0.1:* http://localhost:*","worker-src 'self' blob:","object-src 'none'","base-uri 'none'","form-action 'none'","frame-ancestors 'none'"].join('; ');
function baseHeaders(){return {'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Content-Security-Policy':CONTENT_SECURITY_POLICY,'Cross-Origin-Opener-Policy':'same-origin'};}
function reply(res,status,text){res.writeHead(status,{...baseHeaders(),'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store'});res.end(text);}
/** Returns {status} on rejection or {file} (a real path inside root, or null for the index fallback). */
function resolveTarget(root,realRoot,rawTarget){
  if(typeof rawTarget!=='string'||!rawTarget.startsWith('/')||rawTarget.startsWith('//'))return {status:400};
  let pathname;try{pathname=new URL(rawTarget,'http://localhost').pathname;}catch{return {status:400};}
  let decoded;try{decoded=decodeURIComponent(pathname);}catch{return {status:400};}
  if(decoded.includes('\0')||decoded.includes('\\'))return {status:400};
  const segments=decoded.split('/').filter(Boolean);
  for(const s of segments){if(s==='..')return {status:400};if(s.startsWith('.'))return {status:403};}
  const target=segments.length?path.join(root,...segments):path.join(root,'index.html');
  let real;
  try{real=fs.realpathSync(target);}catch{
    // Unknown path: SPA fallback only when it does not look like a file name.
    return path.extname(segments.at(-1)??'')===''?{file:null}:{status:404};
  }
  if(real!==realRoot&&!real.startsWith(realRoot+path.sep))return {status:403};
  const stat=fs.statSync(real);
  if(stat.isDirectory()){const index=path.join(real,'index.html');try{const r=fs.realpathSync(index);if(r.startsWith(realRoot+path.sep)&&fs.statSync(r).isFile())return {file:r};}catch{}return {file:null};}
  return stat.isFile()?{file:real}:{status:404};
}
export function createUiServer({directory=DEFAULT_DIST,port=DEFAULT_UI_PORT,host}={}){
  const bindHost=host??(process.env.REALDEX_BIND_ALL==='1'?'0.0.0.0':'127.0.0.1');
  if(!Number.isInteger(Number(port))||Number(port)<0||Number(port)>65535)throw Error('UI_PORT_INVALID');
  const root=path.resolve(directory);let realRoot;
  try{realRoot=fs.realpathSync(root);if(!fs.statSync(path.join(realRoot,'index.html')).isFile())throw 0;}catch{throw Error('UI_DIST_MISSING');}
  const server=http.createServer((req,res)=>{
    try{
      if(req.method!=='GET'&&req.method!=='HEAD'){res.setHeader('Allow','GET, HEAD');return reply(res,405,'Method Not Allowed');}
      const hit=resolveTarget(root,realRoot,req.url);
      if(hit.status)return reply(res,hit.status,hit.status===404?'Not Found':hit.status===403?'Forbidden':'Bad Request');
      const file=hit.file??path.join(realRoot,'index.html');
      const stat=fs.statSync(file),ext=path.extname(file).toLowerCase();
      const headers={...baseHeaders(),'Content-Type':TYPES[ext]??'application/octet-stream','Content-Length':stat.size,
        'Cache-Control':path.basename(file)==='index.html'?'no-store':'public, max-age=3600'};
      res.writeHead(200,headers);
      if(req.method==='HEAD'){res.end();return;}
      const stream=fs.createReadStream(file);stream.on('error',()=>res.destroy());stream.pipe(res);
    }catch{if(!res.headersSent)reply(res,500,'Internal Server Error');else res.destroy();}
  });
  server.requestTimeout=15000;server.headersTimeout=10000;
  const listen=()=>new Promise((resolve,reject)=>{
    server.once('error',reject);
    server.listen(Number(port),bindHost,()=>{server.off('error',reject);const a=server.address();resolve({port:a.port,host:bindHost,url:`http://127.0.0.1:${a.port}/`});});
  });
  const close=()=>new Promise(resolve=>{if(!server.listening){resolve();return;}server.close(()=>resolve());server.closeAllConnections();});
  return {server,listen,close};
}
export function distBuilt(directory=DEFAULT_DIST){try{return fs.statSync(path.join(directory,'index.html')).isFile();}catch{return false;}}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const i=process.argv.indexOf('--ui-port'),port=i>0?Number(process.argv[i+1]):DEFAULT_UI_PORT;
  const ui=createUiServer({port});const info=await ui.listen();console.log('Web UI: '+info.url);
  const stop=()=>void ui.close().then(()=>process.exit(0));process.once('SIGINT',stop);process.once('SIGTERM',stop);
}
