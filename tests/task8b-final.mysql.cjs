'use strict';
const test=require('node:test'),a=require('node:assert/strict'),crypto=require('node:crypto');let d;
test.beforeEach(async()=>{d=await require('./fixtures/paystackPayoutMysql.cjs').database();});test.afterEach(async()=>{if(d)await d.close();});
test('real disposable ledger accepts 750/1050/2100/3000/4200, preserves reservations and provider-only minimum',async()=>{
 await d.setup();for(let i=0;i<3;i++){const sc=await d.scope();await d.w.submit(sc);await d.w.publish(sc);await d.w.buy(sc);}
 const [allocations]=await d.pool.query('SELECT * FROM paystack_ng_allocations ORDER BY order_id');
 for(const r of allocations){const i={orderId:r.order_id,amountMinor:105000,releaseId:crypto.randomUUID(),note:'Synthetic full liability release for no-minimum qualification'};await d.service.release(d.owner,i,await d.fresh('release',i));}
 a.equal((await d.service.summary(d.scholar)).availableMinor,420000);
 for(const amount of [75000,105000,210000,300000,420000]){const p=await d.propose(amount),r=await d.authorize(p);a.equal(r.amountMinor,amount);a.equal((await d.service.summary(d.scholar)).reservedMinor,amount);const cancel={...d.input(r),note:'Synthetic reservation regression; no provider submission'};await d.service.cancel(d.owner,cancel,await d.fresh('cancel',cancel));a.equal((await d.service.summary(d.scholar)).availableMinor,420000);}
 await a.rejects(d.propose(4999),{code:'NG_PAYOUT_PROVIDER_MINIMUM'});await a.rejects(d.propose(0),{code:'NG_PAYOUT_AMOUNT_INVALID'});a.equal((await d.service.summary(d.scholar)).outstandingLiabilityMinor,420000);a.equal(d.state.postCalls,0);
});
test('scheduled single-sale earnings of 1050 are included idempotently; later immature sale waits',async()=>{
 const policy=require('../src/services/nigeriaPayouts/security').policy({...require('../src/services/nigeriaPayouts/approvedPolicy').businessRules,feeReserveMinor:0,feesVerifiedThrough:'2028-12-31',calendar:{version:'synthetic',coverageFrom:'2026-01-01',coverageThrough:'2028-12-31',approvalReference:'SYNTHETIC-NOT-PRODUCTION',holidays:[]}}),api=d.make({policy});
 await d.setup();d.state.time=Date.UTC(2026,11,10,8);await Promise.all([api.prepareScheduled(),api.prepareScheduled()]);const r=await api.summary(d.scholar);a.equal(r.history.length,1);a.equal(r.history[0].amountMinor,105000);a.equal(new Date(r.history[0].scheduledDate).toISOString().slice(0,10),'2026-12-10');a.equal(r.forecast.amountMinor,105000);a.equal(d.state.postCalls,0);
});
