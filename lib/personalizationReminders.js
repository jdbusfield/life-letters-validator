import supabase from './supabase.js';
import {automationConfig,configurationProblems,purchasedSetLinks} from './shopifyOrders.js';

export const REMINDER_DAYS=Object.freeze([2,5]);
const DAY=86400000;
const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function reminderSettings(env=process.env){return {enabled:env.PERSONALIZATION_REMINDERS_ENABLED==='true',startAt:env.PERSONALIZATION_REMINDERS_START_AT||'',olderSecondEnabled:env.PERSONALIZATION_OLDER_SECOND_REMINDERS_ENABLED==='true'};}
export function olderSecondReminderDueAt(job,settings={}){
 const first=job.message?.reminders?.[2];
 if(!settings.olderSecondEnabled||first?.backfillBatch!=='20261207'||first.status!=='sent')return null;
 const sent=Date.parse(first.sentAt);return Number.isFinite(sent)?sent+3*DAY:null;
}
export function eligibleReminderSets(job,surveys,day,now=Date.now(),settings={}){
 const purchase=Date.parse(job.message?.sets?.[0]?.purchasedAt||job.created_at);
 const due=day===5?(olderSecondReminderDueAt(job,settings)??purchase+day*DAY):purchase+day*DAY;
 if(!REMINDER_DAYS.includes(day)||job.test_order||job.message?.cancelledAt||job.message?.refunded||!Number.isFinite(due)||now<due||now>=due+DAY)return [];
 return (job.message?.sets||[]).filter(set=>surveys.some(s=>s.id===set.id&&s.status==='draft'&&!s.submitted_at&&!s.revoked_at&&Date.parse(s.expires_at)>now));
}
export function reminderMessage(job,links,day,config){
 const greeting=job.message.customerName?`Hi ${job.message.customerName},`:'Hello,';
 const subject=day===2?'Your Life Letters are waiting to become yours':'Ready to finish your little learner’s Life Letters?';
 const intro=day===2?`We’re excited to create your little learner’s Life Letters! Your private personalization form for order ${job.order_reference} is ready whenever you are.`:`A friendly reminder: we’re still waiting for the completed personalization form for order ${job.order_reference} before we can start making your Life Letters.`;
 const help=day===2?'Add your child’s name and photo, choose a card color, and pick meaningful words and photos for the letters. You can use our defaults whenever you need an idea.':'If you’ve already started, reopen your private link to return to your saved words and photos. If you’re stuck on a letter, choose “Use Default” for our word and image.';
 const tip=day===2?'A little tip: using your phone can make finding or taking photos easier. You can save your progress and return through the same link on your phone or computer.':'';
 const finish=day===2?'Once you’ve checked your previews, press “Submit My Life Letters Cards” so we can start making your set. Please allow 1–2 weeks for delivery after submission.':'When you’re ready, review your cards and press “Submit My Life Letters Cards.” That sends your set to us for printing and assembly. Please allow 1–2 weeks for delivery after submission.';
 const support=day===2?'Need a hand? Reply to this email—we’re happy to help.':'If anything is getting in the way, simply reply to this email. We’d love to help you finish.';
 const button=day===2?'Continue my personalization form':'Finish my personalization form';
 return {from:config.emailFrom,to:[job.customer_email],reply_to:config.replyTo,subject,
 text:[greeting,intro,help,...links.map(s=>`${button} — ${s.label}:\n${s.link}`),tip,finish,support,'With love,\nLife Letters\ncontact@life-letters.com'].filter(Boolean).join('\n\n'),
 html:`<div style="font-family:Arial,sans-serif;line-height:1.6;color:#344f5e;max-width:600px;margin:auto"><p>${escape(greeting)}</p><p>${escape(intro)}</p><p>${escape(help)}</p>${links.map(s=>`<p><a href="${escape(s.link)}" style="display:inline-block;padding:14px 22px;background:#315f6d;color:white;border-radius:24px;text-decoration:none">${escape(button)}${links.length>1?' — '+escape(s.label):''}</a></p>`).join('')}${tip?`<p>${escape(tip)}</p>`:''}<p>${escape(finish)}</p><p>${escape(support)}</p><p>With love,<br>Life Letters<br>contact@life-letters.com</p></div>`};
}
export async function sendReminder(job,links,day,config,fetchEmail=fetch){
 const response=await fetchEmail('https://api.resend.com/emails',{method:'POST',headers:{Authorization:`Bearer ${config.emailKey}`,'Content-Type':'application/json','Idempotency-Key':`life-letters-reminder/${job.id}/${day}`},body:JSON.stringify(reminderMessage(job,links,day,config)),signal:AbortSignal.timeout(20000)});
 const result=await response.json().catch(()=>({}));
 if(!response.ok||typeof result.id!=='string')throw Object.assign(new Error('Reminder email was not accepted'),{permanent:response.status>=400&&response.status<500&&response.status!==429});
 return result.id;
}
// The existing order-email row is the durable ledger. JSONB compare-and-swap
// prevents two instances from claiming or finishing the same milestone.
async function replaceMessage(db,job,next){
 const {data,error}=await db.from('shopify_survey_emails').update({message:next}).eq('id',job.id).eq('message',JSON.stringify(job.message)).select('id,message').maybeSingle();
 if(error)throw error;
 return data?{...job,message:data.message}:null;
}
export function createReminderProcessor({db=supabase,getConfig=automationConfig,getSettings=reminderSettings,send=sendReminder,now=()=>Date.now()}={}){
 let running=false,stopped=false;
 const health={lastRun:null,lastSuccess:null,checked:0,sent:0,skipped:0,errors:0};
 async function process(){
  const settings=getSettings(),config=getConfig(),time=now(),start=Date.parse(settings.startAt);
  if(stopped||running||!db||!settings.enabled||!Number.isFinite(start)||!config.enabled||configurationProblems(config).length)return;
  running=true;health.lastRun=new Date(time).toISOString();
  try{
   const {data:jobs,error}=await db.from('shopify_survey_emails').select('*').eq('status','sent').eq('test_order',false).gte('created_at',new Date(Math.max(start,time-6*DAY)).toISOString()).lte('created_at',new Date(time-2*DAY).toISOString()).order('created_at',{ascending:true}).limit(200);
   if(error)throw error;
   let olderJobs=[];
   if(settings.olderSecondEnabled){
    const older=await db.from('shopify_survey_emails').select('*').eq('status','sent').eq('test_order',false).eq('shopify_shop_domain',config.shop).lt('created_at',settings.startAt).contains('message',{reminders:{'2':{backfillBatch:'20261207',status:'sent'}}}).limit(100);
    if(older.error)throw older.error;olderJobs=older.data||[];
    if(!health.lastSuccess)console.info('Older second reminder schedule',JSON.stringify(olderJobs.map(job=>({order:job.order_reference,dueAt:new Date(olderSecondReminderDueAt(job,settings)).toISOString()}))));
   }
   const candidates=[...new Map([...(jobs||[]),...olderJobs].map(job=>[job.id,job])).values()];
   for(let job of candidates){
    if(stopped)break;
    for(const day of REMINDER_DAYS){
     const previous=job.message.reminders?.[day];
     if(['sent','skipped','needs_review'].includes(previous?.status)||Date.parse(previous?.lockedUntil)>time)continue;
     const purchase=Date.parse(job.message.sets?.[0]?.purchasedAt||job.created_at);
     const olderDue=day===5?olderSecondReminderDueAt(job,settings):null;
     const due=olderDue??purchase+day*DAY;
     if(!Number.isFinite(due)||(!olderDue&&(!Number.isFinite(purchase)||purchase<start))||time<due||time>=due+DAY)continue;
     if(previous?.firstAttemptAt&&time-Date.parse(previous.firstAttemptAt)>20*3600000){
      const reviewed=await replaceMessage(db,job,{...job.message,reminders:{...job.message.reminders,[day]:{...previous,status:'needs_review',lockedUntil:null,error:'delivery_confirmation_needs_review'}}});if(reviewed)job=reviewed;continue;
     }
     if((previous?.attempts||0)>=8)continue;
     const attempt={status:'sending',attempts:(previous?.attempts||0)+1,firstAttemptAt:previous?.firstAttemptAt||new Date(time).toISOString(),lockedUntil:new Date(time+5*60000).toISOString()};
     const claimed=await replaceMessage(db,job,{...job.message,reminders:{...job.message.reminders,[day]:attempt}});
     if(!claimed)break;
     job=claimed;health.checked++;
     let result;
     try{
      // Read fresh state AFTER claiming, immediately before constructing links.
      const {data:surveys,error:lookup}=await db.from('surveys').select('id,status,access_token_hash,expires_at,revoked_at').in('id',job.message.sets.map(s=>s.id));
      if(lookup)throw lookup;
      const sets=eligibleReminderSets(job,surveys||[],day,now(),settings);
      if(!sets.length){result={...attempt,status:'skipped',reason:'no_unfinished_active_sets',lockedUntil:null};health.skipped++;}
      else{
       const subset={...job,message:{...job.message,sets}};
       const links=purchasedSetLinks(subset,surveys,config);
       const providerId=await send(job,links,day,config);
       result={...attempt,status:'sent',providerId,sentAt:new Date(now()).toISOString(),lockedUntil:null};health.sent++;
      }
     }catch(error){health.errors++;result={...attempt,status:error.permanent||attempt.attempts>=8?'needs_review':'pending',lockedUntil:new Date(now()+15*60000).toISOString(),error:'reminder_delivery_unconfirmed'};}
     const finished=await replaceMessage(db,job,{...job.message,reminders:{...job.message.reminders,[day]:result}});
     if(finished)job=finished;
    }
   }
   const firstSuccess=!health.lastSuccess;health.lastSuccess=new Date(now()).toISOString();
   if(firstSuccess)console.info("Personalization reminder worker ready",{days:REMINDER_DAYS,newOrdersFrom:settings.startAt});
  }catch{health.errors++;console.error('Personalization reminder queue could not be checked');}
  finally{running=false;}
 }
 return {process,health,stop:()=>{stopped=true;}};
}
export const reminderProcessor=createReminderProcessor();
export function startPersonalizationReminderWorker(){
 const tick=()=>reminderProcessor.process();tick();const timer=setInterval(tick,60000);timer.unref();
 return ()=>{clearInterval(timer);reminderProcessor.stop();};
}
