'use strict';
const test=require('node:test'),a=require('node:assert/strict'),crypto=require('node:crypto');
let db;
test.before(async()=>{db=await require('./fixtures/paystackEligibilityMysql.cjs').database();});
test.after(async()=>{if(db)await db.close();});
const state=async sc=>(await db.pool.query('SELECT * FROM course_workflows WHERE offering_id=?',[sc.offeringId]))[0][0];
const eligible=async sc=>(await db.snapshot(sc)).paystack_ng_offerings;
const submitPublish=async(w,sc)=>{await w.submit(sc);return w.publish(sc);};
const rejectHistory=p=>a.rejects(p,{code:'PAYSTACK_ELIGIBILITY_HISTORY_REVIEW_REQUIRED'});

test('published correction preserves purchases, allocations and commercial eligibility before and after revision approval',async()=>{
 const sc=await db.scope(),w=await db.composition();await submitPublish(w,sc);await w.buy(sc,14);const before=await db.snapshot(sc);
 await w.workflow.transition({id:4},sc.offeringId,'reopen',{reason:'Correct one published lesson without changing financial records'});
 const row=await require('../src/services/courseWorkflow').workflow(db.pool,sc.offeringId),editing=require('../src/services/courseEditing'),draft=editing.draft(row);
 draft.lessons.pop();draft.lessons[0].title='Reviewed correction';await editing.save(db.pool,sc.offeringId,draft);
 a.equal((await w.ctrl.runtime().quote(sc.subjectId,sc.scholarId,15)).checkoutEnabled,true);
 await w.submit(sc);await w.publish(sc,3,{count:1});a.deepEqual(await db.snapshot(sc),before);
 a.equal((await w.ctrl.runtime().quote(sc.subjectId,sc.scholarId,15)).checkoutEnabled,true);
 await w.buy(sc,15);const after=await db.snapshot(sc);a.equal(after.subject_purchases.length,2);a.equal(after.paystack_ng_allocations.length,2);
});

test('normal Scholar/course approval and complete publication automatically provision commercial eligibility without bank setup',async()=>{
 const sc=await db.scope({scholarId:51,approved:0}),w=await db.composition();
 await db.pool.query('UPDATE scholar_profile SET approved=0 WHERE user_id=51');await db.pool.query('DELETE FROM user_roles WHERE user_id=51');
 const actions=require('../src/services/operations/actions').createActions(db.pool),admin={id:3,roles:['Admin']};
 await a.rejects(w.submit(sc),{status:403});
 const [[sp]]=await db.pool.query('SELECT id FROM scholar_profile WHERE user_id=51');await actions.review(admin,'scholars',sp.id,{decision:'approve'});
 await actions.review(admin,'courses',sc.offeringId,{decision:'approve'});
 a.equal((await eligible(sc)).length,0);await w.submit(sc);a.equal((await eligible(sc)).length,0);
 const result=await w.publish(sc);a.equal(result.state,'PUBLISHED');a.equal(result.paymentEligibility.provisioned,true);
 const s=await db.snapshot(sc);a.equal(s.course_sale_audits.length,1);a.equal(Number(JSON.parse(s.course_sale_audits[0]).baseline_count),0);a.equal(s.paystack_ng_offerings.length,1);
 a.equal(w.connectionsChecked(),1);a.equal((await w.ctrl.runtime().quote(sc.subjectId,sc.scholarId,14)).checkoutEnabled,true);
 await w.buy(sc);a.equal((await db.snapshot(sc)).subject_purchases.length,1);
 const [tables]=await db.pool.query("SHOW TABLES LIKE 'scholar_bank%'");a.equal(tables.length,0,'Bank tables/configuration are not a publication prerequisite');
});

test('several Nigerian courses and Scholars get independent offering keys and lifetime baselines',async()=>{
 const w=await db.composition(),courses=[];
 for(const scholarId of [50,51])for(let i=0;i<2;i++){const sc=await db.scope({scholarId});await submitPublish(w,sc);courses.push(sc);}
 for(const sc of courses){const s=await db.snapshot(sc);a.equal(s.paystack_ng_offerings.length,1);a.equal(s.course_sale_audits.length,1);a.equal(Number(JSON.parse(s.paystack_ng_offerings[0]).total_minor),150000);}
});

test('eligible courses can publish with both commercial emergency switches OFF, without enabling checkout',async()=>{
 const w=await db.composition({off:true,controlsOff:true}),sc=await db.scope();await submitPublish(w,sc);
 a.equal((await eligible(sc)).length,1);await a.rejects(w.buy(sc),{code:'PAYSTACK_COMMERCIAL_DISABLED'});a.equal(w.calls.length,0);
 const [[c]]=await db.pool.query('SELECT enabled FROM paystack_ng_commercial_controls');a.equal(Number(c.enabled),0);
});

test('reviewed historical sales are reused without new signatures or resets; sales 100 and 101 keep their revenue tiers',async()=>{
 const sc=await db.scope();await db.history(sc,99);const w=await db.composition(),before=await db.snapshot(sc);
 await submitPublish(w,sc);const after=await db.snapshot(sc);a.deepEqual(after.course_sale_audits,before.course_sale_audits);a.deepEqual(after.course_sale_proofs,before.course_sale_proofs);a.deepEqual(after.subject_purchases,before.subject_purchases);
 await w.buy(sc,14);await w.buy(sc,15);
 const [rows]=await db.pool.query('SELECT sale_ordinal,scholar_minor,platform_gross_minor FROM paystack_ng_allocations WHERE subject_id=? ORDER BY sale_ordinal',[sc.subjectId]);
 a.deepEqual(rows.map(r=>[Number(r.sale_ordinal),Number(r.scholar_minor),Number(r.platform_gross_minor)]),[[100,105000,45000],[101,75000,75000]]);
 const [[counter]]=await db.pool.query('SELECT successful_sales FROM paystack_ng_sale_counters WHERE subject_id=?',[sc.subjectId]);a.equal(Number(counter.successful_sales),101);
});

test('unproved existing purchases cannot be treated as zero or auto-signed into a baseline',async()=>{
 const sc=await db.scope();await db.history(sc,1,{verified:false});const w=await db.composition();await w.submit(sc);const before=await db.snapshot(sc);
 await rejectHistory(w.publish(sc));a.deepEqual(await db.snapshot(sc),before);a.equal((await state(sc)).state,'SUBMITTED_FOR_REVIEW');
});

test('legacy per-video purchases prevent an unproved zero baseline',async()=>{
 const sc=await db.scope(),w=await db.composition();await w.submit(sc);const [[v]]=await db.pool.query('SELECT id FROM videos WHERE subject_id=? LIMIT 1',[sc.subjectId]);
 await db.pool.query("INSERT INTO purchases(buyer_user_id,video_id,amount,currency) VALUES(14,?,1500,'NGN')",[v.id]);await rejectHistory(w.publish(sc));a.equal((await eligible(sc)).length,0);
});

test('optional Phase2A pending, null-state and orphan fulfilled orders prevent eligibility even with an approved zero audit',async()=>{
 for(const paymentState of ['pending',null,'fulfilled']){
  const sc=await db.scope();await db.history(sc,0);await db.pool.query('INSERT INTO payment_orders(id,subject_id,scholar_id,state) VALUES(?,?,?,?)',[crypto.randomUUID(),sc.subjectId,sc.scholarId,paymentState]);
  const w=await db.composition();await w.submit(sc);const before=await db.snapshot(sc);await rejectHistory(w.publish(sc));a.deepEqual(await db.snapshot(sc),before);
 }
});

test('optional Stripe lifetime counter cannot be silently lowered to an empty or smaller course history',async()=>{
 for(const verified of [false,true]){
  const sc=await db.scope();if(verified)await db.history(sc,1);
  await db.pool.query('INSERT INTO payment_sale_counters VALUES(?,?,2,2)',[sc.subjectId,sc.scholarId]);
  const w=await db.composition();await w.submit(sc);await rejectHistory(w.publish(sc));
  const [[row]]=await db.pool.query('SELECT successful_sales FROM payment_sale_counters WHERE subject_id=? AND scholar_id=?',[sc.subjectId,sc.scholarId]);a.equal(Number(row.successful_sales),2);a.equal((await eligible(sc)).length,0);
 }
});

test('blocked, missing, conflicting and foreign-environment historical proofs fail closed',async()=>{
 for(const kind of ['blocked','missing','amount','environment','counter']){
  const sc=await db.scope();await db.history(sc,1,{environment:kind==='environment'?'test':'live'});
  if(kind==='blocked')await db.pool.query("UPDATE course_sale_audits SET state='blocked' WHERE subject_id=?",[sc.subjectId]);
  if(kind==='missing')await db.pool.query('DELETE FROM course_sale_proofs WHERE subject_id=?',[sc.subjectId]);
  if(kind==='amount')await db.pool.query('UPDATE subject_purchases SET amount=7 WHERE subject_id=?',[sc.subjectId]);
  if(kind==='counter')await db.pool.query('INSERT INTO paystack_ng_sale_counters VALUES(?,50,2,0,2)',[sc.subjectId]);
  const w=await db.composition();await w.submit(sc);await rejectHistory(w.publish(sc));a.equal((await eligible(sc)).length,0);
 }
});

test('duplicate publication and published-course eligibility review are idempotent, including after restart',async()=>{
 const w=await db.composition(),sc=await db.scope();await submitPublish(w,sc);const before=await db.snapshot(sc),revision=(await state(sc)).revision;
 a.equal((await w.publish(sc)).replay,true);a.deepEqual(await db.snapshot(sc),before);a.equal((await state(sc)).revision,revision);
 const fresh=await w.make(),workflow=require('../src/services/courseWorkflow').createCourseWorkflow(db.pool,{read:async()=>({state:'READY',policyVerified:true})},{payments:fresh.publication()});
 await workflow.transition({id:3},sc.offeringId,'publish',{confirmation:'PUBLISH COURSE '+sc.offeringId,count:2});
 const [[r]]=await db.pool.query("SELECT COUNT(*) AS n FROM admin_activity_log WHERE target_id=? AND action='PAYSTACK_COURSE_ELIGIBLE'",[sc.offeringId]);a.equal(Number(r.n),1);a.deepEqual(await db.snapshot(sc),before);
});

test('concurrent publication requests and independent service compositions create one offering, audit and counter',async()=>{
 const w=await db.composition(),sc=await db.scope();await w.submit(sc);
 const other=require('../src/services/courseWorkflow').createCourseWorkflow(db.pool,{read:async()=>({state:'READY',policyVerified:true})},{payments:(await w.make()).publication()});
 const jobs=Array.from({length:12},(_,i)=>i%2?w.publish(sc):other.transition({id:4},sc.offeringId,'publish',{confirmation:'PUBLISH COURSE '+sc.offeringId,count:2}));
 a((await Promise.allSettled(jobs)).some(r=>r.status==='fulfilled'));await w.publish(sc);
 const s=await db.snapshot(sc);for(const t of ['paystack_ng_offerings','course_sale_audits','paystack_ng_sale_counters'])a.equal(s[t].length,1);
 const [[r]]=await db.pool.query("SELECT COUNT(*) AS n FROM admin_activity_log WHERE target_id=? AND action='COURSE_PUBLISH'",[sc.offeringId]);a.equal(Number(r.n),1);
});

test('failures after baseline, counter, offering or audit writes roll back all publication and eligibility changes',async()=>{
 for(const match of ['INSERT INTO course_sale_audits','INSERT INTO paystack_ng_sale_counters','INSERT INTO paystack_ng_offerings','INSERT INTO admin_activity_log']){
  const w=await db.composition(),sc=await db.scope();await w.submit(sc);const before=await db.snapshot(sc);w.fault.match=match;w.fault.after=true;
  await a.rejects(w.publish(sc));a.deepEqual(await db.snapshot(sc),before);a.equal((await state(sc)).state,'SUBMITTED_FOR_REVIEW');
  const [videos]=await db.pool.query('SELECT approved FROM videos WHERE subject_id=?',[sc.subjectId]);a(videos.every(v=>Number(v.approved)===0));
  await w.publish(sc);a.equal((await eligible(sc)).length,1);
 }
});

test('lost commit acknowledgement is safely retried from durable state without duplicate financial/publication evidence',async()=>{
 const w=await db.composition(),sc=await db.scope();await w.submit(sc);w.fault.commitLost=true;await a.rejects(w.publish(sc));
 a.equal((await state(sc)).state,'PUBLISHED');const before=await db.snapshot(sc);await w.publish(sc);a.deepEqual(await db.snapshot(sc),before);
});

test('failure in the final course-publication audit rolls back already prepared payment eligibility',async()=>{
 const w=await db.composition(),sc=await db.scope();await w.submit(sc);const before=await db.snapshot(sc);
 w.fault.match='INSERT INTO admin_activity_log';w.fault.action='COURSE_PUBLISH';w.fault.after=true;
 await a.rejects(w.publish(sc));a.deepEqual(await db.snapshot(sc),before);a.equal((await state(sc)).state,'SUBMITTED_FOR_REVIEW');
});

test('a real connection loss during provisioning rolls back the entire publication and permits one clean retry',async()=>{
 const w=await db.composition(),sc=await db.scope();await w.submit(sc);const before=await db.snapshot(sc);
 w.fault.disconnectMatch='INSERT INTO paystack_ng_offerings';await a.rejects(w.publish(sc));
 // Wait only for the task-owned server to observe the destroyed local socket.
 for(let i=0;i<50;i++){if((await db.snapshot(sc)).course_sale_audits.length===0)break;await new Promise(r=>setTimeout(r,10));}
 a.deepEqual(await db.snapshot(sc),before);a.equal((await state(sc)).state,'SUBMITTED_FOR_REVIEW');
 await w.publish(sc);a.equal((await eligible(sc)).length,1);
});

test('missing or replaced durable commercial release cannot provision a course',async()=>{
 for(const missing of [false,true]){
  const w=await db.composition(),sc=await db.scope();await w.submit(sc);
  if(missing)await db.pool.query('DELETE FROM paystack_ng_commercial_controls');else await db.pool.query('UPDATE paystack_ng_commercial_controls SET release_digest=?',['0'.repeat(64)]);
  const before=await db.snapshot(sc);await a.rejects(w.publish(sc),{code:'PAYSTACK_ELIGIBILITY_CONFIGURATION_REQUIRED'});a.deepEqual(await db.snapshot(sc),before);
 }
});

test('publication rejects forged actor roles, learners, other Scholars and invalid confirmation before activation',async()=>{
 const w=await db.composition(),sc=await db.scope();await w.submit(sc);
 for(const actor of [{id:14,roles:['SuperAdmin']},{id:50,roles:['SuperAdmin']},{id:51,roles:['Admin']}])
  await a.rejects(w.workflow.transition(actor,sc.offeringId,'publish',{confirmation:'PUBLISH COURSE '+sc.offeringId,count:2}),{status:403});
 await a.rejects(w.publish(sc,3,{confirmation:'PUBLISH OTHER'}),{status:400});a.equal((await eligible(sc)).length,0);
});

test('course, Scholar, country, university and programme changes refuse payment activation',async()=>{
 for(const kind of ['application','profile','degree','application-degree','university','role','country-duplicate']){
  const w=await db.composition(),sc=await db.scope();await w.submit(sc);
  try{
   if(kind==='application')await db.pool.query('UPDATE scholar_subjects SET approved=0 WHERE id=?',[sc.offeringId]);
   if(kind==='profile')await db.pool.query('UPDATE scholar_profile SET approved=0 WHERE user_id=50');
   if(kind==='degree')await db.pool.query("UPDATE subjects SET degree_programmes='Other' WHERE id=?",[sc.subjectId]);
   if(kind==='application-degree')await db.pool.query("UPDATE scholar_subjects SET degree='Other' WHERE id=?",[sc.offeringId]);
   if(kind==='university')await db.pool.query("UPDATE scholar_profile SET university='Unrelated university' WHERE user_id=50");
   if(kind==='role')await db.pool.query('DELETE FROM user_roles WHERE user_id=50 AND role_id=2');
   if(kind==='country-duplicate')await db.pool.query("INSERT INTO countries VALUES(99,'Ambiguous Nigeria','NG')");
   await a.rejects(w.publish(sc));a.equal((await eligible(sc)).length,0);
  }finally{await db.pool.query('UPDATE scholar_profile SET approved=1,university=? WHERE user_id=50',['Fixture NG University (FNG)']);await db.pool.query('INSERT IGNORE INTO user_roles VALUES(50,2)');await db.pool.query('DELETE FROM countries WHERE id=99');}
 }
});

test('merchant and pricing come from the reviewed runtime; incompatible existing offerings are never overwritten',async()=>{
 const w=await db.composition(),sc=await db.scope();await w.submit(sc);
 await db.pool.query("INSERT INTO paystack_ng_offerings(subject_id,scholar_id,merchant_account,environment,policy_version,approved) VALUES(?,50,'999999','live','paystack-ng-course-1500-v1',0)",[sc.subjectId]);
 const before=await db.snapshot(sc);await a.rejects(w.publish(sc));a.deepEqual(await db.snapshot(sc),before);
 const other=await db.scope();await w.submit(other);await w.publish(other,3,{merchantAccount:'999',amount:1,provider:'stripe'});
 const row=JSON.parse((await eligible(other))[0]);a.equal(row.merchant_account,'100043');a.equal(Number(row.total_minor),150000);a.equal(row.currency,'NGN');
});

test('hidden publication preserves visibility and blocks new purchases; existing buyers retain hidden paid playback and exact entitlement',async()=>{
 const w=await db.composition(),sc=await db.scope();await submitPublish(w,sc);await w.buy(sc);
 const p=(await db.snapshot(sc)).subject_purchases;
 await require('../src/services/courseVisibility').setVisibility(db.pool,{id:4},sc.offeringId,{hidden:true,revision:0});
 const before=await db.snapshot(sc);await w.publish(sc);await a.rejects(w.buy(sc,15));a.deepEqual(await db.snapshot(sc),before);a.deepEqual((await db.snapshot(sc)).subject_purchases,p);
 const [[visibility]]=await db.pool.query('SELECT hidden,revision FROM course_visibility WHERE offering_id=?',[sc.offeringId]);a.equal(Number(visibility.hidden),1);a.equal(Number(visibility.revision),1);
 // Pin only these read-only leases; destroy them instead of returning a changed
 // session clock to the fixture pool. Never alter the purchase entitlement.
 const content=require('../src/services/contentAuthorization').createContentAuthorization({query:async(sql,args)=>{const c=await db.pool.getConnection();try{await c.query('SET timestamp=?',[Math.floor(Date.now()/1000)]);return await c.query(sql,args);}finally{c.destroy();}}});
 a.equal((await content.course({id:14},sc.subjectId,sc.scholarId)).hasPurchased,true);
 await a.rejects(content.course({id:15},sc.subjectId,sc.scholarId),{status:404});a.deepEqual((await db.snapshot(sc)).subject_purchases,p);
});

test('unpublished, suspended and revoked-Scholar courses block new checkout without deleting paid entitlements',async()=>{
 const w=await db.composition(),sc=await db.scope();await submitPublish(w,sc);await w.buy(sc);const purchases=(await db.snapshot(sc)).subject_purchases;
 for(const kind of ['unpublish','application','profile','role','lesson']){
  try{
   if(kind==='unpublish')await db.pool.query("UPDATE course_workflows SET state='CHANGES_REQUESTED' WHERE offering_id=?",[sc.offeringId]);
   if(kind==='application')await db.pool.query('UPDATE scholar_subjects SET approved=0 WHERE id=?',[sc.offeringId]);
   if(kind==='profile')await db.pool.query('UPDATE scholar_profile SET approved=0 WHERE user_id=50');
   if(kind==='role')await db.pool.query('DELETE FROM user_roles WHERE user_id=50 AND role_id=2');
   if(kind==='lesson')await db.pool.query('UPDATE videos SET approved=0 WHERE subject_id=?',[sc.subjectId]);
   await a.rejects(w.buy(sc,15));a.deepEqual((await db.snapshot(sc)).subject_purchases,purchases);
  }finally{await db.pool.query("UPDATE course_workflows SET state='PUBLISHED' WHERE offering_id=?",[sc.offeringId]);await db.pool.query('UPDATE scholar_subjects SET approved=1 WHERE id=?',[sc.offeringId]);await db.pool.query('UPDATE scholar_profile SET approved=1 WHERE user_id=50');await db.pool.query('INSERT IGNORE INTO user_roles VALUES(50,2)');await db.pool.query('UPDATE videos SET approved=1 WHERE subject_id=?',[sc.subjectId]);}
 }
});

test('corrupted post-baseline Paystack proof cannot become trusted eligibility even when purchase count still matches',async()=>{
 const w=await db.composition(),sc=await db.scope();await submitPublish(w,sc);await w.buy(sc);
 await db.pool.query("UPDATE course_sale_proofs SET provider_transaction_id='forged-transaction' WHERE subject_id=?",[sc.subjectId]);
 const before=await db.snapshot(sc);await rejectHistory(w.publish(sc));a.deepEqual(await db.snapshot(sc),before);
});

test('Read Committed publication sees a financial writer that committed during readiness instead of inventing a zero baseline',async()=>{
 const w=await db.composition(),sc=await db.scope();await w.submit(sc);w.blockReadiness();const pending=w.publish(sc);
 while(!w.readinessBlocked())await new Promise(r=>setTimeout(r,2));await db.history(sc,1,{verified:false});w.releaseReadiness();await rejectHistory(pending);a.equal((await eligible(sc)).length,0);
});

test('subject lock excludes simultaneous lifetime writes and interrupted provisioning leaves no partial eligibility',async()=>{
 const w=await db.composition(),sc=await db.scope();await w.submit(sc);let started;const reached=new Promise(r=>started=r);let release;const wait=new Promise(r=>release=r);
 w.fault.pause={match:'INSERT INTO course_sale_audits',started,wait};const pending=w.publish(sc);await reached;
 const c=await db.pool.getConnection();await c.beginTransaction();await a.rejects(c.query('SELECT id FROM subjects WHERE id=? FOR UPDATE NOWAIT',[sc.subjectId]),{code:'ER_LOCK_NOWAIT'});await c.rollback();c.release();
 w.fault.match='INSERT INTO paystack_ng_offerings';release();await a.rejects(pending);a.equal((await eligible(sc)).length,0);a.equal((await db.snapshot(sc)).course_sale_audits.length,0);
});

test('Finnish publication under the commercial composition creates no Nigerian eligibility or baselines',async()=>{
 const w=await db.composition(),sc=await db.scope({scholarId:60,country:'FI'});await submitPublish(w,sc);
 a.equal((await state(sc)).state,'PUBLISHED');const s=await db.snapshot(sc);a.equal(s.paystack_ng_offerings.length,0);a.equal(s.course_sale_audits.length,0);
 const p=await require('../src/services/coursePayments/routing').offering(db.pool,sc.subjectId,60,{stripeReady:true});a.equal(p.payment.provider,'stripe');a.equal(p.payment.currency,'EUR');a.equal(p.payment.checkoutEnabled,true);a.equal(p.payment.amountMinor,600);
});

test('normal HTTP publication controller delegates to the commercial integration, rechecks authority and exposes safe published-course review',async()=>{
 const w=await db.composition(),sc=await db.scope(),express=require('express');
 const cache=[],inject=(name,value)=>{const p=require.resolve(name);cache.push([p,require.cache[p]]);require.cache[p]={id:p,filename:p,loaded:true,exports:value};};
 const runtime=require('../src/services/paystackNigeria/runtime'),original=runtime.provisionPublishedCourse;
 const oldMode=process.env.PAYSTACK_NG_MODE,oldApproval=process.env.PAYSTACK_NG_APPROVAL_MODE;let server;
 try{
  process.env.PAYSTACK_NG_MODE='live';process.env.PAYSTACK_NG_APPROVAL_MODE='public-commercial-v1';
  runtime.provisionPublishedCourse=(c,ctx)=>w.ctrl.publication().provision(c,ctx);
  inject('../src/config/db',{pool:db.pool});inject('../src/services/videoReadiness',{sharedVideoReadiness:()=>({read:async()=>({state:'READY',policyVerified:true})})});inject('../src/config/vimeo',{});
  const p=require.resolve('../src/controller/courseWorkflowController');cache.push([p,require.cache[p]]);delete require.cache[p];
  const c=require(p),app=express();app.use(express.json());app.use((req,res,next)=>{req.user={id:Number(req.headers['x-fixture-user']),roles:['SuperAdmin']};next();});
  app.get('/courses/:id',c.detail);app.post('/courses/:id/:action',c.transition);server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
  const url='http://127.0.0.1:'+server.address().port+'/courses/'+sc.offeringId;
  const request=async(action,user,body={})=>{const r=await fetch(url+'/'+action,{method:'POST',headers:{'Content-Type':'application/json','x-fixture-user':String(user)},body:JSON.stringify(body)});return {status:r.status,body:await r.json()};};
  a.equal((await request('submit',sc.scholarId)).status,200);
  const body={confirmation:'PUBLISH COURSE '+sc.offeringId,count:2};a.equal((await request('publish',14,body)).status,403);
  const result=await request('publish',3,body);a.equal(result.status,200);a.equal(result.body.paymentEligibility.eligible,true);
  const detail=await fetch(url,{headers:{'x-fixture-user':'3'}});a.equal(detail.status,200);a.equal((await detail.json()).canRecheckPaymentEligibility,true);
  a.equal((await request('publish',3,body)).body.replay,true);a.equal((await eligible(sc)).length,1);a.equal(w.calls.length,0);
 }finally{
  if(server)await new Promise(r=>server.close(r));runtime.provisionPublishedCourse=original;
  if(oldMode===undefined)delete process.env.PAYSTACK_NG_MODE;else process.env.PAYSTACK_NG_MODE=oldMode;
  if(oldApproval===undefined)delete process.env.PAYSTACK_NG_APPROVAL_MODE;else process.env.PAYSTACK_NG_APPROVAL_MODE=oldApproval;
  for(const [p,value]of cache.reverse())if(value)require.cache[p]=value;else delete require.cache[p];
 }
});
