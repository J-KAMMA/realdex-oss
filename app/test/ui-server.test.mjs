import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import http from 'node:http';
import {createUiServer,distBuilt} from '../ui-server.mjs';import {applicationOptions} from '../runtime.mjs';
function makeDist(){
  const base=fs.mkdtempSync(path.join(os.tmpdir(),'realdex-ui-test-')),dist=path.join(base,'dist');
  fs.mkdirSync(path.join(dist,'assets'),{recursive:true});
  fs.writeFileSync(path.join(dist,'index.html'),'<!doctype html><title>ui</title>');
  fs.writeFileSync(path.join(dist,'assets','app.js'),'export default 1;');
  fs.writeFileSync(path.join(dist,'.hidden'),'secret');
  fs.writeFileSync(path.join(base,'outside.txt'),'outside');
  return {base,dist};
}
/** Raw request so that "../" and absolute targets reach the server unnormalised. */
function raw(port,method,target){
  return new Promise((resolve,reject)=>{
    const req=http.request({host:'127.0.0.1',port,method,path:target},res=>{let body='';res.setEncoding('utf8');res.on('data',c=>body+=c);res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,body}));});
    req.on('error',reject);req.end();
  });
}
async function withServer(fn,{link=false}={}){
  const {base,dist}=makeDist();
  if(link){try{fs.symlinkSync(path.join(base,'outside.txt'),path.join(dist,'assets','link.txt'));}catch{}}
  const ui=createUiServer({directory:dist,port:0});const info=await ui.listen();
  try{await fn(info,{base,dist});}finally{await ui.close();fs.rmSync(base,{recursive:true,force:true});}
}
test('UI server binds loopback only and serves files with security headers',async()=>{
  const saved=process.env.REALDEX_BIND_ALL;delete process.env.REALDEX_BIND_ALL;
  try{await withServer(async(info,{dist})=>{
    assert.equal(info.host,'127.0.0.1');
    const r=await raw(info.port,'GET','/assets/app.js');assert.equal(r.status,200);assert.match(r.headers['content-type'],/javascript/);assert.equal(r.body,'export default 1;');
    const h=await raw(info.port,'GET','/');assert.equal(h.status,200);assert.equal(h.headers['cache-control'],'no-store');assert.equal(h.headers['x-content-type-options'],'nosniff');assert.equal(h.headers['referrer-policy'],'no-referrer');
    const csp=h.headers['content-security-policy'];assert.match(csp,/script-src 'self'/);assert.match(csp,/connect-src [^;]*https:/);assert.match(csp,/frame-ancestors 'none'/);assert.ok(!/script-src[^;]*https:/.test(csp));
    assert.equal((await raw(info.port,'HEAD','/')).body,'');
    assert.ok(distBuilt(dist));
  });}finally{if(saved!==undefined)process.env.REALDEX_BIND_ALL=saved;}
});
test('UI server rejects traversal, encoded traversal, absolute targets and dotfiles',async()=>{
  await withServer(async(info)=>{
    for(const target of ['/../outside.txt','/assets/../../outside.txt','/%2e%2e/outside.txt','/%2E%2E%2Foutside.txt','/assets/%2e%2e/%2e%2e/outside.txt','/..%5coutside.txt','//etc/passwd','http://127.0.0.1/../outside.txt','/%00']){
      const r=await raw(info.port,'GET',target);assert.ok([400,403,404].includes(r.status),target+' -> '+r.status);assert.ok(!r.body.includes('outside'),target);
    }
    assert.equal((await raw(info.port,'GET','/.hidden')).status,403);
    assert.equal((await raw(info.port,'GET','/assets/%2ehidden')).status,403);
  });
});
test('UI server refuses symlinks that escape dist',async()=>{
  await withServer(async(info,{dist})=>{
    assert.ok(fs.lstatSync(path.join(dist,'assets','link.txt')).isSymbolicLink());
    const r=await raw(info.port,'GET','/assets/link.txt');assert.equal(r.status,403);assert.ok(!r.body.includes('outside'));
  },{link:true});
});
test('UI server falls back to index.html for app routes, 404s missing files, 405s other methods',async()=>{
  await withServer(async(info)=>{
    const spa=await raw(info.port,'GET','/swap/ethereum');assert.equal(spa.status,200);assert.match(spa.body,/<title>ui<\/title>/);
    assert.equal((await raw(info.port,'GET','/assets/missing.js')).status,404);
    for(const method of ['POST','PUT','DELETE']){const r=await raw(info.port,method,'/');assert.equal(r.status,405);assert.equal(r.headers.allow,'GET, HEAD');}
  });
});
test('UI server refuses a missing dist and bad ports; options validate the UI port',()=>{
  const empty=fs.mkdtempSync(path.join(os.tmpdir(),'realdex-ui-empty-'));
  try{
    assert.throws(()=>createUiServer({directory:path.join(empty,'nope')}),/UI_DIST_MISSING/);
    assert.throws(()=>createUiServer({directory:empty}),/UI_DIST_MISSING/);
    assert.equal(distBuilt(empty),false);
  }finally{fs.rmSync(empty,{recursive:true,force:true});}
  assert.equal(applicationOptions().uiPort,8780);assert.equal(applicationOptions().ui,true);
  assert.equal(applicationOptions({ui:false}).ui,false);
  assert.throws(()=>applicationOptions({uiPort:8787}),/PORT_CONFLICT/);
  assert.throws(()=>applicationOptions({uiPort:80}),/PORT_INVALID/);
  assert.throws(()=>applicationOptions({ui:'no'}),/OPTION_INVALID/);
});
