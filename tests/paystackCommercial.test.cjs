'use strict';
const test=require('node:test'),a=require('node:assert/strict'),crypto=require('node:crypto');
const {inputs}=require('./fixtures/paystackCommercial.cjs'),R=require('../src/services/paystackNigeria/commercialRuntime');
const S=require('../src/services/paystackNigeria/commercialSchema');
const {fixture,response}=require('./fixtures/paystackTransport.cjs');
const signature=(raw,f,t=Math.floor(Date.now()/1000))=>({'paystack-signature':'t='+t+',v1=whk_fixture:'+crypto.createHmac('sha512',f.webhookSecret).update(t+'.').update(raw).digest('hex')});
test('commercial release authorizes ordinary learners and courses without pilot/boot/expiry binding',()=>{
 const f=inputs(),c=f.config();for(const tuple of [[1,20,2],[900,40,300],[3841,50,14]])c.assertScope(...tuple);
 a.equal(c.rollout,'public-commercial-v1');a(Object.isFrozen(c));a.equal(c.pilot,undefined);
 f.time+=366*86400000;c.assert('verification');a.equal(f.config().releaseDigest,c.releaseDigest);
 for(const tuple of [[0,20,2],[1,-1,2],[1,20,'bad']])a.throws(()=>c.assertScope(...tuple));
});
test('unsigned, pilot, test, mismatched and unsafe releases fail closed',()=>{
 for(const patch of [{kind:'paystack-ng-live-authorization-v1'},{approvalMode:'single-owner-live-pilot-v1'},{ownerAuthorized:false},{pilot:{}},{expiresAt:Date.now()+300000},{writer:{}},{service:'other'},{source:'b'.repeat(64)},{environment:'test'},{entity:'FI'},{merchantAccount:'x'},{credentialDigest:'0'.repeat(64)},{webhookCredentialDigest:'0'.repeat(64)},{webhookScheme:'legacy-sha512'},{feesAbsorbed:false},{noAutomaticSplits:false},{commercialTermsReviewed:false},{payoutHoldAccepted:false},{controls:{LIVE_CHECKOUT:true,VERIFICATION:false,WEBHOOKS:true}},{database:{name:'other'}}])
  a.throws(()=>inputs({patch}).config());
 const f=inputs();f.authorization.signature='A'.repeat(88);a.throws(()=>f.config());
 for(const envPatch of [{NODE_ENV:'test'},{DB_USER:'doadmin'},{DB_SSL:'false'},{UNICLIPS_SANDBOX:'test'},{PAYMENT_ARCHITECTURE:'phase2a'},{PAYSTACK_NG_COMMERCIAL_ENABLED:'yes'},{PAYSTACK_NG_TEST_CHECKOUT:'enabled'}])a.throws(()=>inputs({envPatch}).config());
});
test('explicit configuration switches stop new work and cannot silently change credential context',()=>{
 const f=inputs(),c=f.config();c.assert('liveCheckout');f.env.PAYSTACK_NG_COMMERCIAL_ENABLED='disabled';a.throws(()=>c.assert('verification'),{code:'PAYSTACK_COMMERCIAL_DISABLED'});
 f.env.PAYSTACK_NG_COMMERCIAL_ENABLED='enabled';f.env.PAYSTACK_NG_LIVE_CHECKOUT='disabled';a.throws(()=>c.assert('liveCheckout'));c.assert('verification');
 f.env.PAYSTACK_NG_SECRET_KEY+='x';a.throws(()=>c.assert('verification'),{code:'PAYSTACK_COMMERCIAL_CONFIGURATION_CHANGED'});
 a.throws(()=>inputs({envPatch:{PAYSTACK_NG_WEBHOOKS:'disabled'}}).config(),{code:'PAYSTACK_COMMERCIAL_SETTLEMENT_REQUIRED'});
});
test('persistent database switch is checked afresh and transaction guards acquire shared row locks',async()=>{
 const f=inputs(),c=f.config(),seen=[],row={id:1,release_digest:c.releaseDigest,enabled:1,revision:'1'};
 const pool={query:async q=>{seen.push(q.sql);return [[{...row}]];}},p=R.writerPolicy({pool,config:c});
 await p.assertSafe();await p.assertSafe(pool);a(seen[1].endsWith('FOR SHARE NOWAIT'));row.enabled=0;await a.rejects(p.assertSafe(),{code:'PAYSTACK_COMMERCIAL_DISABLED'});
 row.enabled=1;row.release_digest='b'.repeat(64);await a.rejects(p.assertSafe());row.release_digest=c.releaseDigest;row.revision=0;await a.rejects(p.assertSafe());
});
test('startup is read-only, durable across new compositions, validates source/schema and exposes no pilot approvals',async()=>{
 const f=inputs();let writes=0,created=0;
 const opts={env:f.env,pool:{},sourceDigest:()=>f.identity.source,wrapPool:()=>({getConnection:async()=>{throw Error('No startup SQL expected by this stub');}}),collectMetadata:async()=>f.meta,
  createService:()=>{created++;return {enabled:true};}};
 for(let i=0;i<2;i++){const c=R.createControl(opts);await c.initialize();a.equal(c.runtime().enabled,true);a.equal(c.install,undefined);a.equal(c.challenge,undefined);await a.rejects(c.initialize());}
 a.equal(created,2);a.equal(writes,0);
 const c=R.createControl({...opts,collectMetadata:async()=>({...f.meta,unreviewed:true})});await a.rejects(c.initialize(),{code:'PAYSTACK_COMMERCIAL_SCHEMA_REQUIRED'});
 a.throws(()=>R.createControl({...opts,sourceDigest:()=> 'b'.repeat(64)}));
 const broken=structuredClone(f.meta);delete broken.tables.paystack_ng_commercial_controls;a.throws(()=>S.requireSchema(broken));
 for(const alter of [m=>{m.columns['paystack_ng_commercial_controls.release_digest'].collation='ascii_general_ci';},m=>{m.checks=m.checks.filter(c=>c.table!=='paystack_ng_commercial_controls');},m=>{m.checks.find(c=>c.table==='paystack_ng_commercial_controls').enforced='NO';}]){
  const m=structuredClone(f.meta);alter(m);a.throws(()=>S.requireSchema(m),{code:'PAYSTACK_COMMERCIAL_SCHEMA_REQUIRED'});
 }
});
test('ordinary buyers fulfill independently with exact price/access; duplicate deliveries never extend access',async()=>{
 const f=inputs(),w=fixture({configInput:f});
 a.equal((await w.api.quote(10,20,2)).checkoutEnabled,true);a.equal((await w.api.quote(10,20)).checkoutEnabled,false);
 for(const buyerId of [1,2]){
  const o=await w.api.checkout({...w.input,buyerId,idempotencyKey:crypto.randomUUID()});
  const order=w.store.state().orders.find(r=>r.id===o.orderId);
  w.state.verifyPatch={domain:'live',integration:100043,id:String(900000+buyerId)};
  const raw=Buffer.from(JSON.stringify({event:'charge.success',data:response(order,'u'+buyerId+'@example.invalid',w.state.verifyPatch).data}));
  a.equal((await w.api.webhook(raw,signature(raw,f))).state,'processed');
  const before=w.store.state();await w.api.webhook(raw,signature(raw,f));await w.api.verify(o.orderId,buyerId);a.deepEqual(w.store.state(),before);
  await a.rejects(w.api.checkout({...w.input,buyerId,idempotencyKey:crypto.randomUUID()}),{code:'REPURCHASE_BLOCKED'});
 }
 a.equal(w.store.state().purchases.length,2);a.equal(w.store.state().allocations.length,2);
});
test('strict commercial signatures reject malformed/stale/altered/downgraded bodies before inbox/provider work',async()=>{
 const f=inputs(),w=fixture({configInput:f}),raw=Buffer.from('{"event":"charge.success","data":{"id":1}}'),before=w.calls.length;
 for(const [body,h]of [[raw,{}],[raw,signature(raw,f,1)],[Buffer.concat([raw,Buffer.from(' ')]),signature(raw,f)],[raw,{'x-paystack-signature':'0'.repeat(128)}]])
  await a.rejects(w.api.webhook(body,h),{status:401});
 a.equal(w.events.size,0);a.equal(w.calls.length,before);
});

test('commercial HTTP composition never mounts pilot challenge or approval installation endpoints',async()=>{
 const app={get(){a.fail('Pilot challenge must not be mounted');},post(){a.fail('Pilot installation must not be mounted');}};
 const f=inputs(),control=require('../src/services/paystackNigeria/liveRuntime').mount(app,{env:f.env,pool:{}});
 a.throws(()=>control.runtime(),{code:'PAYSTACK_COMMERCIAL_NOT_READY'});
 // An invalid source binding must refuse startup before any SQL/provider request.
 await a.rejects(control.initialize(),{code:'PAYSTACK_COMMERCIAL_RELEASE_REQUIRED'});
});
