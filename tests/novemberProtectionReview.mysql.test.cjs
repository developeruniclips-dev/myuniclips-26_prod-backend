'use strict';
// Separate assessment qualification. No exception to the protected allocation is installed.
const test=require('node:test'),a=require('node:assert/strict'),crypto=require('node:crypto');
test('the original protected allocation remains held while later ordinary sales of the same course mature; two eligible allocations combine without repeat release',async()=>{
 const d=await require('./fixtures/paystackPayoutMysql.cjs').database();try{
  await d.setup();const course=await d.scope({subjectId:3841});await d.w.submit(course);await d.w.publish(course);await d.w.buy(course);await d.w.buy(course,15);
  const [allocations]=await d.pool.query('SELECT * FROM paystack_ng_allocations ORDER BY purchase_id');a.equal(allocations.length,3);a.equal(Number(allocations[1].purchase_id),2);a.equal(Number(allocations[2].purchase_id),3);
  const before=await d.snapshot(course),policy=require('../src/services/nigeriaPayouts/security').policy({...require('../src/services/nigeriaPayouts/approvedPolicy').businessRules,feeReserveMinor:0,feesVerifiedThrough:'2026-12-31',calendar:{version:'SYNTHETIC-REVIEW-ONLY',coverageFrom:'2026-11-01',coverageThrough:'2026-12-31',approvalReference:'SYNTHETIC-NOT-OFFICIAL-CALENDAR',holidays:[]}}),api=d.make({policy});
  d.state.time=Date.UTC(2026,11,30,12);await api.prepareScheduled();let s=await api.summary(d.owner,50);
  a.equal(s.availableMinor,210000);a.equal(s.financialHeldMinor,105000);a.equal(s.allocations.find(r=>Number(r.purchaseId)===2).availableMinor,0);a.equal(s.allocations.find(r=>Number(r.purchaseId)===3).availableMinor,105000);
  const input={orderId:allocations[1].order_id,amountMinor:105000,releaseId:crypto.randomUUID(),note:'Synthetic refusal of protected original release'};
  await a.rejects(api.release(d.owner,input,await d.fresh('release',input,d.owner,api)),{code:'NG_PAYOUT_INSUFFICIENT_HELD_EARNINGS'});
  const [releases]=await d.pool.query('SELECT * FROM ng_payout_releases WHERE scholar_id=50 ORDER BY order_id');a.equal(releases.length,2);a.equal(releases.some(r=>r.order_id===allocations[1].order_id),false);
  const combined=await d.propose(210000,api),reserved=await d.authorize(combined,api);a.equal(reserved.amountMinor,210000);
  const [items]=await d.pool.query('SELECT order_id,amount_minor FROM ng_payout_items WHERE payout_id=? ORDER BY order_id',[reserved.id]);a.equal(items.length,2);a.equal(items.reduce((n,r)=>n+Number(r.amount_minor),0),210000);a.equal(items.some(r=>r.order_id===allocations[1].order_id),false);
  a.deepEqual((await d.pool.query('SELECT * FROM ng_payout_releases WHERE scholar_id=50 ORDER BY order_id'))[0],releases);a.deepEqual(await d.snapshot(course),before);a.equal(d.state.postCalls,0);
 }finally{await d.close();}
});
