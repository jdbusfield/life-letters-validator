import {Router} from 'express';
import {randomUUID} from 'node:crypto';
import supabase from './supabase.js';
import {automationConfig,configurationProblems,purchasedSetLinks} from './shopifyOrders.js';
import {sendSurveyEmail} from './surveyEmail.js';
import {isId,fault} from './surveyData.js';

export function createResendFormRouter({db=supabase,getConfig=automationConfig,send=sendSurveyEmail,now=Date.now}={}) {
 const router=Router();
 const read=async(id,config)=>{
  const {data,error}=await db.from('shopify_survey_emails').select('*').eq('id',id).eq('shopify_shop_domain',config.shop).maybeSingle();
  if(error)throw fault(503,'Could not read the original email record');
  if(!data)throw fault(404,'Order email record not found');return data;
 };
 const replace=async(job,message)=>{
  const {data,error}=await db.from('shopify_survey_emails').update({message}).eq('id',job.id).eq('message',JSON.stringify(job.message)).select('*').maybeSingle();
  if(error)throw fault(503,'Could not save the resend record');return data;
 };
 router.post('/api/admin/automation/:id/resend',async(req,res)=>{
  res.set('Cache-Control','no-store');
  if(!req.session?.isAdmin)return res.status(401).json({error:'Unauthorized'});
  const config=getConfig();
  try {
   if(!db||!config.enabled||configurationProblems(config).length)throw fault(503,'Order email sending is not configured');
   if(req.get('Origin')&&req.get('Origin')!==new URL(config.baseUrl).origin)throw fault(403,'Use the Life Letters admin to resend emails');
   if(!req.is('application/json')||!isId(req.params.id))throw fault(400,'A current order email record is required');
   let job,attempt;
   for(let n=0;n<5;n++){
    job=await read(req.params.id,config);
    if(job.customer_email!==req.body?.expectedEmail)throw fault(409,'The recipient changed. Refresh before sending.');
    if(job.status!=='sent'||job.test_order||job.message.cancelledAt||job.message.refunded)throw fault(409,'Review this order before resending its form email');
    const previous=job.message.manualResend;
    if(previous?.status==='sent'&&now()-Date.parse(previous.sentAt)<5*60000)return res.json({accepted:true,alreadySent:true,sentAt:previous.sentAt,to:job.customer_email});
    // An ambiguous request retries with the exact same provider idempotency key.
    if(['sending','unconfirmed'].includes(previous?.status)){
     if(now()-Date.parse(previous.requestedAt)>20*3600000)throw fault(409,'Check the email provider before retrying this older unconfirmed resend');
     attempt=previous;break;
    }
    attempt={id:randomUUID(),status:'sending',requestedAt:new Date(now()).toISOString(),to:job.customer_email};
    const history=[...(job.message.manualResendHistory||[]),...(previous?[previous]:[])].slice(-10);
    const claimed=await replace(job,{...job.message,manualResend:attempt,manualResendHistory:history});
    if(claimed){job=claimed;break;}job=null;
   }
   if(!job)throw fault(409,'This email record is busy. Try again.');
   const {data:surveys,error}=await db.from('surveys').select('id,status,access_token_hash,expires_at,revoked_at').in('id',job.message.sets.map(s=>s.id));
   if(error)throw fault(503,'Could not verify the private form links');
   const sets=job.message.sets.filter(set=>surveys.some(s=>s.id===set.id&&s.status==='draft'));
   if(!sets.length)throw fault(409,'All forms have already been submitted');
   const emailJob={...job,id:job.id+'/manual/'+attempt.id,message:{...job.message,sets}};
   const links=purchasedSetLinks(emailJob,surveys,config);
   let outcome;
   try{const providerId=await send(emailJob,links,config);outcome={...attempt,status:'sent',sentAt:new Date(now()).toISOString(),providerId};}
   catch(error){outcome={...attempt,status:error.permanent?'failed':'unconfirmed',errorCode:error.code||'email_request_unconfirmed'};}
   let saved=false;
   for(let n=0;n<5;n++){
    const latest=await read(job.id,config);
    if(latest.message.manualResend?.id!==attempt.id)throw fault(409,'Resend record changed. Check the email provider before sending again.');
    // Concurrent retries may confirm the same send; never downgrade that result.
    if(latest.message.manualResend.status==='sent'){outcome=latest.message.manualResend;saved=true;break;}
    if(await replace(latest,{...latest.message,manualResend:outcome})){saved=true;break;}
   }
   if(!saved)throw fault(503,'The resend result needs review. Check the email provider before sending again.');
   if(outcome.status!=='sent')throw fault(503,'The email provider did not confirm this resend. Retry uses the same send request to avoid duplicates.');
   res.json({accepted:true,to:job.customer_email,sentAt:outcome.sentAt});
  }catch(error){res.status(error.status||503).json({error:error.status?error.message:'Could not resend the form email. Please try again.'});}
 });
 return router;
}
