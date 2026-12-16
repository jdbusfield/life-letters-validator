import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import session from 'express-session';
import {AdminSessionStore,adminSessionOptions,createAdminAuthRouter,ADMIN_SESSION_COOKIE} from '../lib/adminSession.js';
import {db as trackerDb} from './helpers/admin-tracker-db.js';
import {trackerSnapshot} from '../lib/adminTracker.js';

const DAY=86400_000;
function database() {
 const tables=[];
 return {tables,fail:false,from(){
  const db=this, filters=[]; let action='read',value;
  return {select(){return this;},eq(k,v){filters.push(r=>k==='message'?JSON.stringify(r[k])===v:r[k]===v);return this;},
   insert(v){action='insert';value=v;return this;},update(v){action='update';value=v;return this;},maybeSingle(){return this;},
   then(resolve,reject){return Promise.resolve().then(()=>{
    if(db.fail)return {data:null,error:{code:'unavailable'}};
    if(action==='insert'){
     if(tables.some(r=>r.first_webhook_id===value.first_webhook_id))return {error:{code:'23505'}};
     tables.push(structuredClone(value));return {data:null,error:null};
    }
    const row=tables.find(r=>filters.every(f=>f(r)));
    if(action==='update'&&row)Object.assign(row,structuredClone(value));
    return {data:row?structuredClone(row):null,error:null};
   }).then(resolve,reject);}
  };
 }};
}
const invoke=(store,method,...args)=>new Promise((resolve,reject)=>store[method](...args,(e,v)=>e?reject(e):resolve(v)));
function fixture(){const db=database();let clock=Date.now();const env={SESSION_SECRET:'fixture-secret-with-enough-entropy-for-tests',ADMIN_PASSWORD:'fixture-admin-password',NODE_ENV:'test'};const store=new AdminSessionStore({db,getEnv:()=>env,now:()=>clock});return {db,env,store,advance:n=>clock+=n,value:()=>({isAdmin:true,authVersion:store.version(),cookie:{maxAge:30*DAY,httpOnly:true,sameSite:'lax'}})};}

test('admin sessions survive a new server instance and are stored without raw session IDs or passwords',async()=>{
 const f=fixture();await invoke(f.store,'set','private-session-id',f.value());
 const restarted=new AdminSessionStore({db:f.db,getEnv:()=>f.env});
 assert.equal((await invoke(restarted,'get','private-session-id')).isAdmin,true);
 const raw=JSON.stringify(f.db.tables);assert.ok(!raw.includes('private-session-id'));assert.ok(!raw.includes(f.env.ADMIN_PASSWORD));assert.equal(f.db.tables[0].test_order,true);assert.equal(f.db.tables[0].status,'sent');assert.equal(f.db.tables[0].customer_email,null);
 const tracker=trackerDb();tracker.tables.shopify_survey_emails.push(...f.db.tables);const snapshot=await trackerSnapshot(tracker);assert.equal(snapshot.issues.length,0);assert.equal(snapshot.sets.length,1);
});
test('activity renews the 30-day session, inactivity and password changes end access',async()=>{
 const f=fixture();await invoke(f.store,'set','active',f.value());f.advance(29*DAY);await invoke(f.store,'touch','active',f.value());f.advance(2*DAY);assert.equal((await invoke(f.store,'get','active')).isAdmin,true);
 f.env.ADMIN_PASSWORD='new fixture password';assert.equal(await invoke(f.store,'get','active'),null);f.env.ADMIN_PASSWORD='fixture-admin-password';
 f.advance(30*DAY);assert.equal(await invoke(f.store,'get','active'),null);
});
test('logout cannot be reversed by an in-flight save or touch, and storage failure fails closed',async()=>{
 const f=fixture(),value=f.value();await invoke(f.store,'destroy','never-created');assert.equal(f.db.tables.length,0);await invoke(f.store,'set','logout',value);await invoke(f.store,'destroy','logout');
 await invoke(f.store,'set','logout',value);await invoke(f.store,'touch','logout',value);assert.equal(await invoke(f.store,'get','logout'),null);
 f.db.fail=true;await assert.rejects(invoke(f.store,'get','logout'),{status:503});await assert.rejects(invoke(f.store,'set','another',value),{status:503});
});
async function serverFor(db,env){
 const options=adminSessionOptions({db,getEnv:()=>env}),app=express();app.set('trust proxy',1);app.use(express.json());app.use(session(options));app.use(createAdminAuthRouter({Router:express.Router,getEnv:()=>env,store:options.store}));
 app.get('/private', (req,res)=>req.session.isAdmin?res.json({ok:true}):res.status(401).json({error:'Unauthorized'}));
 app.use((err,req,res,next)=>res.status(err.status||503).json({error:'Sign-in unavailable'}));
 const server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));});
 return {server,base:'http://127.0.0.1:'+server.address().port,options};
}
const close=s=>new Promise(resolve=>s.close(resolve));
test('actual login saves before success, secure cookie survives restart, tampering is denied and logout revokes copied cookie',async()=>{
 const db=database(),env={SESSION_SECRET:'fixture-secret-for-cookie-tests',ADMIN_PASSWORD:'fixture-password',NODE_ENV:'production'};
 let a=await serverFor(db,env);let cookie;
 try{
  assert.equal(a.options.rolling,true);assert.equal(a.options.cookie.maxAge,30*DAY);
  let r=await fetch(a.base+'/api/admin/login',{method:'POST',headers:{'Content-Type':'application/json','X-Forwarded-Proto':'https'},body:JSON.stringify({password:env.ADMIN_PASSWORD})});
  assert.equal(r.status,200);const header=r.headers.get('set-cookie');assert.match(header,/HttpOnly/);assert.match(header,/Secure/);assert.match(header,/SameSite=Lax/);cookie=header.split(';')[0];assert.ok(cookie.startsWith(ADMIN_SESSION_COOKIE+'='));assert.ok(db.tables.some(r=>r.message.session?.isAdmin));
 }finally{await close(a.server);}
 a=await serverFor(db,env);
 try{
  const headers={cookie,'X-Forwarded-Proto':'https'};let r=await fetch(a.base+'/private',{headers});assert.equal(r.status,200);assert.ok(r.headers.get('set-cookie'));
  assert.equal((await fetch(a.base+'/private',{headers:{...headers,cookie:cookie+'tampered'}})).status,401);
  r=await fetch(a.base+'/api/admin/logout',{method:'POST',headers});assert.equal(r.status,200);assert.match(r.headers.get('set-cookie'),/1970/);
  assert.equal((await fetch(a.base+'/private',{headers})).status,401);
  assert.equal((await fetch(a.base+'/api/admin/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({password:'wrong'})})).status,401);
 }finally{await close(a.server);}
});
test('login never reports success when the session could not be stored',async()=>{
 const db=database(),env={SESSION_SECRET:'fixture-secret',ADMIN_PASSWORD:'fixture-password'};const a=await serverFor(db,env);db.fail=true;
 try{const r=await fetch(a.base+'/api/admin/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({password:env.ADMIN_PASSWORD})});assert.equal(r.status,503);}finally{await close(a.server);}
 assert.throws(()=>adminSessionOptions({db,getEnv:()=>({})}),/SESSION_SECRET/);
});
