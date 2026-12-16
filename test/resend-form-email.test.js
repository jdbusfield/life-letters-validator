import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import {createResendFormRouter} from '../lib/resendFormEmail.js';
import {tokenForPurchasedSet} from '../lib/shopifyOrders.js';
import {hashToken} from '../lib/surveyData.js';
import {db} from './helpers/admin-tracker-db.js';
const config={enabled:true,shop:'test.myshopify.com',productIds:['77'],webhookSecret:'signing-key',linkSecret:'private-link-secret-at-least-thirty-two-characters',baseUrl:'https://forms.example.com',emailKey:'fake',emailFrom:'forms@example.com',replyTo:'help@example.com'};
function fixture(){const d=db(),job=d.tables.shopify_survey_emails[0],s=d.tables.surveys[0];job.customer_email='buyer@example.com';s.status='draft';s.expires_at='2099-01-01';s.access_token_hash=hashToken(tokenForPurchasedSet(config,'123','789',1));job.message.sets[0]={id:s.id,lineId:'789',unit:1,label:'Set 1'};const from=d.from;d.from=function(table){const q=from.call(this,table);q.in=(key,values)=>{q.filters.push(r=>values.includes(r[key]));return q;};return q;};return d;}
async function setup(d,send){const app=express().use(express.json()).use((req,res,next)=>{req.session={isAdmin:req.get('x-admin')==='yes'};next();}).use(createResendFormRouter({db:d,getConfig:()=>config,send}));const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));return {server,url:'http://127.0.0.1:'+server.address().port+'/api/admin/automation/'+d.tables.shopify_survey_emails[0].id+'/resend'};}
function request(url,extra={},email='buyer@example.com'){return fetch(url,{method:'POST',headers:{'content-type':'application/json','x-admin':'yes',...extra},body:JSON.stringify({expectedEmail:email})});}
const close=s=>new Promise(r=>s.close(r));
test('resends existing draft links to the saved recipient and preserves original delivery, reminders, and form data',async()=>{
 const d=fixture(),before=structuredClone(d.tables.surveys),job=d.tables.shopify_survey_emails[0];let sent=0;const a=await setup(d,async(j,links)=>{sent++;assert.equal(j.customer_email,'buyer@example.com');assert.match(j.id,/\/manual\//);assert.equal(links[0].link,'https://forms.example.com/#survey='+before[0].id+'&token='+tokenForPurchasedSet(config,'123','789',1));return 'provider-resend-id';});
 try{let r=await request(a.url);assert.equal(r.status,200);assert.equal((await r.json()).accepted,true);assert.equal(sent,1);assert.deepEqual(d.tables.surveys,before);assert.equal(job.status,'sent');assert.equal(job.message.reminders[2].providerId,'SECRET_PROVIDER');assert.equal(job.message.manualResend.providerId,'provider-resend-id');r=await request(a.url);assert.equal((await r.json()).alreadySent,true);assert.equal(sent,1);}finally{await close(a.server);}
});
test('rejects unauthenticated, cross-origin, changed recipient, cancelled orders and completed forms without sending',async()=>{
 const d=fixture();let sent=0;const a=await setup(d,async()=>{sent++;return 'never';});try{
 assert.equal((await request(a.url,{'x-admin':'no'})).status,401);assert.equal((await request(a.url,{origin:'https://evil.example'})).status,403);assert.equal((await request(a.url,{},'different@example.com')).status,409);
 d.tables.shopify_survey_emails[0].message.cancelledAt='2026-01-01';assert.equal((await request(a.url)).status,409);delete d.tables.shopify_survey_emails[0].message.cancelledAt;
 d.tables.surveys[0].status='submitted';assert.equal((await request(a.url)).status,409);assert.equal(sent,0);
 }finally{await close(a.server);}
});
test('revoked private links are never resent and uncertain provider retries reuse their idempotency identity',async()=>{
 const d=fixture();let ids=[];const a=await setup(d,async job=>{ids.push(job.id);if(ids.length===1)throw Object.assign(Error('timeout'),{code:'email_request_unconfirmed'});return 'retry-confirmed';});try{
 d.tables.surveys[0].revoked_at='2026-01-01';assert.equal((await request(a.url)).status,503);assert.equal(ids.length,0);d.tables.surveys[0].revoked_at=null;
 assert.equal((await request(a.url)).status,503);assert.equal((await request(a.url)).status,200);assert.equal(ids[0],ids[1]);assert.equal(d.tables.shopify_survey_emails[0].message.manualResend.status,'sent');
 }finally{await close(a.server);}
});
