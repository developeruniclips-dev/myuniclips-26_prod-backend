'use strict';
// Synthetic copies of the approved identity tuple; never production credentials
// or a provider connection. Only this disposable fixture is rewritten when seeded.
const test=require('node:test'),a=require('node:assert/strict'),crypto=require('node:crypto'),R=require('../src/services/nigeriaPayouts/recoveryReconciliation');
test('reconciled original stays manual-only; fresh authentication releases once and previously paid principal stays consumed',async()=>{
 const d=await require('./fixtures/paystackPayoutMysql.cjs').database({subjectId:3841,merchantAccount:'2082610'});try{
  await d.setup();await d.release();d.state.status='success';await d.execute(await d.authorize(await d.propose(105000)));
  await d.w.buy(d.sc,15);const [[old]]=await d.pool.query('SELECT * FROM paystack_ng_allocations WHERE purchase_id=2');a(old);
  const order='e3953de6-9b40-4dee-a61f-c8292682f016',ref='psng-'+order,db=await d.pool.getConnection();
  try{
   await db.query('SET FOREIGN_KEY_CHECKS=0');
   const [tables]=await db.query("SELECT TABLE_NAME t FROM information_schema.columns WHERE TABLE_SCHEMA=DATABASE() AND COLUMN_NAME='order_id'");
   for(const {t}of tables){a(/^[a-z_]+$/.test(t));await db.query('UPDATE `'+t+'` SET order_id=? WHERE order_id=?',[order,old.order_id]);}
   await db.query('UPDATE paystack_ng_orders SET id=?,reference=? WHERE id=?',[order,ref,old.order_id]);
   await db.query('UPDATE paystack_ng_transactions SET reference=?,provider_transaction_id=? WHERE order_id=?',[ref,'6751484983',order]);
   await db.query('UPDATE subject_purchases SET transaction_id=? WHERE id=2',[ref]);
   await db.query('UPDATE course_sale_proofs SET source_key=?,provider_reference=?,provider_transaction_id=? WHERE purchase_id=2',[order,ref,'6751484983']);
  }finally{await db.query('SET FOREIGN_KEY_CHECKS=1');db.release();}
  const before=await d.snapshot(d.sc),[[paid]]=await d.pool.query("SELECT * FROM ng_payouts WHERE state='success'");
  const policy=require('../src/services/nigeriaPayouts/security').policy(require('./fixtures/operational/ng-permanent-review-candidate.json')),api=d.make({policy});d.state.time=Date.UTC(2027,0,10,12);
  await api.prepareScheduled();let s=await api.summary(d.owner,50),row=s.allocations.find(x=>x.orderId===order);
  a.equal(row.manualRecoveryReleaseRequired,true);a.equal(row.financialHold,false);a.equal(s.heldMinor,105000);a.equal(s.paidMinor,105000);a.equal(s.availableMinor,0);
  a.equal(s.history.length,1);a.equal(d.state.postCalls,1);await a.rejects(d.propose(105000,api),{code:'NG_PAYOUT_INSUFFICIENT_AVAILABLE_EARNINGS'});
  const input={orderId:order,amountMinor:105000,releaseId:crypto.randomUUID(),note:'Synthetic owner reviewed bank-credit reconciliation'};
  await a.rejects(api.release(d.admin,input,null));await a.rejects(api.release(d.owner,input,null),{code:'NG_PAYOUT_FRESH_AUTH_REQUIRED'});
  await api.release(d.owner,input,await d.fresh('release',input,d.owner,api));s=await api.summary(d.owner,50);a.equal(s.availableMinor,105000);a.equal(s.paidMinor,105000);
  const other={...input,releaseId:crypto.randomUUID()};await a.rejects(api.release(d.owner,other,await d.fresh('release',other,d.owner,api)),{code:'NG_PAYOUT_INSUFFICIENT_HELD_EARNINGS'});
  const p=await d.propose(105000,api);a.equal(p.amountMinor,105000);await a.rejects(d.propose(210000,api));
  const [[event]]=await d.pool.query("SELECT details FROM ng_payout_events WHERE action='earnings_released' ORDER BY id DESC LIMIT 1");const details=typeof event.details==='string'?JSON.parse(event.details):event.details;a.deepEqual(details.recoveryReconciliation,R.evidence);
  a.deepEqual((await d.pool.query('SELECT * FROM ng_payouts WHERE id=?',[paid.id]))[0][0],paid);a.deepEqual(await d.snapshot(d.sc),before);a.equal(d.state.postCalls,1);
 }finally{await d.close();}
});
