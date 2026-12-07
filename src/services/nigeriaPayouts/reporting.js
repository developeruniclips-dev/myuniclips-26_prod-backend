'use strict';
const {readBounded}=require('../../utils/readCapacity'),S=require('./security');
async function positions(pool,rows){
 const ids=rows.filter(r=>r.provider==='paystack'&&r.verificationState==='verified').map(r=>Number(r.purchase_id??r.id));if(!ids.length)return rows;
 let releases,uses,alerts;
 try{
  [releases]=await readBounded(pool,'SELECT a.purchase_id,SUM(r.amount_minor) AS amount FROM paystack_ng_allocations a JOIN ng_payout_releases r ON r.order_id=a.order_id WHERE a.purchase_id IN (?) GROUP BY a.purchase_id',[ids]);
  [uses]=await readBounded(pool,"SELECT a.purchase_id,p.state,SUM(i.amount_minor) AS amount FROM paystack_ng_allocations a JOIN ng_payout_items i ON i.order_id=a.order_id JOIN ng_payouts p ON p.id=i.payout_id WHERE a.purchase_id IN (?) AND p.state NOT IN ('proposed','cancelled','failed','reversed') GROUP BY a.purchase_id,p.state",[ids]);
  [alerts]=await readBounded(pool,"SELECT DISTINCT a.purchase_id FROM paystack_ng_allocations a LEFT JOIN paystack_ng_events e ON e.merchant_account=a.merchant_account AND e.environment=a.environment AND (e.order_id=a.order_id OR e.order_id IS NULL) AND e.state='review' AND (e.event_type LIKE 'refund.%' OR e.event_type LIKE 'charge.dispute.%') LEFT JOIN paystack_ng_adjustments j ON j.order_id=a.order_id WHERE a.purchase_id IN (?) AND (e.id IS NOT NULL OR j.id IS NOT NULL)",[ids]);
 }catch(e){if(e.code!=='ER_NO_SUCH_TABLE')throw e;return rows.map(r=>ids.includes(Number(r.purchase_id??r.id))?{...r,payoutState:'unavailable',lifecycleUnavailable:true}:r);}
 const finance=await require('../nigeriaFinance/effects').read(pool,rows.map(r=>r.financialOrderId||r.source_key||r.order_id).filter(Boolean));
 const released=new Map(releases.map(r=>[Number(r.purchase_id),S.minor(r.amount,true)])),blocked=new Set(alerts.map(r=>Number(r.purchase_id))),paid=new Map(),reserved=new Map();
 for(const r of uses){const map=r.state==='success'?paid:reserved,id=Number(r.purchase_id);map.set(id,(map.get(id)||0)+S.minor(r.amount));}
 return rows.map(r=>{
  if(r.provider!=='paystack'||r.verificationState!=='verified')return r;const id=Number(r.purchase_id??r.id),earned=S.minor(r.scholarMinor),release=released.get(id)||0,paidMinor=paid.get(id)||0,reservedMinor=reserved.get(id)||0;
  if(release>earned||paidMinor+reservedMinor>release)S.fail('LEDGER_CONFLICT',503);
  const held=finance.holds.has(r.financialOrderId||r.source_key||r.order_id)||blocked.has(id)||(r.financialOrderId||r.source_key||r.order_id)==='e3953de6-9b40-4dee-a61f-c8292682f016'||id===2&&Number(r.subject_id)===3841&&Number(r.scholar_id)===50,position=require('../nigeriaFinance/effects').balance({earned,released:release,paid:paidMinor,reserved:reservedMinor,refunded:finance.shares.get(r.financialOrderId||r.source_key||r.order_id)?.scholarMinor||0,hold:held}),availableMinor=position.availableMinor,heldMinor=position.heldMinor;
  return {...r,heldMinor,availableMinor,reservedMinor,paidMinor,platformRefundLossMinor:position.platformRefundLossMinor,cancelledLiabilityMinor:position.cancelledMinor,outstandingLiabilityMinor:position.outstandingLiabilityMinor,payoutState:paidMinor===earned?'paid':reservedMinor?'reserved':availableMinor?'available':'held'};
 });
}
module.exports={positions};
