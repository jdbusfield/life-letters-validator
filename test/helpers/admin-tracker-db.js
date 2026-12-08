const sid='10000000-0000-4000-8000-000000000001',oid='20000000-0000-4000-8000-000000000001',jid='30000000-0000-4000-8000-000000000001';
const now='2026-12-08T18:00:00.000Z';
export function fixture(){return {surveys:[{id:sid,status:'submitted',revision:9,submitted_order_id:oid,shopify_shop_domain:'test.myshopify.com',shopify_order_id:'123',order_reference:'#1001',customer_name:'Buyer',customer_email:'buyer@example.com',set_label:'Set 1',created_at:now,updated_at:now,expires_at:'2027-01-01',access_token_hash:'SECRET',draft:{childName:'Sample',cardColor:'blue',letters:{A:{word:'apple',isDefault:true}}}}],orders:[{id:oid,survey_id:sid,survey_revision:8,status:'submitted',pdf_url:'private:survey-pdfs/surveys/'+sid+'/cards-8/ready.pdf',pdf_generation_token:null,personalization_deleted_at:null,created_at:now,updated_at:now}],shopify_survey_emails:[{id:jid,shopify_order_id:'123',shopify_shop_domain:'test.myshopify.com',order_reference:'#1001',status:'sent',test_order:false,created_at:now,message:{customerName:'Buyer',sets:[{id:sid,purchasedAt:now}],reminders:{2:{status:'sent',sentAt:now,providerId:'SECRET_PROVIDER'}}}}],pdf_jobs:[{id:'40000000-0000-4000-8000-000000000001',order_id:oid,revision:8,state:'ready',updated_at:now}],survey_retention:[]};}
class Query{
 constructor(db,table){this.db=db;this.table=table;this.filters=[];this.mode='read';}
 select(){return this;}order(column){if(this.table==='survey_retention'&&column!=='survey_id')throw Error('survey_retention uses survey_id, not id');return this;}range(a,b){this.slice=[a,b];return this;}limit(n){return this.range(0,n-1);}
 eq(k,v){this.filters.push(r=>typeof r[k]==='object'?JSON.stringify(r[k])===(typeof v==='string'?v:JSON.stringify(v)):r[k]===v);return this;}
 neq(k,v){this.filters.push(r=>r[k]!==v);return this;}is(k,v){this.filters.push(r=>(r[k]??null)===v);return this;}
 update(v){this.mode='update';this.value=v;return this;}insert(v){this.mode='insert';this.value=v;return this;}maybeSingle(){this.single=true;return this;}
 then(resolve,reject){try{
  const rows=this.db.tables[this.table];if(!rows)throw Error('Unknown table '+this.table);
  if(this.mode==='insert'){
   if(rows.some(r=>r.first_webhook_id===this.value.first_webhook_id&&r.first_webhook_id))return Promise.resolve({data:null,error:{code:'23505'}}).then(resolve,reject);
   rows.push(structuredClone(this.value));return Promise.resolve({data:null,error:null}).then(resolve,reject);
  }
  if(this.mode==='update'&&this.table==='orders'&&this.db.beforeOrderWrite){this.db.beforeOrderWrite(this.db);this.db.beforeOrderWrite=null;}
  let data=rows.filter(r=>this.filters.every(f=>f(r)));
  if(this.mode==='update')for(const row of data){Object.assign(row,structuredClone(this.value));if(this.table==='orders'&&row.status==='shipped'&&!row.shipped_at){row.shipped_at=now;this.db.tables.survey_retention.push({id:sid,survey_id:sid,order_id:oid,shipped_at:now,delete_after:new Date(Date.parse(now)+90*86400000).toISOString(),state:'scheduled'});}}
  if(this.slice)data=data.slice(this.slice[0],this.slice[1]+1);
  return Promise.resolve({data:structuredClone(this.single?(data[0]||null):data),error:null}).then(resolve,reject);
 }catch(e){return Promise.reject(e).then(resolve,reject);}}
}
export function db(){return {tables:fixture(),from(table){return new Query(this,table);}};}
