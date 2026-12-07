import {createHash} from 'node:crypto';
import supabase from './lib/supabase.js';
import {automationConfig,configurationProblems,tokenForPurchasedSet} from './lib/shopifyOrders.js';
import {hashToken,safeDraft} from './lib/surveyData.js';
import {sendReminder} from './lib/personalizationReminders.js';
export async function runReminderEmailTests(){
const config=automationConfig();
if(!supabase||configurationProblems(config).length)throw Error('Email or database configuration is incomplete');
const batch='owner-reminder-review-20261207-v1';
for(const day of [2,5]){
 const hex=createHash('sha256').update(`${batch}:${day}`).digest('hex');
 const id=`${hex.slice(0,8)}-${hex.slice(8,12)}-4${hex.slice(13,16)}-a${hex.slice(17,20)}-${hex.slice(20,32)}`;
 const ledgerId=id;
 const initial={id:ledgerId,shopify_shop_domain:config.shop,shopify_order_id:`${batch}-${day}`,first_webhook_id:`${batch}-${day}`,order_reference:`REMINDER TEST — DAY ${day}`,customer_email:'contact@life-letters.com',message:{customerName:'Life Letters',reminderEmailTest:true},test_order:true,status:'needs_review'};
 const {error:ledgerInsert}=await supabase.from('shopify_survey_emails').upsert(initial,{onConflict:'id',ignoreDuplicates:true});if(ledgerInsert)throw Error('Test delivery ledger could not be created');
 const {data:ledger,error:ledgerRead}=await supabase.from('shopify_survey_emails').select('*').eq('id',ledgerId).single();if(ledgerRead)throw Error('Test delivery ledger unavailable');
 if(ledger.provider_email_id){console.log(JSON.stringify({reminderEmailTest:true,day,status:'already_sent',providerEmailId:ledger.provider_email_id}));continue;}
 if(Date.parse(ledger.message.testLock)>Date.now())continue;
 if(ledger.message.testFirstAttemptAt&&Date.now()-Date.parse(ledger.message.testFirstAttemptAt)>20*3600000)throw Error('Earlier test delivery needs review before retry');
 const claimedMessage={...ledger.message,testFirstAttemptAt:ledger.message.testFirstAttemptAt||new Date().toISOString(),testLock:new Date(Date.now()+5*60000).toISOString()};
 const {data:claimed,error:claimError}=await supabase.from('shopify_survey_emails').update({message:claimedMessage}).eq('id',ledgerId).eq('message',JSON.stringify(ledger.message)).select('id').maybeSingle();if(claimError)throw Error('Test delivery claim failed');if(!claimed)continue;
 const token=tokenForPurchasedSet(config,batch,String(day),1);
 const row={id,provisioning_key:`${batch}:${day}`,customer_email:'contact@life-letters.com',customer_name:'Life Letters',order_reference:`REMINDER TEST — DAY ${day}`,set_label:day===2?'Unstarted form test':'Saved progress test',unit_index:day,access_token_hash:hashToken(token),expires_at:new Date(Date.now()+180*86400000).toISOString()};
 row.draft=safeDraft({customerName:'Life Letters',childName:day===5?'Sample':'',cardColor:day===5?'blue':'',setLabel:row.set_label,letters:day===5?{A:{word:'apple',isDefault:true,status:'valid',feedback:''}}:{}},row);
 const {error:insertError}=await supabase.from('surveys').upsert(row,{onConflict:'provisioning_key',ignoreDuplicates:true});if(insertError)throw Error(`Test form storage failed (${insertError.code})`);
 const {data:saved,error:readError}=await supabase.from('surveys').select('id,status,access_token_hash').eq('id',id).single();
 if(readError||saved.status!=='draft'||saved.access_token_hash!==hashToken(token))throw Error('The existing test form is unavailable; do not send a broken link');
 const base=new URL(config.baseUrl).origin;
 // Confirm the token actually opens its form before emailing it.
 const session=await fetch(`${base}/api/surveys/${id}/session`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token})});
 if(!session.ok)throw Error('Test form link verification failed');
 const cookie=session.headers.get('set-cookie')?.split(';')[0];
 const loaded=await fetch(`${base}/api/surveys/${id}`,{headers:{cookie}});const form=await loaded.json();
 if(!loaded.ok||form.id!==id||day===5&&form.draft.childName!=='Sample')throw Error('Saved test form did not load correctly');
 const job={id:`${batch}-${day}`,order_reference:row.order_reference,customer_email:row.customer_email,message:{customerName:'Life Letters'}};
 const providerId=await sendReminder(job,[{label:row.set_label,link:`${base}/#survey=${id}&token=${token}`}],day,config,async(url,options)=>{
  const message=JSON.parse(options.body);message.subject=`[TEST — Day ${day}] ${message.subject}`;
  return fetch(url,{...options,body:JSON.stringify(message)});
 });
 const {error:recordError}=await supabase.from('shopify_survey_emails').update({status:'sent',provider_email_id:providerId,sent_at:new Date().toISOString(),message:{...claimedMessage,testLock:null}}).eq('id',ledgerId);if(recordError)throw Error('Test send accepted but delivery record needs review');
 console.log(JSON.stringify({reminderEmailTest:true,day,testFormId:id,privateLinkVerified:true,savedProgressVerified:day===5,providerEmailId:providerId}));
}

}
