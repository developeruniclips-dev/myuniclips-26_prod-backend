'use strict';
const test=require('node:test'),a=require('node:assert/strict'),crypto=require('node:crypto');
let d;test.beforeEach(async()=>{d=undefined;d=await require('./fixtures/paystackPayoutMysql.cjs').database();});test.afterEach(async()=>{if(d)await d.close();});
const balance=()=>d.service.summary(d.scholar),pay=async(amount=50000)=>{await d.setup();await d.release();return d.authorize(await d.propose(amount));};
test('registered bank details remain optional for publication/sales/releases, mandatory only for a payout',async()=>{
 let s=await balance();a.equal(s.totalMinor,105000);a.equal(s.heldMinor,105000);a.equal(s.availableMinor,0);a.equal(s.destination,null);
 await d.release();s=await balance();a.equal(s.availableMinor,105000);await a.rejects(d.propose(),{code:'NG_PAYOUT_BANK_DETAILS_REQUIRED'});await d.setup();s=await balance();a.equal(s.eligible,true);a.equal(d.state.emails.length,1);
});
test('unapproved policy and disabled execution refuse release/proposal without affecting earnings or bank setup',async()=>{
 const api=d.make({policy:null});await d.setup();await a.rejects(d.release(105000,api),{code:'NG_PAYOUT_POLICY_UNAPPROVED'});a.equal((await api.summary(d.scholar)).policyApproved,false);d.state.executionEnabled=false;await a.rejects(d.release(),{code:'NG_PAYOUT_DISABLED'});a.equal((await balance()).heldMinor,105000);
});
test('partial and complete payouts preserve allocations, ordinals, proofs and integer liability accounting',async()=>{
 const before=await d.snapshot(d.sc),p=await pay(50000);let s=await balance();a.equal(s.availableMinor,55000);a.equal(s.reservedMinor,50000);a.equal(s.outstandingLiabilityMinor,105000);
 d.state.status='success';await d.execute(p);s=await balance();a.equal(s.paidMinor,50000);a.equal(s.outstandingLiabilityMinor,55000);a.equal(s.history[0].bankReceiptState,'unconfirmed');
 const second=await d.authorize(await d.propose(55000));d.state.status='success';await d.execute(second);s=await balance();a.equal(s.paidMinor,105000);a.equal(s.outstandingLiabilityMinor,0);a.deepEqual(await d.snapshot(d.sc),before);
});
test('request idempotency rejects changed amount and concurrent proposals cannot reserve the same money twice',async()=>{
 await d.setup();await d.release();const i={requestKey:crypto.randomUUID(),scholarId:50,amountMinor:80000},p=await d.service.propose(d.admin,i);a.equal((await d.service.propose(d.admin,i)).id,p.id);await a.rejects(d.service.propose(d.admin,{...i,amountMinor:70000}),{code:'NG_PAYOUT_IDEMPOTENCY_CONFLICT'});
 const q=await d.propose(80000),ip=d.input(p),iq=d.input(q),pp=await d.fresh('authorize',ip),pq=await d.fresh('authorize',iq);
 const r=await Promise.allSettled([d.service.authorize(d.owner,ip,pp),d.service.authorize(d.owner,iq,pq)]);a.equal(r.filter(x=>x.status==='fulfilled').length,1);a.equal((await balance()).reservedMinor,80000);
});
test('insufficient held/available earnings and amount/provider overrides fail closed',async()=>{
 await a.rejects(d.release(105001),{code:'NG_PAYOUT_INSUFFICIENT_HELD_EARNINGS'});await d.setup();await a.rejects(d.propose(),{code:'NG_PAYOUT_INSUFFICIENT_AVAILABLE_EARNINGS'});await d.release();for(const amount of [-1,0,1.5,Number.MAX_SAFE_INTEGER+1])await a.rejects(d.propose(amount));
 await a.rejects(d.service.propose(d.admin,{requestKey:crypto.randomUUID(),scholarId:50,amountMinor:50000,currency:'EUR'}),{code:'NG_PAYOUT_INPUT_INVALID'});
});
test('Admin, Scholar, forged roles, revoked sessions and replayed/wrong action proofs cannot authorize transfers',async()=>{
 const p=await pay(),input=d.input(p);for(const who of [d.admin,d.scholar,d.learner])await a.rejects(d.service.execute(who,input,'x'.repeat(64)),{code:'NG_PAYOUT_AUTHORITY_REQUIRED'});
 const proof=await d.fresh('execute',input);await a.rejects(d.service.execute(d.owner,{...input,version:99},proof),{code:'NG_PAYOUT_FRESH_AUTH_REQUIRED'});
 await d.service.execute(d.owner,input,proof);await a.rejects(d.service.execute(d.owner,input,proof),{code:'NG_PAYOUT_FRESH_AUTH_REQUIRED'});a.equal(d.state.postCalls,1);
 await d.pool.query('UPDATE users SET refresh_token=NULL WHERE id=4');await a.rejects(d.service.list(d.owner),{code:'NG_PAYOUT_SESSION_EXPIRED'});
});
test('insufficient Paystack funding includes fee budget, leaves reservation intact and never sends a transfer',async()=>{
 const p=await pay();d.state.funding=50999;await a.rejects(d.execute(p),{code:'NG_PAYOUT_INSUFFICIENT_PROVIDER_FUNDS'});a.equal(d.state.postCalls,0);a.equal((await balance()).reservedMinor,50000);
});
test('accepted transfer is pending, independent success is paid, independent bank receipt is separately recorded',async()=>{
 const p=await pay();await d.execute(p);let s=await balance();a.equal(s.paidMinor,0);a.equal(s.reservedMinor,50000);a.equal(s.history[0].state,'pending');
 d.state.remote.get(p.reference).status='success';const v=await d.service.verify(d.admin,p.id);a.equal(v.state,'success');a.equal(v.bankReceiptState,'unconfirmed');
 const i={...d.input(v),receiptState:'confirmed',evidenceReference:'Synthetic independently retained bank credit evidence'};await d.service.bankReceipt(d.owner,i,await d.fresh('bank-receipt',i));a.equal((await balance()).history[0].bankReceiptState,'confirmed');
});
test('provider timeout and restart reconcile by original reference and never POST again',async()=>{
 const p=await pay();d.state.failPost=true;await d.execute(p);a.equal((await balance()).history[0].state,'uncertain');d.state.failPost=false;const restarted=d.make();d.state.remote.get(p.reference).status='success';await restarted.maintenance();a.equal((await balance()).paidMinor,50000);a.equal(d.state.postCalls,1);await a.rejects(d.execute(p));a.equal(d.state.postCalls,1);
});
test('failed and reversed provider outcomes restore liabilities without deleting the original payout history',async()=>{
 const p=await pay();d.state.status='failed';await d.execute(p);a.equal((await balance()).availableMinor,105000);
 const q=await d.authorize(await d.propose(50000));d.state.status='success';await d.execute(q);d.state.remote.get(q.reference).status='reversed';await d.service.verify(d.admin,q.id);const s=await balance();a.equal(s.paidMinor,0);a.equal(s.availableMinor,105000);a.equal(s.outstandingLiabilityMinor,105000);a.equal(s.history.length,2);a.equal(s.history.find(x=>x.id===q.id).bankReceiptState,'contested');
});
test('duplicate/out-of-order signed webhooks queue independent verification and never regress a reversal',async()=>{
 const p=await pay();await d.execute(p);const raw=Buffer.from(JSON.stringify({event:'transfer.success',data:{reference:p.reference,amount:50000,currency:'NGN',domain:'live',integration:100043}}));
 const t=Math.floor(d.state.time/1000),headers={'paystack-signature':'t='+t+',v1=whk_synthetic:'+crypto.createHmac('sha512',d.w.f.webhookSecret).update(t+'.').update(raw).digest('hex')};
 await a.rejects(d.service.webhook(raw,{}),{code:'PAYSTACK_INVALID_SIGNATURE'});d.state.remote.get(p.reference).status='reversed';await d.service.webhook(raw,headers);await d.service.webhook(raw,headers);await d.service.maintenance();let s=await balance();a.equal(s.history[0].state,'reversed');d.state.remote.get(p.reference).status='success';await d.service.verify(d.admin,p.id);s=await balance();a.equal(s.history[0].state,'reversed');const [[n]]=await d.pool.query('SELECT COUNT(*) AS n FROM ng_payout_webhooks');a.equal(Number(n.n),1);a.equal(d.state.postCalls,1);
});
test('incorrect amount, currency, entity context, recipient or merchant evidence cannot mark earnings paid',async()=>{
 const p=await pay();await d.execute(p);for(const change of [{amount:50001},{currency:'EUR'},{domain:'test'},{integration:999},{recipient:{recipient_code:'RCP_other'}}]){d.state.mismatch=change;await a.rejects(d.service.verify(d.admin,p.id));a.equal((await balance()).paidMinor,0);}d.state.mismatch=null;
});
test('security report blocks payout redirection, snapshots stay immutable, and notification is queued/delivered',async()=>{
 const p=await pay(),[[before]]=await d.pool.query('SELECT destination_id,recipient_code FROM ng_payouts WHERE id=?',[p.id]);await d.service.reportSecurity(d.scholar,{note:'Synthetic unauthorized bank change report'});a.equal((await balance()).securityHold,true);await a.rejects(d.execute(p),{code:'NG_PAYOUT_SECURITY_HOLD'});a.equal(d.state.postCalls,0);a.equal(d.state.emails.at(-1).kind,'security_hold');const [[after]]=await d.pool.query('SELECT destination_id,recipient_code FROM ng_payouts WHERE id=?',[p.id]);a.deepEqual(after,before);await a.rejects(d.setup(),{code:'BANK_ALREADY_REGISTERED'});
});
test('changed bank recipient fingerprint is refused before any transfer POST',async()=>{const p=await pay();d.state.recipientChanged=true;await a.rejects(d.execute(p),{code:'NG_PAYOUT_RECIPIENT_MISMATCH'});a.equal(d.state.postCalls,0);});
test('OTP stays reserved, requires separate privileged proof, and is not treated as success',async()=>{
 const p=await pay();d.state.status='otp';const r=await d.execute(p);a.equal(r.state,'otp');a.equal((await balance()).paidMinor,0);const i=d.input(r);await d.service.execute(d.owner,i,await d.fresh('finalize',i),{otp:'123456'});a.equal(d.state.finalizeCalls,1);a.equal((await balance()).history[0].state,'pending');a.equal(d.state.postCalls,1);
});
test('cancel only before submission restores availability and cannot cancel uncertain/pending transfers',async()=>{
 const p=await pay(),i={...d.input(p),note:'Synthetic cancellation before external request'};await d.service.cancel(d.owner,i,await d.fresh('cancel',i));a.equal((await balance()).availableMinor,105000);const q=await d.authorize(await d.propose());await d.execute(q);const next=(await balance()).history.find(x=>x.id===q.id),j={...d.input(next),note:'Synthetic cannot cancel attempted transfer'};await a.rejects(d.service.cancel(d.owner,j,await d.fresh('cancel',j)),{code:'NG_PAYOUT_NO_BLIND_RETRY'});
});
test('unapproved or Finnish Scholars, revoked approval and adjusted purchases cannot become payable',async()=>{
 await d.release();await d.setup();await a.rejects(d.service.propose(d.admin,{requestKey:crypto.randomUUID(),scholarId:60,amountMinor:1}),{code:'NG_PAYOUT_APPROVED_NIGERIAN_SCHOLAR_REQUIRED'});await d.pool.query('UPDATE scholar_profile SET approved=0 WHERE user_id=50');await a.rejects(d.propose(),{code:'NG_PAYOUT_APPROVED_NIGERIAN_SCHOLAR_REQUIRED'});
});
const scheduledPolicy=()=>require('../src/services/nigeriaPayouts/security').policy({...require('../src/services/nigeriaPayouts/approvedPolicy').businessRules,feeReserveMinor:0,feesVerifiedThrough:'2027-12-31',calendar:{version:'synthetic-2026-2027',coverageFrom:'2026-01-01',coverageThrough:'2027-12-31',approvalReference:'SYNTHETIC-OFFICIAL-CALENDAR-ONLY',holidays:[]}});
async function moreSale(){const s=await d.scope();await d.w.submit(s);await d.w.publish(s);await d.w.buy(s);return s;}
test('approved scheduled policy carries below-minimum balances, automatically includes registered Scholars and never auto-disburses',async()=>{
 const api=d.make({policy:scheduledPolicy()});await moreSale();d.state.time=Date.UTC(2026,11,9,20);await api.prepareScheduled();a.equal((await api.summary(d.scholar)).availableMinor,0);
 d.state.time=Date.UTC(2026,11,10,8);await api.prepareScheduled();let s=await api.summary(d.scholar);a.equal(s.availableMinor,210000);a.equal(s.history.length,0);a.equal(s.reason,'NG_PAYOUT_BANK_DETAILS_REQUIRED');
 await d.setup();await api.prepareScheduled();s=await api.summary(d.scholar);a.equal(s.reason,'NG_PAYOUT_BELOW_MINIMUM');await moreSale();
 await Promise.all([api.prepareScheduled(),api.prepareScheduled()]);s=await api.summary(d.scholar);a.equal(s.availableMinor,315000);a.equal(s.history.length,1);a.equal(s.history[0].amountMinor,315000);a.equal(s.history[0].state,'proposed');a.equal(d.state.postCalls,0);
 await api.maintenance();a.equal(d.state.postCalls,0);const p=await d.authorize(s.history[0],api);a.equal((await api.summary(d.scholar)).reservedMinor,315000);d.state.status='success';await d.execute(p,api);a.equal((await api.summary(d.scholar)).paidMinor,315000);
});
async function refund(orderId){await d.pool.query("INSERT INTO paystack_ng_adjustments(merchant_account,environment,entity,order_id,event_key,kind,state,amount_minor,currency,created_at) VALUES('100043','live','UNICLIPS_NIGERIA_LIMITED',?,?,'refund','completed',150000,'NGN',UTC_TIMESTAMP())",[orderId,crypto.randomBytes(32).toString('hex')]);}
test('refund identified before submission blocks the affected reserved earnings',async()=>{const p=await pay();await refund(d.allocation.order_id);await a.rejects(d.execute(p),{code:'NG_PAYOUT_FINANCIAL_REVIEW_REQUIRED'});a.equal(d.state.postCalls,0);a.equal((await balance()).paidMinor,0);});
test('legitimate post-payout refund never creates negative Scholar earnings or deducts future earnings',async()=>{
 const p=await pay(105000);d.state.status='success';await d.execute(p);await refund(d.allocation.order_id);let s=await balance();a.equal(s.paidMinor,105000);a.equal(s.outstandingLiabilityMinor,0);a.equal(s.platformPostPayoutRefundScholarMinor,105000);
 const scope=await moreSale(),[[allocation]]=await d.pool.query('SELECT * FROM paystack_ng_allocations WHERE subject_id=?',[scope.subjectId]);const i={orderId:allocation.order_id,amountMinor:105000,releaseId:crypto.randomUUID(),note:'Synthetic future earnings retained in full'};await d.service.release(d.owner,i,await d.fresh('release',i));s=await balance();a.equal(s.availableMinor,105000);a.equal(s.paidMinor,105000);a.equal(s.outstandingLiabilityMinor,105000);
});
test('publication/entitlement records survive payout reservation rollback and an interrupted transaction',async()=>{
 await d.setup();await d.release();const p=await d.propose(),before=await d.snapshot(d.sc),base=d.pool;
 const faulty={query:base.query.bind(base),async getConnection(){const c=await base.getConnection();return new Proxy(c,{get(t,k){if(k==='query')return async(sql,args)=>{const r=await t.query(sql,args);if(String(typeof sql==='string'?sql:sql.sql).includes('INSERT INTO ng_payout_items'))throw Error('SYNTHETIC_RESERVATION_INTERRUPTED');return r;};const v=t[k];return typeof v==='function'?v.bind(t):v;}});}};
 const api=d.make({pool:faulty});await a.rejects(d.authorize(p,api));a.equal((await balance()).reservedMinor,0);a.deepEqual(await d.snapshot(d.sc),before);await d.authorize(p);
});
test('unknown provider outcome after a real connection interruption remains reserved across service restart',async()=>{
 const p=await pay(),base=d.pool;let used=false;
 const faulty={query:base.query.bind(base),async getConnection(){const c=await base.getConnection();return new Proxy(c,{get(t,k){if(k==='query')return async(sql,args)=>{if(!used&&String(typeof sql==='string'?sql:sql.sql).includes("SET state='uncertain'")){used=true;t.destroy();throw Error('SYNTHETIC_SOCKET_LOST');}return t.query(sql,args);};const v=t[k];return typeof v==='function'?v.bind(t):v;}});}};
 await a.rejects(d.execute(p,d.make({pool:faulty})));a.equal(d.state.postCalls,0);a.equal((await balance()).reservedMinor,50000);await d.execute(p);a.equal(d.state.postCalls,1);
});
test('several Scholars retain separate bank destinations, balances and owner-only payout history',async()=>{
 const scope=await d.scope({scholarId:51});await d.w.submit(scope);await d.w.publish(scope);await d.w.buy(scope);await d.setup(d.other,'0000000002');
 const [[allocation]]=await d.pool.query('SELECT * FROM paystack_ng_allocations WHERE subject_id=?',[scope.subjectId]),input={orderId:allocation.order_id,amountMinor:105000,releaseId:crypto.randomUUID(),note:'Synthetic second Scholar liability release'};
 await d.service.release(d.owner,input,await d.fresh('release',input));const p=await d.service.propose(d.admin,{requestKey:crypto.randomUUID(),scholarId:51,amountMinor:50000});a.equal(p.accountLast4,'0002');a.equal((await d.service.summary(d.other)).availableMinor,105000);a.equal((await balance()).availableMinor,0);
 await a.rejects(d.service.summary(d.scholar,51),{code:'NG_PAYOUT_AUTHORITY_REQUIRED'});a.equal((await d.service.history(d.scholar)).history.length,0);await a.rejects(d.service.history(d.scholar,p.id),{code:'NG_PAYOUT_NOT_FOUND'});
});
test('a later approved policy does not alter an already authorized principal or destination snapshot',async()=>{
 const p=await pay();const S=require('../src/services/nigeriaPayouts/security'),newPolicy=S.policy({...d.policy,minimumMinor:300000,holdDays:10,approvalReference:'SYNTHETIC-LATER-APPROVED-POLICY'}),api=d.make({policy:newPolicy});d.state.status='success';await d.execute(p,api);const s=await balance();a.equal(s.paidMinor,50000);a.equal(s.history[0].accountLast4,p.accountLast4);a.equal(s.history[0].policyDigest,d.policy.digest);
});
test('signed dormant payout composition validates real schema and stays disabled without Live acceptance',async()=>{
 const S=require('../src/services/nigeriaPayouts/security'),secret=['sk','live',crypto.randomBytes(24).toString('hex')].join('_'),metadata=await require('../src/services/paystackNigeria/liveReadiness').metadata(d.pool);
 const f=require('./fixtures/paystackCommercial.cjs').inputs({meta:metadata,patch:{payouts:{enabled:false,credentialDigest:S.hash(secret),policy:null}},envPatch:{PAYSTACK_NG_BANK_DETAILS:'enabled',PAYSTACK_NG_BANK_MODE:'live',PAYSTACK_NG_BANK_MERCHANT:'100043',PAYSTACK_NG_BANK_API_SECRET:secret,PAYSTACK_NG_BANK_ENCRYPTION_KEY:crypto.randomBytes(32).toString('hex'),PAYSTACK_NG_BANK_FINGERPRINT_KEY:crypto.randomBytes(32).toString('hex'),PAYSTACK_NG_BANK_KEY_ID:'bank-v1',PAYSTACK_NG_PAYOUTS:'enabled'}});
 const c=require('../src/services/paystackNigeria/commercialRuntime').createControl({pool:d.pool,env:f.env,sourceDigest:()=>f.identity.source,wrapPool:()=>d.pool});await c.initialize();a(c.payouts());await a.rejects(c.payouts().propose(d.admin,{requestKey:crypto.randomUUID(),scholarId:50,amountMinor:300000}),{code:'NG_PAYOUT_POLICY_UNAPPROVED'});a.equal(d.state.postCalls,0);
 const broken=structuredClone(metadata);broken.uniqueKeys.ng_payout_items=[];a.throws(()=>require('../src/services/nigeriaPayouts/schema').requireSchema(broken),{code:'NG_PAYOUT_SCHEMA_REQUIRED'});
});
test('supported payout HTTP routes enforce origin, staff guard and current database authority',async()=>{
 const express=require('express'),app=express();app.use(express.json());let staffPass=true;
 app.use('/payouts',require('../src/routes/nigeriaPayoutRoutes').createRouter({service:()=>d.service,origins:['https://ui.example.invalid'],auth:(req,res,next)=>{if(req.headers.authorization!=='Bearer synthetic-payout-test')return res.sendStatus(401);req.user=req.headers['x-synthetic-user']==='owner'?d.owner:d.scholar;next();},staffGuard:(req,res,next)=>staffPass?next():res.sendStatus(403)}));
 const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.on('listening',r));const root='http://127.0.0.1:'+server.address().port;
 try{const headers={Authorization:'Bearer synthetic-payout-test',Origin:'https://ui.example.invalid','Content-Type':'application/json'};a.equal((await fetch(root+'/payouts/summary',{headers})).status,200);a.equal((await fetch(root+'/payouts/staff',{headers})).status,403);a.equal((await fetch(root+'/payouts/propose',{method:'POST',headers:{...headers,'x-synthetic-user':'owner',Origin:'https://evil.example.invalid'},body:'{}'})).status,403);staffPass=false;a.equal((await fetch(root+'/payouts/staff',{headers:{...headers,'x-synthetic-user':'owner'}})).status,403);
 }finally{server.closeAllConnections();await new Promise(r=>server.close(r));}
});
test('expired calendar stops new inclusion while existing uncertain transfers still reconcile after restart',async()=>{
 const p=await pay();d.state.failPost=true;await d.execute(p);d.state.failPost=false;d.state.remote.get(p.reference).status='success';d.state.time=Date.UTC(2028,0,5,12);const api=d.make({policy:scheduledPolicy()});await api.maintenance();const s=await api.summary(d.scholar);a.equal(s.paidMinor,50000);a.equal(s.reason,'NG_PAYOUT_CALENDAR_COVERAGE_REQUIRED');a.equal(d.state.postCalls,1);a.equal((await api.list(d.owner)).maintenanceState.preparationCode,'NG_PAYOUT_CALENDAR_COVERAGE_REQUIRED');
});
test('legacy earnings and Admin allocation projections report current payout positions instead of immutable held labels',async()=>{
 const p=await pay(50000),R=require('../src/services/coursePayments/reporting');let e=await R.earnings(d.pool,50),g=e.breakdowns.find(x=>x.provider==='paystack');a.equal(g.heldScholarMinor,0);a.equal(g.availableScholarMinor,55000);a.equal(g.reservedScholarMinor,50000);a.equal(g.paidScholarMinor,0);
 d.state.status='success';await d.execute(p);e=await R.earnings(d.pool,50);g=e.breakdowns.find(x=>x.provider==='paystack');a.equal(g.paidScholarMinor,50000);a.equal(g.heldScholarMinor,0);a.equal(g.availableScholarMinor,55000);a.equal(g.platformNetMinor,null);
 const [alloc]=await d.pool.query("SELECT *, 'paystack' AS provider, 'verified' AS verificationState, scholar_minor AS scholarMinor FROM paystack_ng_allocations");const current=await require('../src/services/nigeriaPayouts/reporting').positions(d.pool,alloc);a.equal(current[0].paidMinor,50000);a.equal(current[0].availableMinor,55000);a.equal(current[0].payoutState,'available');const [[original]]=await d.pool.query('SELECT payout_state FROM paystack_ng_allocations');a.equal(original.payout_state,'held');
});
