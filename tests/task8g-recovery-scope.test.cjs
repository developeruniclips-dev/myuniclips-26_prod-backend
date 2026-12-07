'use strict';
const test=require('node:test'),a=require('node:assert/strict');
const {protect}=require('../src/services/nigeriaFinance/common'),{positions}=require('../src/services/nigeriaPayouts/reporting');
const original='e3953de6-9b40-4dee-a61f-c8292682f016';
test('only the exact original order/purchase stays protected from financial intervention',()=>{
 a.throws(()=>protect({id:original}),{code:'NG_FINANCE_COMPLETED_PILOT_PROTECTED'});
 a.throws(()=>protect({purchase_id:2,subject_id:3841,scholar_id:50}),{code:'NG_FINANCE_COMPLETED_PILOT_PROTECTED'});
 a.doesNotThrow(()=>protect({id:'new-order',purchase_id:3,subject_id:3841,scholar_id:50,buyer_id:15}));
 a.doesNotThrow(()=>protect({purchase_id:2,subject_id:8001,scholar_id:51}));
});
async function report({blocked=false,reserved=0,paid=0,refund=0,financeHold=false}={}){
 const pool={async query(sql){sql=typeof sql==='string'?sql:sql.sql;
  if(sql.includes('SUM(r.amount_minor)'))return [[{purchase_id:2,amount:105000},{purchase_id:3,amount:105000}]];
  if(sql.includes('p.state,SUM'))return [[...(reserved?[{purchase_id:3,state:'pending',amount:reserved}]:[]),...(paid?[{purchase_id:3,state:'success',amount:paid}]:[])]];
  if(sql.includes('SELECT DISTINCT a.purchase_id'))return [blocked?[{purchase_id:3}]:[]];
  if(sql.includes('SUM(scholar_minor)'))return [refund?[{order_id:'new-order',scholar_minor:refund,gross_minor:refund}]:[]];
  if(sql.includes('SELECT DISTINCT order_id'))return [financeHold?[{order_id:'new-order'}]:[]];
  if(sql.includes('ng_finance_inbox'))return [[]];
  throw Error('Unexpected query');
 }};
 return positions(pool,[{id:2,provider:'paystack',verificationState:'verified',scholarMinor:105000,subject_id:3841,scholar_id:50,financialOrderId:original},{id:3,provider:'paystack',verificationState:'verified',scholarMinor:105000,subject_id:3841,scholar_id:50,financialOrderId:'new-order'}]);
}
test('new sale on the same course is available after release; original remains held and unchanged',async()=>{const [old,fresh]=await report();a.equal(old.heldMinor,105000);a.equal(old.availableMinor,0);a.equal(fresh.availableMinor,105000);a.equal(fresh.outstandingLiabilityMinor,105000);});
test('refund/dispute and independent financial holds still block the new sale',async()=>{for(const opts of [{blocked:true},{financeHold:true}]){const [,r]=await report(opts);a.equal(r.availableMinor,0);a.equal(r.heldMinor,105000);}});
test('reserved, paid and refunded amounts are never double counted',async()=>{let [,r]=await report({reserved:50000,paid:20000});a.equal(r.availableMinor,35000);a.equal(r.outstandingLiabilityMinor,85000);[,r]=await report({refund:105000});a.equal(r.availableMinor,0);a.equal(r.outstandingLiabilityMinor,0);});
