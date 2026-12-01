'use strict';
async function read(db,orders){if(!orders.length)return {shares:new Map(),holds:new Set()};try{
 const [effects]=await db.query('SELECT order_id,SUM(scholar_minor) AS scholar_minor,SUM(gross_minor) AS gross_minor FROM ng_finance_effects WHERE order_id IN (?) GROUP BY order_id',[orders]);
 const [holds]=await db.query("SELECT DISTINCT order_id FROM ng_finance_cases WHERE order_id IN (?) AND kind IN ('refund','dispute','security') AND state<>'resolved'",[orders]);
 const [inbox]=await db.query("SELECT order_id FROM ng_finance_inbox WHERE state='pending' AND (order_id IN (?) OR order_id IS NULL) LIMIT 10001",[orders]);if(inbox.length>10000)require('./common').fail('INBOX_CAPACITY',503);const pending=inbox.some(e=>!e.order_id)?orders:inbox.map(e=>e.order_id);
 return {shares:new Map(effects.map(e=>[e.order_id,{scholarMinor:Number(e.scholar_minor),grossMinor:Number(e.gross_minor)}])),holds:new Set([...holds.map(e=>e.order_id),...pending])};
 }catch(e){if(e.code!=='ER_NO_SUCH_TABLE')throw e;return {shares:new Map(),holds:new Set()};}}
function balance({earned,released,paid,reserved,refunded=0,hold=false}){
 if(![earned,released,paid,reserved,refunded].every(Number.isSafeInteger)||Math.min(earned,released,paid,reserved,refunded)<0||refunded>earned||paid+reserved>released||released>earned)require('./common').fail('LEDGER_CONFLICT',503);
 const cancelled=Math.min(refunded,earned-paid-reserved),remaining=earned-paid-reserved-cancelled,available=hold?0:Math.min(released-paid-reserved,remaining);
 return {cancelledMinor:cancelled,heldMinor:remaining-available,availableMinor:available,outstandingLiabilityMinor:earned-paid-cancelled,platformRefundLossMinor:Math.min(paid,refunded)};
}
async function assertClear(db,orderId){try{const [r]=await db.query("SELECT id FROM ng_finance_cases WHERE order_id=? AND kind IN ('refund','dispute','security') AND state<>'resolved' LIMIT 1",[orderId]),[h]=await db.query("SELECT digest FROM ng_finance_inbox WHERE state='pending' AND (order_id=? OR order_id IS NULL) LIMIT 1",[orderId]);if(r.length||h.length)throw Object.assign(Error('Financial review required'),{code:'PAYSTACK_PAYMENT_REVIEW_REQUIRED',status:409});}catch(e){if(e.code!=='ER_NO_SUCH_TABLE')throw e;}}
module.exports={read,balance,assertClear};
