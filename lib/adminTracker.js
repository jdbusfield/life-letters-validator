import {shippingForSet} from './shopifyTracking.js';
import {Router} from 'express';
import {randomUUID} from 'node:crypto';
import supabase from './supabase.js';
import {isId, fault, LETTERS} from './surveyData.js';

export const TRACKER_DOMAIN='admin-tracker.internal';
// Keep stored milestone numbers compatible with historical tracker records.
// Both old Canva milestones now present as the single production stage 5.
export const STAGES=['Purchased','Personalization started','Submitted','PDF ready for review','Canva & printing','Canva & printing','Printed · ready to pack','Shipped'];
const manualStages={canva:5,print_ordered:5,printed:6,shipped:7};
const asTime=value=>Number.isFinite(Date.parse(value))?value:null;
const text=(value,max)=>typeof value==='string'?value.trim().slice(0,max):'';
export function trackerRecord(row){return row?.message?.kind==='admin_tracker'?row.message.record||{}:{};}
export async function allRows(db,table,columns='*'){
 const rows=[];
 for(let start=0;start<20000;start+=200){
  const {data,error}=await db.from(table).select(columns).order(table==='survey_retention'?'survey_id':'id',{ascending:true}).range(start,start+199);
  if(error)throw error;rows.push(...data||[]);if((data||[]).length<200)return rows;
 }
 throw fault(503,'There are too many records for this view. Contact the fulfillment team to enable archived-order pagination.');
}
export function deriveSet({survey,order,job,pdf,retention,record={},manual=false},now=Date.now()){
 const deleted=!!(survey?.personalization_deleted_at||survey?.personalization_purging_at||order?.personalization_deleted_at);
 const draft=deleted?{}:survey?.draft||{};
 const letters=draft.letters||{};
 const progress=LETTERS.filter(l=>letters[l]?.isDefault===true||(letters[l]?.word&&letters[l]?.storagePath&&letters[l]?.status==='valid')).length;
 const started=progress>0||!!draft.childName||!!draft.childPhoto?.storagePath||Object.values(letters).some(v=>v?.word||v?.storagePath||v?.isDefault);
 const submitted=survey?survey.status==='submitted':!!order;
 const currentRevision=order?.survey_revision??null;
 const recordCurrent=record.orderRevision===currentRevision;
 const pdfCurrent=pdf&&pdf.revision===currentRevision?pdf:null;
 const hasPdf=!!order?.pdf_url&&!deleted&&submitted&&(!pdfCurrent||pdfCurrent.state==='ready');
 let stage=submitted?(hasPdf?3:2):(started?1:0);
 if(submitted&&order?.status==='shipped')stage=7;
 else if(submitted&&order?.status==='printed')stage=6;
 else if(submitted&&order?.status==='in_progress'&&recordCurrent&&[4,5].includes(manualStages[record.manualStage]))stage=manualStages[record.manualStage];
 const flags=[];
 if(job?.status==='needs_review')flags.push('Personalization email needs attention');
 if(job?.message?.cancelledAt||job?.message?.refunded)flags.push('Canceled or refunded — review before production');
 if(survey?.revoked_at)flags.push('Form link revoked');
 if(!submitted&&Date.parse(survey?.expires_at)<now)flags.push('Form link expired');
 if(!hasPdf&&submitted&&!deleted&&['needs_review','failed'].includes(pdfCurrent?.state))flags.push('PDF needs attention');
 if(submitted&&!hasPdf&&!deleted&&!pdfCurrent)flags.push('PDF not prepared');
 if(stage===6)flags.push('Ready to ship');
 if(order?.status==='in_progress'&&stage<4)flags.push('Existing production step needs confirmation');
 if(record.manualStage&&!recordCurrent&&submitted&&stage<6)flags.push('New submission — review and transfer again');
 if(retention?.error_code)flags.push('Photo cleanup needs attention');
 const actualPurchase=asTime(job?.message?.sets?.find(s=>s.id===survey?.id)?.purchasedAt);
 const purchasedAt=actualPurchase||asTime(job?.created_at)||asTime(survey?.created_at)||asTime(order?.created_at);
 const submittedAt=submitted?asTime(survey?.updated_at)||asTime(order?.created_at):null;
 const manualTime=record.history?.filter(e=>(e.stage===stage||(stage===5&&e.stage===4))&&e.orderRevision===currentRevision).at(-1)?.at;
 const stageAt=stage===7?asTime(order?.shipped_at):manualTime||(stage===3?asTime(pdfCurrent?.updated_at):stage===2?submittedAt:stage===1?asTime(record.startedAt):stage===0?purchasedAt:null);
 const activeBlock=deleted||!!job?.message?.cancelledAt||!!job?.message?.refunded;
 const notificationKind=hasPdf?'ready':flags.some(f=>f.startsWith('PDF'))?'pdf_issue':'submitted';
 const notificationKey=`${currentRevision??'legacy'}:${notificationKind}`;
 const notification=submitted&&!activeBlock&&stage<5?{key:notificationKey,unread:record.readNotificationKey!==notificationKey,
  title:notificationKind==='ready'?'PDF ready for review':notificationKind==='pdf_issue'?'PDF needs attention':'New form submitted',
  at:notificationKind==='ready'?asTime(pdfCurrent?.updated_at)||submittedAt:submittedAt}:null;
 return {id:survey?.id||order?.id,orderId:order?.id||null,surveyId:survey?.id||null,orderReference:survey?.order_reference||job?.order_reference||order?.order_number||'Unlinked order',
  shopifyOrderId:survey?.shopify_order_id||job?.shopify_order_id||null,source:manual?'manual':job?.test_order?'test':'shopify',
  buyer:job?.message?.customerName||survey?.customer_name||order?.customer_name||'',email:survey?.customer_email||job?.customer_email||order?.customer_email||'',
  child:deleted?'Personalization removed':draft.childName||order?.child_name||'Awaiting name',color:deleted?null:draft.cardColor||order?.card_color||null,
  setLabel:survey?.set_label||'Set',stage,stageLabel:STAGES[stage],stageAt,purchasedAt,purchaseTimeSource:actualPurchase?'Shopify purchase':manual?'Form created':'Order received',
  startedAt:record.startedAt||null,lastSavedAt:asTime(survey?.updated_at),submittedAt,progress:submitted&&!deleted?26:progress,titlePhotoSaved:!!draft.childPhoto?.storagePath,
  pdfReady:hasPdf,pdfState:deleted?'removed':pdfCurrent?.state||null,pdfJobId:pdfCurrent?.id||null,pdfError:!!flags.find(f=>f.startsWith('PDF')),flags,
  removed:deleted,canAdvance:!activeBlock&&submitted&&hasPdf&&stage>=3&&stage<7,version:record.version||0,revision:currentRevision,
  canvaUrl:deleted?'':record.canvaUrl||'',notes:deleted?[]:record.notes||[],history:record.history||[],
  carrier:record.carrier||'',tracking:record.tracking||'',shippedAt:order?.shipped_at||null,
  retention:retention?{deleteAfter:retention.delete_after,state:retention.state,hold:retention.hold,externalCleanupAt:retention.external_cleanup_at}:null,
  emailStatus:job?.status||null,reminders:job?.message?.reminders?Object.fromEntries(Object.entries(job.message.reminders).map(([day,v])=>[day,{status:v.status,sentAt:v.sentAt||null}])):{},
  shipping:shippingForSet(survey,job),notification,cancelled:!!job?.message?.cancelledAt||!!job?.message?.refunded};
}
export async function trackerSnapshot(db){
 const [surveys,orders,jobs,pdfs,retentions]=await Promise.all([
  allRows(db,'surveys'),allRows(db,'orders'),allRows(db,'shopify_survey_emails'),allRows(db,'pdf_jobs'),allRows(db,'survey_retention')]);
 const records=new Map(jobs.filter(j=>j.shopify_shop_domain===TRACKER_DOMAIN).map(j=>[j.shopify_order_id,trackerRecord(j)]));
 const paidJobs=jobs.filter(j=>j.shopify_shop_domain!==TRACKER_DOMAIN);
 const orderById=new Map(orders.map(o=>[o.id,o]));const retentionById=new Map(retentions.map(r=>[r.survey_id,r]));
 const latestPdf=new Map();for(const p of pdfs){const key=p.order_id+':'+p.revision;if(!latestPdf.has(key)||Date.parse(p.updated_at)>Date.parse(latestPdf.get(key).updated_at))latestPdf.set(key,p);}
 const sets=surveys.map(s=>{const o=orderById.get(s.submitted_order_id)||orders.find(o=>o.survey_id===s.id);const j=paidJobs.find(j=>j.shopify_order_id===s.shopify_order_id&&j.shopify_shop_domain===s.shopify_shop_domain);
  return deriveSet({survey:s,order:o,job:j,pdf:latestPdf.get(o?.id+':'+o?.survey_revision),retention:retentionById.get(s.id),record:records.get(s.id),manual:!s.shopify_order_id});});
 for(const o of orders.filter(o=>!o.survey_id))sets.push(deriveSet({order:o,record:records.get(o.id),manual:true}));
 const orderSetCounts=new Map();for(const s of sets){const k=s.shopifyOrderId||s.orderReference;orderSetCounts.set(k,(orderSetCounts.get(k)||0)+1);}for(const s of sets)s.setCount=orderSetCounts.get(s.shopifyOrderId||s.orderReference);
 sets.sort((a,b)=>Date.parse(b.purchasedAt||0)-Date.parse(a.purchasedAt||0));
 const issues=paidJobs.filter(j=>!surveys.some(s=>s.shopify_order_id===j.shopify_order_id&&s.shopify_shop_domain===j.shopify_shop_domain)).map(j=>({id:j.id,orderReference:j.order_reference,shopifyOrderId:j.shopify_order_id,email:j.customer_email,test:!!j.test_order,issue:j.error_code||'No linked personalization forms',createdAt:j.created_at}));
 return {sets,issues,updatedAt:new Date().toISOString(),stages:STAGES};
}
async function readRecord(db,id){const {data,error}=await db.from('shopify_survey_emails').select('id,message').eq('shopify_shop_domain',TRACKER_DOMAIN).eq('shopify_order_id',id).maybeSingle();if(error)throw error;return data;}
async function ensureRecord(db,set){
 let row=await readRecord(db,set.id);if(row)return row;
 const {error}=await db.from('shopify_survey_emails').insert({id:randomUUID(),shopify_shop_domain:TRACKER_DOMAIN,shopify_order_id:set.id,first_webhook_id:'admin-tracker:'+set.id,
  order_reference:set.orderReference,customer_email:null,test_order:true,status:'sent',message:{kind:'admin_tracker',record:{version:0,notes:[],history:[]}}});
 if(error&&error.code!=='23505')throw error;row=await readRecord(db,set.id);if(!row)throw fault(503,'Could not create the private order tracker record.');return row;
}
export function validateEdit(input){
 if(!input||!Number.isInteger(input.version)||input.version<0)throw fault(400,'A current tracker version is required. Refresh this set.');
 if(input.action==='read'){
  if(typeof input.key!=='string'||!/^([0-9]+|legacy):(submitted|ready|pdf_issue)$/.test(input.key))throw fault(400,'Refresh this notification before marking it read.');
  return {action:'read',key:input.key};
 }
 if(input.action==='note'){const note=text(input.note,2000);if(!note)throw fault(400,'Enter a note.');return {action:'note',note};}
 if(input.action==='shipment'){const carrier=text(input.carrier,100),tracking=text(input.tracking,120);if(!carrier||!tracking)throw fault(400,'Enter the carrier and tracking number.');return {action:'shipment',carrier,tracking};}
 if(input.action==='canva'){
  const value=text(input.url,500);if(!value)return {action:'canva',url:''};
  let url;try{url=new URL(value);}catch{throw fault(400,'Enter a valid Canva design link.');}
  if(url.protocol!=='https:'||!['canva.com','www.canva.com'].includes(url.hostname)||!url.pathname.startsWith('/design/')||url.username||url.password)throw fault(400,'Use an https://www.canva.com/design/ link.');
  return {action:'canva',url:url.href};
 }
 if(input.action==='advance'&&Object.hasOwn(manualStages,input.stage)){
  const carrier=text(input.carrier,100),tracking=text(input.tracking,120);
  if(input.stage==='shipped'&&(!carrier||!tracking))throw fault(400,'Enter the carrier and tracking number after handing the package to the carrier.');
  return {action:'advance',stage:input.stage,carrier,tracking};
 }
 throw fault(400,'Unknown tracker action.');
}
export async function editTracker(db,id,input){
 if(!isId(id))throw fault(404,'Set not found.');const edit=validateEdit(input);
 let set=(await trackerSnapshot(db)).sets.find(s=>s.id===id);if(!set)throw fault(404,'Set not found.');
 if(edit.action==='read'&&set.notification?.key!==edit.key)throw fault(409,'This notification changed. Refresh before marking it read.');
 if(set.removed)throw fault(410,'The personalization files have been removed. Use Photo privacy & cleanup in More tools.');
 let row=await ensureRecord(db,set),record=trackerRecord(row);
 if((record.version||0)!==input.version)throw fault(409,'Another team member changed this set. Refresh before saving.');
 if(edit.action==='shipment'&&set.stage!==7)throw fault(409,'Record shipment with Mark shipped after packing this set.');
 let event;
 if(edit.action==='advance'){
  const target=manualStages[edit.stage];
  if(!set.canAdvance||target!==(set.stage===3?5:set.stage+1))throw fault(409,'This set changed or the current PDF is not ready. Refresh before continuing.');
  const {data:current,error:readError}=await db.from('orders').select('*').eq('id',set.orderId).maybeSingle();
  if(readError||!current||current.survey_revision!==set.revision||!current.pdf_url||current.pdf_generation_token||current.personalization_deleted_at)throw fault(409,'The current PDF or form changed. Refresh and review it before continuing.');
  const allowedStatus=set.stage===3?['submitted','in_progress']:set.stage<6?['in_progress']:['printed'];
  if(!allowedStatus.includes(current.status))throw fault(409,'Another team member advanced this set. Refresh before continuing.');
  // CAS on the submitted revision, current status and PDF pointer also protects
  // races with the existing SQL reopen/submit transactions. Updating status runs
  // the existing shipped_at and 90-day retention scheduling triggers.
  let write=db.from('orders').update({status:target<6?'in_progress':target===6?'printed':'shipped',updated_at:new Date().toISOString(),...(!set.surveyId&&target===7?{shipped_at:new Date().toISOString()}: {})})
   .eq('id',set.orderId).eq('status',current.status).eq('pdf_url',current.pdf_url).is('pdf_generation_token',null).is('personalization_deleted_at',null);
  write=set.revision===null?write.is('survey_revision',null):write.eq('survey_revision',set.revision);
  const {data,error}=await write.select('id').maybeSingle();
  if(error||!data)throw fault(409,'The form or production status changed. Refresh before updating this set.');
  event={id:randomUUID(),stage:target,label:STAGES[target],orderRevision:set.revision,at:new Date().toISOString()};
 }
 for(let attempt=0;attempt<5;attempt++){
  record=trackerRecord(row);
  if(attempt>0&&edit.action!=='advance')throw fault(409,'Another team member changed this set. Refresh before saving.');
  if(edit.action==='advance'&&manualStages[record.manualStage]>manualStages[edit.stage])return (await trackerSnapshot(db)).sets.find(s=>s.id===id);
  const next={...record,version:(record.version||0)+1,updatedAt:new Date().toISOString()};
  if(edit.action==='read'){next.readNotificationKey=edit.key;next.notificationReadAt=new Date().toISOString();}
  if(edit.action==='note')next.notes=[...(record.notes||[]),{id:randomUUID(),text:edit.note,at:new Date().toISOString()}];
  if(edit.action==='canva')next.canvaUrl=edit.url;
  if(edit.action==='shipment'){next.carrier=edit.carrier;next.tracking=edit.tracking;}
  if(event){next.manualStage=edit.stage;next.orderRevision=set.revision;next.history=[...(record.history||[]).filter(e=>!(e.stage===event.stage&&e.orderRevision===event.orderRevision)),event];if(edit.stage==='shipped'){next.carrier=edit.carrier;next.tracking=edit.tracking;}}
  const {data,error}=await db.from('shopify_survey_emails').update({message:{...row.message,record:next}}).eq('id',row.id).eq('message',JSON.stringify(row.message)).select('id,message').maybeSingle();
  if(error)throw error;if(data)return (await trackerSnapshot(db)).sets.find(s=>s.id===id);
  row=await readRecord(db,id);
 }
 throw fault(409,'The production status was recorded, but the tracker details need review. Refresh this set before continuing.');
}
export function createTrackerRouter({db=supabase}={}){
 const router=Router();router.use('/api/admin/tracker',(req,res,next)=>{
  res.set('Cache-Control','private, no-store');
  if(!req.session?.isAdmin)return res.status(401).json({error:'Unauthorized'});
  if(!db)return res.status(503).json({error:'Order tracking is unavailable.'});
  if(req.method!=='GET'){
   const origin=new URL(process.env.PUBLIC_BASE_URL||`http://${req.headers.host}`).origin;
   if((req.headers.origin&&req.headers.origin!==origin)||!req.is('application/json'))return res.status(403).json({error:'Request not allowed'});
  }next();
 });
 const route=fn=>async(req,res)=>{try{await fn(req,res);}catch(error){if(!error.status)console.error('Admin tracker request failed',{code:error.code||'unknown'});res.status(error.status||503).json({error:error.status?error.message:'Order tracking could not be loaded. Please refresh or use More tools.'});}};
 router.get('/api/admin/tracker',route(async(_req,res)=>res.json(await trackerSnapshot(db))));
 router.post('/api/admin/tracker/:id',route(async(req,res)=>res.json({set:await editTracker(db,req.params.id,req.body)})));
 return router;
}
export async function verifyTrackerStorage(db=supabase){
 if(!db)return;
 try{
  const snapshot=await trackerSnapshot(db);
  const probe=await ensureRecord(db,{id:'a0000000-0000-4000-8000-000000000008',orderReference:'Admin tracker storage check'});
  const record=trackerRecord(probe),checkedAt=new Date().toISOString();
  const result=await db.from('shopify_survey_emails').update({message:{...probe.message,record:{...record,version:(record.version||0)+1,healthCheckedAt:checkedAt}}}).eq('id',probe.id).eq('message',JSON.stringify(probe.message)).select('id').maybeSingle();
  if(result.error||(!result.data&&!trackerRecord(await readRecord(db,'a0000000-0000-4000-8000-000000000008')).healthCheckedAt))throw Error('Tracker storage write check failed');
  console.info('Admin tracker storage ready',{sets:snapshot.sets.length,paidSets:snapshot.sets.filter(s=>s.source==='shopify').length,issues:snapshot.issues.length,metadataWritable:true});
 }
 catch(error){console.error('Admin tracker storage check failed',{code:error.code||'unknown'});}
}

export async function recordFirstPersonalizationSave(db,survey,draft){
 const meaningful=d=>!!d?.childName||!!d?.childPhoto?.storagePath||Object.values(d?.letters||{}).some(v=>v?.word||v?.storagePath||v?.isDefault);
 if(meaningful(survey.draft)||!meaningful(draft))return;
 try{
  const row=await ensureRecord(db,{id:survey.id,orderReference:survey.order_reference});const record=trackerRecord(row);if(record.startedAt)return;
  await db.from('shopify_survey_emails').update({message:{...row.message,record:{...record,version:(record.version||0)+1,startedAt:new Date().toISOString()}}}).eq('id',row.id).eq('message',JSON.stringify(row.message));
 }catch{console.error('Personalization start timestamp could not be recorded');}
}
