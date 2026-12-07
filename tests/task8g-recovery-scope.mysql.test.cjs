'use strict';
const test=require('node:test'),a=require('node:assert/strict');
test('new sale on original course supports ordinary release, reservation and independently verified payout',async()=>{
 let d;try{
  d=await require('./fixtures/paystackPayoutMysql.cjs').database({subjectId:3841});
  a.notEqual(Number(d.allocation.purchase_id),2);a.notEqual(d.allocation.order_id,'e3953de6-9b40-4dee-a61f-c8292682f016');
  const before=await d.snapshot(d.sc);await d.release();await d.setup();
  let r=await d.service.summary(d.scholar);a.equal(r.financialHeldMinor,0);a.equal(r.availableMinor,105000);
  const p=await d.authorize(await d.propose(105000));r=await d.service.summary(d.scholar);a.equal(r.reservedMinor,105000);a.equal(r.availableMinor,0);
  d.state.status='success';await d.execute(p);r=await d.service.summary(d.scholar);a.equal(r.paidMinor,105000);a.equal(r.outstandingLiabilityMinor,0);a.equal(d.state.postCalls,1);
  await a.rejects(d.execute(p));a.equal(d.state.postCalls,1);a.deepEqual(await d.snapshot(d.sc),before);
 }finally{if(d)await d.close();}
});
