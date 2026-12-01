'use strict';
// Real disposable MySQL. The composed production service uses only inert Paystack transport.
const test=require('node:test'),a=require('node:assert/strict'),crypto=require('node:crypto');
const B=require('./fixtures/paystackRedeliveryMysql.cjs'),F=require('./fixtures/paystackCommercial.cjs');
const R=require('../src/services/paystackNigeria/commercialRuntime'),S=require('../src/services/paystackNigeria/commercialSchema');
const C=require('../src/services/paystackNigeria/transportConfig'),{response}=require('./fixtures/paystackTransport.cjs');
let db,meta;
test.before(async()=>{a.equal(process.env.PAYSTACK_COMMERCIAL_ISOLATED_TEST,'1');db=await B.database();for(const sql of S.statements)await db.pool.query(sql);meta=await require('../src/services/paystackNigeria/liveReadiness').metadata(db.pool);S.requireSchema(meta);});
test.after(async()=>{if(db)await db.close();});
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
async function fixture(){
 const scope=await db.scope(),f=F.inputs({meta}),state={records:new Map(),calls:[],patch:{},fail:false,pause:null};
 await db.pool.query('INSERT INTO paystack_ng_commercial_controls(id,release_digest,enabled) VALUES(1,?,1) ON DUPLICATE KEY UPDATE release_digest=VALUES(release_digest),enabled=1,revision=revision+1',[C.digest(JSON.stringify(f.authorization))]);
 const transport=async(method,url,auth,body)=>{
  state.calls.push({method,url});a.equal(auth,'Bearer '+f.secret);
  if(method==='POST'){
   a.equal(url,'/transaction/initialize');a.equal(body.amount,'150000');a.equal(body.currency,'NGN');
   const [[row]]=await db.pool.query('SELECT id FROM paystack_ng_orders WHERE reference=?',[body.reference]);
   const store=require('../src/services/paystackNigeria/store').createMysqlStore({pool:db.pool,schemaMetadata:meta,resolveHistoricalSales:R.historicalResolver(f.config())});
   const o=await store.readOrder(row.id),id=String(9007199254740993n+BigInt(state.records.size)+BigInt(scope.subjectId)*100n);
   state.records.set(o.reference,{o,id,email:body.email});
   return {data:{status:true,data:{reference:o.reference,authorization_url:'https://checkout.paystack.com/synthetic',access_code:'synthetic'}},digest:C.digest('synthetic initialization')};
  }
  a.equal(method,'GET');if(state.pause)await state.pause;if(state.fail)throw Error('SYNTHETIC_PROVIDER_OUTAGE');
  const r=state.records.get(decodeURIComponent(url.slice(url.lastIndexOf('/')+1)));a(r);
  return {data:response(r.o,r.email,{domain:'live',integration:100043,id:r.id,...state.patch}),digest:C.digest(JSON.stringify(state.patch))};
 };
 const make=async()=>{const ctrl=R.createControl({env:f.env,pool:db.pool,sourceDigest:()=>f.identity.source,
  wrapPool:()=>db.pool,createService:o=>require('../src/services/paystackNigeria/checkoutService').createCheckoutService({...o,transport})});
  await ctrl.initialize();return ctrl.runtime();};
 const api=await make(),order=async(buyerId=14)=>api.checkout({buyerId,subjectId:scope.subjectId,scholarId:50,idempotencyKey:crypto.randomUUID()});
 const body=(id,patch={})=>{const r=[...state.records.values()].find(r=>r.o.id===id);a(r);return Buffer.from(JSON.stringify({event:'charge.success',data:response(r.o,r.email,{id:r.id,domain:'live',integration:100043,...patch}).data}));};
 const headers=(raw,t=Math.floor(Date.now()/1000))=>({'paystack-signature':'t='+t+',v1=whk_commercial:'+crypto.createHmac('sha512',f.webhookSecret).update(t+'.').update(raw).digest('hex')});
 const deliver=(id,patch={},client=api)=>{const raw=body(id,patch);return client.webhook(raw,headers(raw));};
 const snapshot=async()=>{const result={};for(const name of ['subject_purchases','paystack_ng_orders','paystack_ng_transactions','paystack_ng_allocations','course_sale_proofs','paystack_ng_sale_counters']){
  const [rows]=await db.pool.query('SELECT * FROM '+name+(name==='paystack_ng_transactions'?' WHERE order_id IN (SELECT id FROM paystack_ng_orders WHERE subject_id=?)':' WHERE subject_id=?'),[scope.subjectId]);result[name]=rows.map(r=>JSON.stringify(r)).sort();}
  return result;};
 return {scope,f,api,make,order,body,headers,deliver,snapshot,state};
}
test('two ordinary learners purchase one eligible course; restart verifies without any new approval or extension',async()=>{
 const w=await fixture();
 for(const buyer of [14,15]){a.equal((await w.api.quote(w.scope.subjectId,50,buyer)).rollout,'public-commercial-v1');const o=await w.order(buyer);const fresh=await w.make();a.equal((await w.deliver(o.orderId,{},fresh)).state,'processed');const before=await w.snapshot();await fresh.verify(o.orderId,buyer);await w.deliver(o.orderId);a.deepEqual(await w.snapshot(),before);}
 const s=await w.snapshot();for(const t of ['subject_purchases','paystack_ng_orders','paystack_ng_allocations','paystack_ng_transactions','course_sale_proofs'])a.equal(s[t].length,2,t);
 const [p]=await db.pool.query('SELECT p.created_at,p.access_expires_at,t.paid_at,(p.access_expires_at=DATE_ADD(t.paid_at,INTERVAL 5 MONTH)) AS exact FROM subject_purchases p JOIN paystack_ng_orders o ON o.purchase_id=p.id JOIN paystack_ng_transactions t ON t.order_id=o.id WHERE p.subject_id=?',[w.scope.subjectId]);a(p.every(r=>Number(r.exact)===1));
});
test('independent runtime concurrency converges to one transaction/entitlement/allocation/proof and one initialization',async()=>{
 const w=await fixture(),request={buyerId:14,subjectId:w.scope.subjectId,scholarId:50,idempotencyKey:crypto.randomUUID()},other=await w.make();
 await Promise.allSettled(Array.from({length:12},(_,i)=>(i%2?w.api:other).checkout(request)));
 const o=await w.api.checkout(request);a.equal(w.state.calls.filter(c=>c.method==='POST').length,1);
 const results=await Promise.allSettled(Array.from({length:16},(_,i)=>i%2?w.deliver(o.orderId,{},other):w.api.verify(o.orderId,14)));a(results.some(r=>r.status==='fulfilled'));
 await w.deliver(o.orderId);const before=await w.snapshot();for(const t of ['subject_purchases','paystack_ng_transactions','paystack_ng_allocations','course_sale_proofs'])a.equal(before[t].length,1,t);
 await w.api.verify(o.orderId,14);a.deepEqual(await w.snapshot(),before);
});
test('delayed/pending/outage delivery after restart settles once without a browser callback',async()=>{
 const w=await fixture(),o=await w.order();w.state.fail=true;await a.rejects(w.deliver(o.orderId));a.equal((await w.snapshot()).subject_purchases.length,0);
 w.state.fail=false;w.state.patch={status:'pending'};await a.rejects(w.deliver(o.orderId),{code:'PAYSTACK_VERIFICATION_PENDING'});
 w.state.patch={};a.equal((await w.deliver(o.orderId,{},await w.make())).state,'processed');a.equal((await w.snapshot()).subject_purchases.length,1);
});
test('database emergency off stops initialization and in-flight verification before a financial grant, and survives restart',async()=>{
 const w=await fixture(),o=await w.order(),wait=deferred();w.state.pause=wait.promise;const delivery=w.deliver(o.orderId);
 while(!w.state.calls.some(c=>c.method==='GET'))await new Promise(r=>setTimeout(r,5));
 await db.pool.query('UPDATE paystack_ng_commercial_controls SET enabled=0,revision=revision+1 WHERE id=1');wait.resolve();await a.rejects(delivery);
 a.equal((await w.snapshot()).subject_purchases.length,0);const calls=w.state.calls.length;
 const restarted=await w.make();await a.rejects(restarted.checkout({buyerId:15,subjectId:w.scope.subjectId,scholarId:50,idempotencyKey:crypto.randomUUID()}));
 a.equal(w.state.calls.length,calls);
 await db.pool.query('UPDATE paystack_ng_commercial_controls SET enabled=1,revision=revision+1 WHERE id=1');w.state.pause=null;await w.deliver(o.orderId);a.equal((await w.snapshot()).subject_purchases.length,1);
});
test('acknowledged emergency switch waits for transactions holding the commercial guard',async()=>{
 const w=await fixture(),c=await db.pool.getConnection();await c.beginTransaction();await R.writerPolicy({pool:db.pool,config:w.f.config()}).assertSafe(c);
 let switched=false;const stop=db.pool.query('UPDATE paystack_ng_commercial_controls SET enabled=0,revision=revision+1 WHERE id=1').then(()=>switched=true);
 await new Promise(r=>setTimeout(r,30));a.equal(switched,false);await c.commit();c.release();await stop;a.equal(switched,true);await a.rejects(w.order());a.equal(w.state.calls.length,0);
});
test('missing/replaced release row and absent per-course baseline fail closed without provider initialization',async()=>{
 const w=await fixture();await db.pool.query('UPDATE paystack_ng_commercial_controls SET release_digest=? WHERE id=1',['0'.repeat(64)]);await a.rejects(w.order());a.equal(w.state.calls.length,0);
 await db.pool.query('UPDATE paystack_ng_commercial_controls SET release_digest=? WHERE id=1',[w.f.config().releaseDigest]);
 await db.pool.query('UPDATE course_sale_audits SET state=? WHERE subject_id=?',['blocked',w.scope.subjectId]);await a.rejects(w.order(),{code:'BASELINE_AUDIT_REQUIRED'});a.equal(w.state.calls.length,0);
});
test('hidden paid course and expired entitlement retain exact financial rows on duplicate delivery',async()=>{
 const w=await fixture(),o=await w.order();await w.deliver(o.orderId);
 await db.pool.query('INSERT INTO course_visibility(offering_id,hidden,revision) VALUES(?,1,1)',[w.scope.offeringId]);
 await db.pool.query("UPDATE subject_purchases SET access_expires_at='2000-01-01',is_access_active=0 WHERE subject_id=?",[w.scope.subjectId]);
 const before=await w.snapshot();await w.deliver(o.orderId,{},await w.make());await w.api.verify(o.orderId,14);a.deepEqual(await w.snapshot(),before);
 const [[v]]=await db.pool.query('SELECT hidden,revision FROM course_visibility WHERE offering_id=?',[w.scope.offeringId]);a.equal(v.hidden,1);a.equal(v.revision,1);
 await a.rejects(w.order(15),{code:'OFFERING_UNAVAILABLE'});
});
test('signed out-of-order dispute/conflicting delivery is quarantined without duplicate value or extension',async()=>{
 const w=await fixture(),o=await w.order();await w.deliver(o.orderId);const before=await w.snapshot();
 a.equal((await w.deliver(o.orderId,{amount:1})).state,'review');a.deepEqual(await w.snapshot(),before);
 const r=[...w.state.records.values()][0],raw=Buffer.from(JSON.stringify({event:'charge.dispute.create',data:{id:888,transaction:{id:r.id,reference:r.o.reference},domain:'live'}}));
 a.equal((await w.api.webhook(raw,w.headers(raw))).state,'review');a.deepEqual(await w.snapshot(),before);
});
test('invalid signatures and malformed JSON cause no inbox or financial change',async()=>{
 const w=await fixture(),o=await w.order(),before=await w.snapshot(),raw=w.body(o.orderId);
 for(const [b,h]of [[raw,{}],[raw,w.headers(raw,1)],[Buffer.concat([raw,Buffer.from(' ')]),w.headers(raw)]])await a.rejects(w.api.webhook(b,h),{status:401});
 const invalid=Buffer.from('{"event":');await a.rejects(w.api.webhook(invalid,w.headers(invalid)),{status:400});
 a.deepEqual(await w.snapshot(),before);const [[n]]=await db.pool.query('SELECT COUNT(*) AS n FROM paystack_ng_events WHERE order_id=?',[o.orderId]);a.equal(Number(n.n),0);
});
test('startup requires the actual additive commercial schema and performs no DDL or financial writes',async()=>{
 const w=await fixture(),before=await w.snapshot();await w.make();a.deepEqual(await w.snapshot(),before);
 for(const sql of ["INSERT INTO paystack_ng_commercial_controls(id,release_digest,enabled) VALUES(2,REPEAT('a',64),1)","UPDATE paystack_ng_commercial_controls SET enabled=2 WHERE id=1","UPDATE paystack_ng_commercial_controls SET revision=0 WHERE id=1"])await a.rejects(db.pool.query(sql),e=>e.code==='ER_CHECK_CONSTRAINT_VIOLATED');
});
