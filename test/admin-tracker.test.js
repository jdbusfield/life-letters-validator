import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import {deriveSet,trackerSnapshot,editTracker,validateEdit,TRACKER_DOMAIN,createTrackerRouter,recordFirstPersonalizationSave,verifyTrackerStorage} from '../lib/adminTracker.js';
import {db,fixture} from './helpers/admin-tracker-db.js';
const sid='10000000-0000-4000-8000-000000000001',oid='20000000-0000-4000-8000-000000000001',jid='30000000-0000-4000-8000-000000000001';
const now='2026-12-08T18:00:00.000Z';
test('combined production stages derive from current records; stale PDFs and reopened forms never advance',()=>{
 const f=fixture(),survey=f.surveys[0],order=f.orders[0],pdf=f.pdf_jobs[0];
 assert.equal(deriveSet({survey:{...survey,status:'draft',draft:{letters:{}}},order}).stage,0);
 assert.equal(deriveSet({survey:{...survey,status:'draft'},order}).stage,1);
 assert.equal(deriveSet({survey,order:{...order,pdf_url:null}}).stage,2);
 assert.equal(deriveSet({survey,order,pdf}).stage,3);
 assert.equal(deriveSet({survey,order,pdf:{...pdf,state:'running'}}).stage,2);
 for(const [manualStage,stage] of [['canva',5],['print_ordered',5]])assert.equal(deriveSet({survey,order:{...order,status:'in_progress'},record:{manualStage,orderRevision:8}}).stage,stage);
 assert.equal(deriveSet({survey,order:{...order,status:'printed'}}).stage,6);
 assert.equal(deriveSet({survey,order:{...order,status:'shipped'}}).stage,7);
 assert.equal(deriveSet({survey,order:{...order,status:'in_progress'},record:{manualStage:'print_ordered',orderRevision:7}}).stage,3);
 assert.equal(deriveSet({survey:{...survey,status:'draft'},order:{...order,status:'printed'}}).canAdvance,false);
});
test('draft progress requires a photo and valid word; defaults count, missing photo does not',()=>{
 const survey={...fixture().surveys[0],status:'draft',draft:{letters:{A:{word:'apple',status:'valid'},B:{word:'ball',status:'valid',storagePath:'owned'},C:{isDefault:true}}}};
 assert.equal(deriveSet({survey}).progress,2);
});
test('snapshot has one row per set and excludes credentials, photo storage paths, and provider IDs',async()=>{
 const database=db();database.tables.surveys.push({...database.tables.surveys[0],id:'10000000-0000-4000-8000-000000000002',submitted_order_id:null,status:'draft',set_label:'Set 2'});
 const data=await trackerSnapshot(database);assert.equal(data.sets.length,2);assert.equal(data.sets[0].setCount,2);
 assert.equal(JSON.stringify(data).includes('SECRET'),false);assert.equal(JSON.stringify(data).includes('private:survey-pdfs'),false);
});
test('notes and Canva links persist separately without altering reminder ledger or customer draft',async()=>{
 const database=db(),paid=structuredClone(database.tables.shopify_survey_emails[0]),draft=structuredClone(database.tables.surveys[0]);
 let set=await editTracker(database,sid,{version:0,action:'note',note:'Pack carefully'});assert.equal(set.notes[0].text,'Pack carefully');
 set=await editTracker(database,sid,{version:1,action:'canva',url:'https://www.canva.com/design/EXAMPLE/edit'});assert.equal(set.canvaUrl,'https://www.canva.com/design/EXAMPLE/edit');
 assert.deepEqual(database.tables.shopify_survey_emails[0],paid);assert.deepEqual(database.tables.surveys[0],draft);
 const metadata=database.tables.shopify_survey_emails.find(r=>r.shopify_shop_domain===TRACKER_DOMAIN);assert.equal(metadata.status,'sent');assert.equal(metadata.test_order,true);assert.equal(metadata.customer_email,null);
 const reload=await trackerSnapshot(database);assert.equal(reload.sets[0].notes.length,1);
 await assert.rejects(editTracker(database,sid,{version:0,action:'note',note:'stale'}),e=>e.status===409);
});
test('one-click combined production updates preserve history and schedule retention only on shipment',async()=>{
 const database=db();let v=0;
 await assert.rejects(editTracker(database,sid,{version:v,action:'advance',stage:'printed'}),e=>e.status===409);
 for(const stage of ['print_ordered','printed','shipped']){
  const s=await editTracker(database,sid,{version:v++,action:'advance',stage,reviewed:true,carrier:'USPS Ground Advantage',tracking:'TEST-ONLY'});
  assert.equal(s.history.length,v);
 }
 const snapshot=await trackerSnapshot(database);assert.equal(snapshot.sets[0].stage,7);assert.equal(snapshot.sets[0].tracking,'TEST-ONLY');
 assert.equal(snapshot.sets[0].retention.deleteAfter,'2027-03-08T18:00:00.000Z');
 await editTracker(database,sid,{version:v,action:'shipment',carrier:'USPS',tracking:'UPDATED'});assert.equal(database.tables.survey_retention.length,1);
});
test('revision changes between review and production write are rejected by DB compare-and-swap',async()=>{
 const database=db();database.beforeOrderWrite=d=>{d.tables.orders[0].survey_revision=9;};
 await assert.rejects(editTracker(database,sid,{version:0,action:'advance',stage:'canva',reviewed:true}),e=>e.status===409);
 assert.equal(database.tables.orders[0].status,'submitted');
});
test('deleted, queued, and canceled sets cannot advance',async()=>{
 for(const type of ['deleted','running','canceled']){
  const database=db();if(type==='deleted')database.tables.surveys[0].personalization_deleted_at=now;
  if(type==='running')database.tables.pdf_jobs[0].state='running';
  if(type==='canceled')database.tables.shopify_survey_emails[0].message.cancelledAt=now;
  await assert.rejects(editTracker(database,sid,{version:0,action:'advance',stage:'canva',reviewed:true}),e=>[409,410].includes(e.status));
 }
});
test('Canva links reject scripts, other hosts, and userinfo URLs',()=>{
 for(const url of ['javascript:alert(1)','https://canva.com.evil.test/design/a','https://user:pass@canva.com/design/a','https://canva.com/other'])assert.throws(()=>validateEdit({action:'canva',version:0,url}));
});
test('startup verifies durable metadata without touching a customer set or queuing mail',async()=>{
 const database=db(),original=structuredClone(database.tables.orders);await verifyTrackerStorage(database);assert.deepEqual(database.tables.orders,original);
 const health=database.tables.shopify_survey_emails.find(r=>r.order_reference==='Admin tracker storage check');assert.ok(health.message.record.healthCheckedAt);assert.equal(health.status,'sent');assert.equal(health.customer_email,null);assert.equal((await trackerSnapshot(database)).sets.length,1);
});
test('first meaningful save is recorded once; empty auto-saves and older started drafts do not invent a timestamp',async()=>{
 const database=db(),survey={...database.tables.surveys[0],draft:{letters:{}}};
 await recordFirstPersonalizationSave(database,survey,{letters:{}});assert.equal(database.tables.shopify_survey_emails.length,1);
 await recordFirstPersonalizationSave(database,survey,{childName:'Sample',letters:{}});let record=database.tables.shopify_survey_emails.at(-1).message.record;assert.ok(record.startedAt);
 const started=record.startedAt;await recordFirstPersonalizationSave(database,survey,{childName:'Sample',letters:{}});assert.equal(database.tables.shopify_survey_emails.at(-1).message.record.startedAt,started);
});
test('tracker endpoints reject unauthenticated and cross-origin writes',async()=>{
 const app=express();app.use(express.json());app.use((req,_res,next)=>{req.session={isAdmin:req.headers['x-test-admin']==='yes'};next();});app.use(createTrackerRouter({db:db()}));
 const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
 try{const base='http://127.0.0.1:'+server.address().port;
  assert.equal((await fetch(base+'/api/admin/tracker')).status,401);
  assert.equal((await fetch(base+'/api/admin/tracker/'+sid,{method:'POST',headers:{'x-test-admin':'yes','content-type':'application/json',origin:'https://evil.test'},body:JSON.stringify({version:0,action:'note',note:'no'})})).status,403);
  const response=await fetch(base+'/api/admin/tracker',{headers:{'x-test-admin':'yes'}});assert.equal(response.status,200);assert.equal((await response.json()).sets.length,1);
 }finally{await new Promise(r=>server.close(r));}
});

test('notifications are unread until acknowledged and persist across refresh without changing orders or email jobs',async()=>{
 const database=db(),beforeOrders=structuredClone(database.tables.orders),beforeEmail=structuredClone(database.tables.shopify_survey_emails[0]);
 let s=(await trackerSnapshot(database)).sets[0];assert.equal(s.notification.title,'PDF ready for review');assert.equal(s.notification.unread,true);
 s=await editTracker(database,sid,{version:s.version,action:'read',key:s.notification.key});assert.equal(s.notification.unread,false);
 assert.equal((await trackerSnapshot(database)).sets[0].notification.unread,false);
 assert.deepEqual(database.tables.orders,beforeOrders);assert.deepEqual(database.tables.shopify_survey_emails[0],beforeEmail);
 await assert.rejects(editTracker(database,sid,{version:0,action:'note',note:'other device stale'}),e=>e.status===409);
});
test('PDF readiness and resubmission create fresh unread notifications; stale acknowledgements cannot dismiss them',async()=>{
 const database=db();database.tables.orders[0].pdf_url=null;database.tables.pdf_jobs[0].state='queued';
 let s=(await trackerSnapshot(database)).sets[0];assert.equal(s.notification.title,'New form submitted');const preparingKey=s.notification.key;
 await editTracker(database,sid,{version:0,action:'read',key:preparingKey});
 database.tables.orders[0].pdf_url='private:survey-pdfs/current.pdf';database.tables.pdf_jobs[0].state='ready';
 s=(await trackerSnapshot(database)).sets[0];assert.equal(s.notification.unread,true);
 await assert.rejects(editTracker(database,sid,{version:s.version,action:'read',key:preparingKey}),e=>e.status===409);
 await editTracker(database,sid,{version:s.version,action:'read',key:s.notification.key});
 database.tables.orders[0].survey_revision=9;database.tables.pdf_jobs[0].revision=9;
 s=(await trackerSnapshot(database)).sets[0];assert.equal(s.notification.unread,true);
 database.tables.surveys[0].status='draft';assert.equal((await trackerSnapshot(database)).sets[0].notification,null);
});
test('production, deleted, and cancelled sets have no unread submission notifications',()=>{
 const f=fixture(),survey=f.surveys[0],order=f.orders[0];
 for(const status of ['printed','shipped'])assert.equal(deriveSet({survey,order:{...order,status}}).notification,null);
 assert.equal(deriveSet({survey,order:{...order,status:'in_progress'},record:{manualStage:'canva',orderRevision:8}}).notification,null);
 assert.equal(deriveSet({survey:{...survey,personalization_deleted_at:now},order}).notification,null);
 assert.equal(deriveSet({survey,order,job:{message:{cancelledAt:now}}}).notification,null);
});
test('legacy Canva and printing records share one stage while preserving original history and dates',()=>{
 const f=fixture();for(const [manualStage,oldStage] of [['canva',4],['print_ordered',5]]){
  const record={manualStage,orderRevision:8,history:[{stage:oldStage,orderRevision:8,at:now,label:'Original milestone'}]};
  const s=deriveSet({survey:f.surveys[0],order:{...f.orders[0],status:'in_progress'},record});
  assert.equal(s.stage,5);assert.equal(s.stageLabel,'Canva & printing');assert.equal(s.stageAt,now);assert.deepEqual(s.history,record.history);
 }
});
test('legacy Canva sets can move directly to printed, with no early retention scheduling',async()=>{
 const database=db();database.tables.orders[0].status='in_progress';database.tables.shopify_survey_emails.push({id:'50000000-0000-4000-8000-000000000001',shopify_shop_domain:TRACKER_DOMAIN,shopify_order_id:sid,message:{kind:'admin_tracker',record:{version:0,manualStage:'canva',orderRevision:8,history:[]}}});
 const s=await editTracker(database,sid,{version:0,action:'advance',stage:'printed'});assert.equal(s.stage,6);assert.equal(database.tables.survey_retention.length,0);
});
