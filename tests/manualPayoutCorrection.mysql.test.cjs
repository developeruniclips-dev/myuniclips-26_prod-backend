'use strict';
const test=require('node:test'),a=require('node:assert/strict'),crypto=require('node:crypto');
let d;test.beforeEach(async()=>{d=await require('./fixtures/paystackPayoutMysql.cjs').database();});test.afterEach(async()=>{if(d)await d.close();d=null;});
const policy=(patch={})=>require('../src/services/nigeriaPayouts/security').policy({...require('../src/services/nigeriaPayouts/approvedPolicy').businessRules,feeReserveMinor:0,feesVerifiedThrough:'2026-12-31',calendar:{version:'SYNTHETIC-BOUNDED-2026',coverageFrom:'2026-11-01',coverageThrough:'2026-12-31',approvalReference:'SYNTHETIC-NOT-OFFICIAL-EVIDENCE',holidays:[]},...patch});
async function overdue(){await d.setup();d.state.time=Date.UTC(2026,11,30,12);const p=policy(),api=d.make({policy:p});await api.prepareScheduled();return {p,api,s:await api.summary(d.owner,50)};}
test('missed cycle and unavailable future forecast retain manual eligibility and all historical records',async()=>{
 const before=await d.snapshot(d.sc),{api,s}=await overdue();a.equal(s.availableMinor,105000);a.equal(s.overdueAvailableMinor,105000);a.equal(s.oldestAvailableScheduledDate,'2026-12-10');a.equal(s.eligible,true);a.equal(s.reason,null);a.equal(s.nextScheduledDate,null);a.equal(s.schedulingWarning,'NG_PAYOUT_CALENDAR_COVERAGE_REQUIRED');a.equal(s.currentCalendarReason,null);a.equal(s.feeReason,null);
 const old=s.history[0],input={...d.input(old),note:'Synthetic cancellation of unattempted old instruction'};await api.cancel(d.owner,input,await d.fresh('cancel',input,d.owner,api));
 const [[cancelled]]=await d.pool.query('SELECT * FROM ng_payouts WHERE id=?',[old.id]);await api.prepareScheduled();a.equal((await api.summary(d.owner,50)).history.length,1);
 const fresh=await d.propose(105000,api);a.notEqual(fresh.id,old.id);a.notEqual(fresh.reference,old.reference);a.equal(fresh.batchId,null);a.deepEqual((await d.pool.query('SELECT * FROM ng_payouts WHERE id=?',[old.id]))[0][0],cancelled);
 const reserved=await d.authorize(fresh,api);a.equal(reserved.state,'reserved');a.equal((await api.summary(d.owner,50)).availableMinor,0);a.deepEqual(await d.snapshot(d.sc),before);a.equal(d.state.postCalls,0);
 const [[events]]=await d.pool.query("SELECT COUNT(*) n FROM ng_payout_events WHERE payout_id=? AND action='payout_cancelled'",[old.id]);a.equal(Number(events.n),1);
});
test('backend successor marks a stale proposal explicitly; authenticated cancellation and fresh proposal preserve old release binding',async()=>{
 const {api,s,p}=await overdue(),old=s.history[0],config={...d.w.f.config(),releaseDigest:'f'.repeat(64)},successor=d.make({policy:p,config});
 a.equal((await successor.summary(d.owner,50)).history[0].authorizationUnavailableReason,'NG_PAYOUT_STATE_CHANGED');await a.rejects(d.authorize(old,successor),{code:'NG_PAYOUT_STATE_CHANGED'});
 const i={...d.input(old),note:'Synthetic stale-release cancellation'};await a.rejects(successor.cancel(d.owner,i,'0'.repeat(64)),{code:'NG_PAYOUT_FRESH_AUTH_REQUIRED'});await successor.cancel(d.owner,i,await d.fresh('cancel',i,d.owner,successor));
 const q=await d.propose(105000,successor);a.equal(q.authorizationUnavailableReason,null);await d.authorize(q,successor);const [[r]]=await d.pool.query('SELECT release_digest,state FROM ng_payouts WHERE id=?',[old.id]);a.equal(r.release_digest,d.w.f.config().releaseDigest);a.equal(r.state,'cancelled');a.equal(d.state.postCalls,0);
});
test('future forecast warning never masks expired current fees, uncovered today, or a nonworking day',async()=>{
 const {p}=await overdue();let api=d.make({policy:policy({feesVerifiedThrough:'2026-12-29'})}),s=await api.summary(d.owner,50);a.equal(s.eligible,false);a.equal(s.reason,'NG_PAYOUT_FEE_SCHEDULE_REVIEW_REQUIRED');await a.rejects(d.propose(105000,api),{code:s.reason});
 d.state.time=Date.UTC(2027,0,4,12);api=d.make({policy:p});s=await api.summary(d.owner,50);a.equal(s.eligible,false);a.equal(s.currentCalendarReason,'NG_PAYOUT_CALENDAR_COVERAGE_REQUIRED');
 d.state.time=Date.UTC(2026,11,27,12);s=await api.summary(d.owner,50);a.equal(s.eligible,false);a.equal(s.reason,'NG_PAYOUT_NOT_A_WORKING_DAY');a.equal(d.state.postCalls,0);
});
test('immature and original recovery-protected earnings remain unavailable despite independent future forecasting',async()=>{
 await d.setup();d.state.time=Date.UTC(2026,10,18,12);let api=d.make({policy:policy()});await api.prepareScheduled();a.equal((await api.summary(d.owner,50)).availableMinor,0);await a.rejects(d.release(105000,api),{code:'NG_PAYOUT_HOLD_PERIOD'});
 const protectedSale=await d.scope({subjectId:3841});await d.w.submit(protectedSale);await d.w.publish(protectedSale);await d.w.buy(protectedSale);
 const [[protectedAllocation]]=await d.pool.query('SELECT * FROM paystack_ng_allocations WHERE subject_id=3841');a.equal(Number(protectedAllocation.purchase_id),2);
 d.state.time=Date.UTC(2026,11,30,12);await api.prepareScheduled();const s=await api.summary(d.owner,50);a.equal(s.availableMinor,105000);a.equal(s.financialHeldMinor,105000);a.equal(s.allocations.find(r=>r.purchaseId===2).availableMinor,0);await a.rejects(d.propose(210000,api),{code:'NG_PAYOUT_INSUFFICIENT_AVAILABLE_EARNINGS'});a.equal(d.state.postCalls,0);
});
