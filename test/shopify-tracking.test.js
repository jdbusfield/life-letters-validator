import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import express from 'express';
import {fulfillmentRecord,saveFulfillment,shippingForSet,createTrackingWebhookRouter,trackingLink} from '../lib/shopifyTracking.js';
import {db} from './helpers/admin-tracker-db.js';
import {deriveSet} from '../lib/adminTracker.js';
const config={enabled:true,shop:'test.myshopify.com',productIds:['77'],webhookSecret:'test-signing-key'};
const payload=(extra={})=>({id:456,order_id:123,status:'success',updated_at:'2026-12-14T20:00:00Z',tracking_company:'USPS',tracking_numbers:['9400000000000000000000'],line_items:[{id:789,quantity:1,product_id:77}],...extra});
function database(){const d=db();d.tables.surveys[0].shopify_line_item_id='789';d.tables.shopify_survey_emails[0].message.sets[0].lineId='789';return d;}
test('signed shipment metadata excludes customer details and unsafe URLs',()=>{
 const f=fulfillmentRecord(payload({email:'PRIVATE',destination:{address1:'PRIVATE'},tracking_urls:['javascript:bad']}));
 assert.equal(JSON.stringify(f).includes('PRIVATE'),false);assert.match(f.tracking[0].url,/^https:\/\/tools.usps.com\//);
 assert.equal(trackingLink('Unknown','123','https://evil.test/track'),null);
 assert.equal(trackingLink('Unknown','123','https://tools.usps.com.evil.test'),null);
 assert.throws(()=>fulfillmentRecord(payload({id:999999999999999999})),e=>e.status===400);
});
test('fulfillment updates are durable, duplicate-safe, ignore old events, preserve reminders and never mark shipped',async()=>{
 const d=database(),before=structuredClone(d.tables.orders),reminders=structuredClone(d.tables.shopify_survey_emails[0].message.reminders);
 assert.deepEqual(await saveFulfillment(d,config,payload()),{saved:true});
 assert.deepEqual(await saveFulfillment(d,config,payload()),{duplicate:true});
 assert.deepEqual(await saveFulfillment(d,config,payload({updated_at:'2026-12-13',tracking_numbers:['OLD']})),{duplicate:true});
 const state=d.tables.shopify_survey_emails[0].message;
 assert.deepEqual(state.reminders,reminders);assert.deepEqual(d.tables.orders,before);assert.equal(d.tables.survey_retention.length,0);
 const set=deriveSet({survey:d.tables.surveys[0],order:d.tables.orders[0],job:d.tables.shopify_survey_emails[0]});assert.equal(set.stage,3);assert.equal(set.shipping.suggestion.tracking,'9400000000000000000000');
});
test('cancelled/replaced labels stay in history but cannot prefill tracking, including stale replays',async()=>{
 const d=database();await saveFulfillment(d,config,payload());await saveFulfillment(d,config,payload({status:'cancelled',updated_at:'2026-12-14T21:00:00Z'}));
 await saveFulfillment(d,config,payload());let s=shippingForSet(d.tables.surveys[0],d.tables.shopify_survey_emails[0]);assert.equal(s.suggestion,null);assert.equal(s.shipments[0].active,false);
 await saveFulfillment(d,config,payload({id:457,tracking_numbers:['NEW'],updated_at:'2026-12-14T22:00:00Z'}));s=shippingForSet(d.tables.surveys[0],d.tables.shopify_survey_emails[0]);assert.equal(s.shipments.length,2);assert.equal(s.suggestion.tracking,'NEW');
});
test('partial multi-set fulfillments never guess which child belongs to a package',async()=>{
 const d=database(),job=d.tables.shopify_survey_emails[0];job.message.sets.push({id:'other',lineId:'789'});
 await saveFulfillment(d,config,payload());let s=shippingForSet(d.tables.surveys[0],job);assert.equal(s.needsSetCheck,true);assert.equal(s.suggestion,null);
 await saveFulfillment(d,config,payload({line_items:[{id:789,quantity:2}],updated_at:'2026-12-14T22:00:00Z'}));s=shippingForSet(d.tables.surveys[0],job);assert.equal(s.needsSetCheck,false);assert.ok(s.suggestion);
 const unrelated={...d.tables.surveys[0],shopify_line_item_id:'999'};assert.equal(shippingForSet(unrelated,job).shipments.length,0);
});
test('updates do not cross store boundaries and retry when an eligible paid order is not provisioned',async()=>{
 const d=database();assert.deepEqual(await saveFulfillment(d,config,payload({line_items:[{id:999,product_id:888,quantity:1}]})),{ignored:'unrelated_line_items'});
 await assert.rejects(saveFulfillment(d,{...config,shop:'other.myshopify.com'},payload()),e=>e.status===503);
 d.tables.shopify_survey_emails[0].test_order=true;assert.deepEqual(await saveFulfillment(d,config,payload()),{ignored:'test_order'});
});
test('webhook checks raw HMAC, store, topic and JSON before writing',async()=>{
 const d=database(),app=express().use(createTrackingWebhookRouter({db:d,getConfig:()=>config}));const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
 const body=JSON.stringify(payload()),url='http://127.0.0.1:'+server.address().port+'/webhooks/shopify/fulfillments';
 const request=(headers={})=>fetch(url,{method:'POST',body,headers:{'Content-Type':'application/json','X-Shopify-Shop-Domain':config.shop,'X-Shopify-Topic':'fulfillments/create','X-Shopify-Hmac-Sha256':createHmac('sha256',config.webhookSecret).update(body).digest('base64'),...headers}});
 try{assert.equal((await request({'X-Shopify-Hmac-Sha256':'bad'})).status,401);assert.equal((await request({'X-Shopify-Shop-Domain':'other.myshopify.com'})).status,401);assert.equal((await request({'X-Shopify-Topic':'orders/paid'})).status,400);assert.equal(d.tables.shopify_survey_emails[0].message.fulfillments,undefined);assert.equal((await request()).status,200);assert.equal((await (await request({'X-Shopify-Topic':'fulfillments/update'})).json()).duplicate,true);}finally{await new Promise(r=>server.close(r));}
});

test('a missing email job or unknown fulfillment status cannot break the dashboard or suggest tracking',()=>{
 assert.deepEqual(shippingForSet({shopify_line_item_id:'789'},null),{shipments:[],suggestion:null,needsSetCheck:false});
 const job={message:{sets:[{lineId:'789'}],fulfillments:{456:fulfillmentRecord(payload({status:'unknown'}))}}};
 assert.equal(shippingForSet({shopify_line_item_id:'789'},job).suggestion,null);
});
