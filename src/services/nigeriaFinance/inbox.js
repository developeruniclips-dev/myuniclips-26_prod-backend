'use strict';
const S=require('./common');
function install({api,config}){
 const {tx,now,one}=api._internal;
 async function webhook(raw,headers){require('../paystackNigeria/webhooks').authenticate(raw,headers,config);const envelope=require('../paystackNigeria/transportJson').decode(raw),d=envelope.data;if(!/^refund\.(pending|processing|needs-attention|failed|processed)$|^charge\.dispute\.(create|remind|resolve)$/.test(envelope.event||'')||!d||d.domain!=='live'||String(d.integration)!==config.merchantAccount)S.fail('WEBHOOK_SCOPE',400);
  const reference=String(d.transaction_reference||d.transaction?.reference||d.transaction?.id||d.transaction||'');if(!/^[A-Za-z0-9_.:-]{1,100}$/.test(reference))S.fail('WEBHOOK_REFERENCE_INVALID',400);
  // Only authenticated event metadata is retained. Payload status does not settle a refund.
  await tx(async db=>{const found=await one(db,"SELECT DISTINCT o.id FROM paystack_ng_orders o LEFT JOIN paystack_ng_transactions t ON t.order_id=o.id WHERE o.merchant_account=? AND o.environment='live' AND (o.reference=? OR t.provider_transaction_id=?) LIMIT 1",[config.merchantAccount,reference,reference]);await db.query('INSERT IGNORE INTO ng_finance_inbox(digest,order_id,event_type,reference,created_at) VALUES(?,?,?,?,?)',[S.hash(raw.toString('utf8')),found?.id||null,envelope.event,reference,now()]);});return {queued:true};
 }
 async function inbox(claims,q={}){return tx(async d=>{await S.actor(d,claims,['Admin','SuperAdmin']);const p=S.paging(q),count=await one(d,"SELECT COUNT(*) AS n FROM ng_finance_inbox WHERE state='pending'"),[rows]=await d.query("SELECT digest,event_type,reference,created_at,attempts FROM ng_finance_inbox WHERE state='pending' ORDER BY created_at,digest LIMIT ? OFFSET ?",[p.limit,p.offset]);return {rows,total:Number(count.n),...p};});}
 return {webhook,inbox};
}
module.exports={install};
