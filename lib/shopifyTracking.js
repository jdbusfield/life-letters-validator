import {Router,raw} from 'express';
import supabase from './supabase.js';
import {automationConfig,verifyShopifyHmac} from './shopifyOrders.js';
import {fault} from './surveyData.js';
const clean=(v,n=200)=>typeof v==='string'?v.trim().slice(0,n):'';
function id(v){if(typeof v==='number'&&!Number.isSafeInteger(v))throw fault(400,'Unsafe shipment ID');const s=String(v??'');if(!/^\d{1,20}$/.test(s))throw fault(400,'Invalid shipment ID');return s;}
const time=v=>Number.isFinite(Date.parse(v))?new Date(v).toISOString():null;
export function trackingLink(carrier,number,url){
 if(/usps|united states postal/i.test(carrier))return 'https://tools.usps.com/go/TrackConfirmAction?tLabels='+encodeURIComponent(number);
 if(/^ups$/i.test(carrier))return 'https://www.ups.com/track?tracknum='+encodeURIComponent(number);
 try{const u=new URL(url);if(u.protocol==='https:'&&!u.username&&!u.password&&['usps.com','ups.com'].some(h=>u.hostname===h||u.hostname.endsWith('.'+h)))return u.href;}catch{}
 return null;
}
export function fulfillmentRecord(payload,triggeredAt){
 if(!payload||!Array.isArray(payload.line_items)||payload.line_items.length>100)throw fault(400,'Shipment line items are required');
 const updatedAt=time(payload.updated_at);if(!updatedAt)throw fault(400,'Shipment update time is required');
 const carrier=clean(payload.tracking_company,100);
 const numbers=Array.isArray(payload.tracking_numbers)?payload.tracking_numbers:[payload.tracking_number];
 if(numbers.length>20)throw fault(400,'Too many tracking numbers');
 const tracking=[...new Set(numbers.map(n=>clean(n,120)).filter(Boolean))].map((number,i)=>({number,url:trackingLink(carrier,number,payload.tracking_urls?.[i]||payload.tracking_url)}));
 const lineItems=payload.line_items.map(l=>{if(!Number.isInteger(l.quantity)||l.quantity<0||l.quantity>1000)throw fault(400,'Invalid shipment quantity');return {lineId:id(l.id),quantity:l.quantity};});
 return {id:id(payload.id),orderId:id(payload.order_id),status:clean(payload.status,40),shipmentStatus:clean(payload.shipment_status,60)||null,carrier,tracking,lineItems,updatedAt,triggeredAt:time(triggeredAt)||updatedAt};
}
const active=f=>['success','open','pending'].includes(f.status);
export async function saveFulfillment(db,config,payload,triggeredAt){
 const fulfillment=fulfillmentRecord(payload,triggeredAt);
 for(let attempt=0;attempt<6;attempt++){
  const {data:job,error}=await db.from('shopify_survey_emails').select('id,message,test_order').eq('shopify_shop_domain',config.shop).eq('shopify_order_id',fulfillment.orderId).maybeSingle();
  if(error)throw error;
  if(!job){
   if(!payload.line_items.some(l=>config.productIds.includes(String(l.product_id))))return {ignored:'unrelated_order'};
   throw fault(503,'Paid order is not linked yet; retry shipment update');
  }
  if(job.test_order)return {ignored:'test_order'};
  const allowedLines=new Set((job.message.sets||[]).map(s=>String(s.lineId)));
  const previous=job.message.fulfillments?.[fulfillment.id];
  if(!previous&&!fulfillment.lineItems.some(l=>allowedLines.has(l.lineId)))return {ignored:'unrelated_line_items'};
  if(previous){
   const older=Date.parse(fulfillment.updatedAt)<Date.parse(previous.updatedAt)||fulfillment.updatedAt===previous.updatedAt&&Date.parse(fulfillment.triggeredAt)<Date.parse(previous.triggeredAt||previous.updatedAt);
   if(older||JSON.stringify(previous)===JSON.stringify(fulfillment)||fulfillment.updatedAt===previous.updatedAt&&!active(previous)&&active(fulfillment))return {duplicate:true};
  }
  if(!previous&&Object.keys(job.message.fulfillments||{}).length>=100)throw fault(503,'Shipment history needs review');
  const message={...job.message,fulfillments:{...job.message.fulfillments,[fulfillment.id]:fulfillment}};
  const {data:saved,error:saveError}=await db.from('shopify_survey_emails').update({message}).eq('id',job.id).eq('message',JSON.stringify(job.message)).select('id').maybeSingle();
  if(saveError)throw saveError;if(saved)return {saved:true};
 }
 throw fault(503,'Shipment update is busy; retry');
}
export function shippingForSet(survey,job){
 const lineId=survey?.shopify_line_item_id;if(!lineId)return {shipments:[],suggestion:null,needsSetCheck:false};
 const all=Object.values(job?.message?.fulfillments||{}).filter(f=>f.lineItems?.some(l=>l.lineId===lineId&&l.quantity>0));
 const shipments=all.map(f=>({id:f.id,active:active(f),status:f.status,shipmentStatus:f.shipmentStatus,carrier:f.carrier,tracking:f.tracking,updatedAt:f.updatedAt})).sort((a,b)=>Date.parse(b.updatedAt)-Date.parse(a.updatedAt));
 const candidates=all.filter(f=>active(f)&&f.tracking.length);
 const lineSets=(job?.message?.sets||[]).filter(s=>s.lineId===lineId).length;
 // A partial shipment doesn't identify which personalized unit was packed.
 // Only prefill automatically when one shipment covers the entire line.
 const unambiguous=candidates.length===1&&candidates[0].lineItems.find(l=>l.lineId===lineId).quantity>=lineSets&&lineSets>0&&candidates[0].tracking.length===1;
 const suggestion=unambiguous?{carrier:candidates[0].carrier,tracking:candidates[0].tracking[0].number}:null;
 return {shipments,suggestion,needsSetCheck:candidates.length>0&&!unambiguous};
}
export function createTrackingWebhookRouter({db=supabase,getConfig=automationConfig}={}){
 const router=Router();
 router.post('/webhooks/shopify/fulfillments',raw({type:'application/json',limit:'2mb'}),async(req,res)=>{
  res.set('Cache-Control','no-store');const config=getConfig();
  if(!db||!config.enabled||!config.webhookSecret)return res.status(503).json({error:'Shipment sync is unavailable'});
  if(!verifyShopifyHmac(req.body,req.get('X-Shopify-Hmac-Sha256'),config.webhookSecret)||req.get('X-Shopify-Shop-Domain')?.toLowerCase()!==config.shop)return res.status(401).json({error:'Invalid webhook'});
  if(!['fulfillments/create','fulfillments/update'].includes(req.get('X-Shopify-Topic')))return res.status(400).json({error:'Unsupported shipment topic'});
  try{let payload;try{payload=JSON.parse(req.body.toString('utf8'));}catch{throw fault(400,'Invalid JSON');}
   const result=await saveFulfillment(db,config,payload,req.get('X-Shopify-Triggered-At'));console.info('Shopify shipment webhook processed',{topic:req.get('X-Shopify-Topic'),result:result.saved?'saved':result.duplicate?'duplicate':result.ignored});res.json({accepted:true,...result});
  }catch(error){if(!error.status)console.error('Shipment sync failed',{code:error.code||'unknown'});res.status(error.status||503).json({error:error.status?error.message:'Could not store shipment; retry'});}
 });return router;
}
