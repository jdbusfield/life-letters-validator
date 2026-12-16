import supabase from './supabase.js';
import {automationConfig,configurationProblems,purchasedSetLinks} from './shopifyOrders.js';
import {sendReminder,reminderSettings} from './personalizationReminders.js';
// Shopify status was checked immediately before this explicitly requested batch.
// Refunded #1006, test #1003–1005 and cancelled #1001–1002 are excluded.
export const APPROVED_OLDER_ORDER_IDS=Object.freeze(['19211669242024','19199256264872','19196407742632','19195382661288','19194581778600','19179607687336','19179204542632','19174451970216']);
export function olderUnfinishedSets(job,surveys,cutoff,now=Date.now()){
 if(!APPROVED_OLDER_ORDER_IDS.includes(job.shopify_order_id)||job.test_order||job.status!=='sent'||Date.parse(job.created_at)>=Date.parse(cutoff)||job.message?.cancelledAt||job.message?.refunded)return [];
 return (job.message.sets||[]).filter(set=>surveys.some(s=>s.id===set.id&&s.status==='draft'&&!s.revoked_at&&Date.parse(s.expires_at)>now));
}
export async function sendOlderFirstReminders({db=supabase,config=automationConfig(),settings=reminderSettings(),send=sendReminder}={}){
 if(!db||configurationProblems(config).length||!Number.isFinite(Date.parse(settings.startAt)))throw Error('Older reminder configuration is incomplete');
 const {data:jobs,error}=await db.from('shopify_survey_emails').select('*').eq('status','sent').eq('test_order',false).eq('shopify_shop_domain',config.shop).lt('created_at',settings.startAt).in('shopify_order_id',APPROVED_OLDER_ORDER_IDS);
 if(error)throw Error('Could not read older order email records');
 const totals={ordersChecked:0,sent:0,alreadySent:0,noUnfinishedSets:0,needsReview:0};
 async function readSets(job){
  const {data,error}=await db.from('surveys').select('id,status,access_token_hash,expires_at,revoked_at').in('id',(job.message.sets||[]).map(s=>s.id));
  if(error)throw Error('Could not check older form status');return data||[];
 }
 async function replace(job,message){const {data,error}=await db.from('shopify_survey_emails').update({message}).eq('id',job.id).eq('message',JSON.stringify(job.message)).select('id,message').maybeSingle();if(error)throw Error('Could not save older reminder delivery record');return data?{...job,message:data.message}:null;}
 for(let job of jobs||[]){
  totals.ordersChecked++;
  const previous=job.message.reminders?.[2];
  if(previous?.status==='sent'){totals.alreadySent++;continue;}
  if(Date.parse(previous?.lockedUntil)>Date.now()){totals.needsReview++;continue;}
  if(previous?.firstAttemptAt&&Date.now()-Date.parse(previous.firstAttemptAt)>20*3600000){totals.needsReview++;continue;}
  const before=await readSets(job);
  if(!olderUnfinishedSets(job,before,settings.startAt).length){totals.noUnfinishedSets++;console.log(JSON.stringify({olderFirstReminder:true,order:job.order_reference,status:'skipped_no_unfinished_forms'}));continue;}
  const attempt={status:'sending',backfillBatch:'20261207',attempts:(previous?.attempts||0)+1,firstAttemptAt:previous?.firstAttemptAt||new Date().toISOString(),lockedUntil:new Date(Date.now()+5*60000).toISOString()};
  const claimed=await replace(job,{...job.message,reminders:{...job.message.reminders,2:attempt}});if(!claimed){totals.needsReview++;continue;}job=claimed;
  let outcome;
  try{
   // Re-read after claiming so submissions made during this run are omitted.
   const surveys=await readSets(job),sets=olderUnfinishedSets(job,surveys,settings.startAt);
   if(!sets.length){outcome={...attempt,status:'skipped',lockedUntil:null,reason:'no_unfinished_active_sets'};totals.noUnfinishedSets++;}
   else{
    const links=purchasedSetLinks({...job,message:{...job.message,sets}},surveys,config);
    const providerId=await send(job,links,2,config);
    outcome={...attempt,status:'sent',providerId,sentAt:new Date().toISOString(),lockedUntil:null};totals.sent++;
    console.log(JSON.stringify({olderFirstReminder:true,order:job.order_reference,unfinishedSets:links.length,status:'sent',providerEmailId:providerId}));
    if(send===sendReminder)await new Promise(resolve=>setTimeout(resolve,600));
   }
  }catch{outcome={...attempt,status:'needs_review',lockedUntil:null,error:'older_reminder_delivery_unconfirmed'};totals.needsReview++;}
  await replace(job,{...job.message,reminders:{...job.message.reminders,2:outcome}});
 }
 console.log(JSON.stringify({olderFirstReminderBatch:'20261207',...totals}));return totals;
}
