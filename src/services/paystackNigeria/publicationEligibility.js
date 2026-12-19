'use strict';
const {randomUUID}=require('node:crypto'),H=require('../coursePayments/historicalResolver');
const {RULE}=require('./policy'),{toMinor}=require('../payments/money');
const deny=code=>{throw Object.assign(new Error(code==='PAYSTACK_ELIGIBILITY_HISTORY_REVIEW_REQUIRED'?
 'Course payment history requires review before publication. Existing purchases are unchanged.':
 'Course payment eligibility could not be verified. Reload or contact support.'),{code,status:409});};
const n=v=>{if(!/^\d+$/.test(String(v))||!Number.isSafeInteger(Number(v)))deny('PAYSTACK_ELIGIBILITY_HISTORY_REVIEW_REQUIRED');return Number(v);};
function createPublicationEligibility({config,metadata,store,assertConnection}={}){
 if(!require('./transportConfig').isConfiguration(config)||config.rollout!=='public-commercial-v1'||typeof assertConnection!=='function')
  deny('PAYSTACK_ELIGIBILITY_CONFIGURATION_REQUIRED');
 return {enabled:()=>true,async provision(db,{subjectId,scholarId,offeringId,actor}){
  config.assertScope(subjectId,scholarId);
  await assertConnection(db);
  // The caller owns the course transaction; never acquire another connection,
  // commit, use a provider or infer zero from a partial/read-replica census.
  const q=(sql,args=[])=>db.query({sql,timeout:10000},args),scope=[subjectId,scholarId];
  const [subject]=await q('SELECT id FROM subjects WHERE id=? FOR UPDATE NOWAIT',[subjectId]);
  if(subject.length!==1)deny('PAYSTACK_ELIGIBILITY_CONTEXT_REQUIRED');
  const [countries]=await q(`SELECT c.code FROM subjects s JOIN universities u ON u.id=s.university_id
   JOIN countries c ON c.id=u.country_id WHERE s.id=? FOR SHARE NOWAIT`,[subjectId]);
  if(countries.length!==1)deny('PAYSTACK_ELIGIBILITY_CONTEXT_REQUIRED');
  if(countries[0].code!=='NG')return {provider:countries[0].code==='FI'?'stripe':null,provisioned:false};
  config.assertProvisioning();
  // Provisioning is allowed with commerce OFF, but only for the installed release.
  const [control]=await q('SELECT release_digest,enabled,revision FROM paystack_ng_commercial_controls WHERE id=1 FOR SHARE NOWAIT');
  if(control.length!==1||control[0].release_digest!==config.releaseDigest||![0,1].includes(n(control[0].enabled))||n(control[0].revision)<1)
   deny('PAYSTACK_ELIGIBILITY_CONFIGURATION_REQUIRED');
  const [rows]=await q(`SELECT ss.id,NOT (${require('../courseVisibility').publicVisibilitySql('ss')}) AS hidden
   FROM scholar_subjects ss JOIN subjects s ON s.id=ss.subject_id JOIN universities u ON u.id=s.university_id
   JOIN countries c ON c.id=u.country_id JOIN users su ON su.id=ss.scholar_user_id
   JOIN scholar_profile sp ON sp.user_id=ss.scholar_user_id JOIN course_workflows cw ON cw.offering_id=ss.id
   WHERE ss.subject_id=? AND ss.scholar_user_id=? AND ss.approved=1 AND sp.approved=1 AND cw.state='PUBLISHED'
   AND c.code='NG' AND (SELECT COUNT(*) FROM countries cc WHERE cc.code=c.code)=1
   AND sp.degree=s.degree_programmes AND (ss.degree IS NULL OR ss.degree=s.degree_programmes)
   AND (sp.university COLLATE utf8mb4_general_ci=u.name COLLATE utf8mb4_general_ci
     OR sp.university COLLATE utf8mb4_general_ci=CONCAT(u.name,' (',u.short_name,')') COLLATE utf8mb4_general_ci)
   AND EXISTS(SELECT 1 FROM user_roles ur JOIN roles r ON r.id=ur.role_id WHERE ur.user_id=ss.scholar_user_id AND r.name='Scholar')
   AND EXISTS(SELECT 1 FROM videos v WHERE v.subject_id=s.id AND v.scholar_user_id=ss.scholar_user_id AND v.approved=1)
   AND NOT EXISTS(SELECT 1 FROM videos v WHERE v.subject_id=s.id AND v.scholar_user_id=ss.scholar_user_id AND v.retired_at IS NULL AND COALESCE(v.approved,0)<>1)
   LIMIT 2 FOR SHARE NOWAIT`,scope);
  if(rows.length!==1||n(rows[0].id)!==offeringId)deny('PAYSTACK_ELIGIBILITY_CONTEXT_REQUIRED');
  const [roles]=await q("SELECT r.name FROM user_roles ur JOIN roles r ON r.id=ur.role_id WHERE ur.user_id=? FOR SHARE NOWAIT",[actor?.id]);
  if(!roles.some(r=>['Admin','SuperAdmin'].includes(r.name)))deny('PAYSTACK_ELIGIBILITY_AUTHORITY_REQUIRED');
  const [offerings]=await q('SELECT * FROM paystack_ng_offerings WHERE subject_id=? AND scholar_id=? FOR UPDATE NOWAIT',scope);
  if(offerings.some(o=>o.merchant_account!==config.merchantAccount||o.environment!=='live'||o.entity!==RULE.entity||
   o.currency!==RULE.currency||n(o.total_minor)!==RULE.totalMinor||o.policy_version!==RULE.version||n(o.revision)<1||![0,1].includes(n(o.approved))))
   deny('PAYSTACK_ELIGIBILITY_CONTEXT_REQUIRED');
  const [purchases]=await q('SELECT * FROM subject_purchases WHERE subject_id=? AND scholar_id=? ORDER BY id LIMIT 10001',scope);
  const [proofs]=await q('SELECT * FROM course_sale_proofs WHERE subject_id=? AND scholar_id=? ORDER BY sale_ordinal LIMIT 10001',scope);
  const [audits]=await q('SELECT * FROM course_sale_audits WHERE subject_id=? AND scholar_id=? ORDER BY review_version DESC LIMIT 1',scope);
  if(purchases.length>10000||proofs.length>10000)deny('PAYSTACK_ELIGIBILITY_HISTORY_REVIEW_REQUIRED');
  if(metadata.tables.purchases){const [[legacy]]=await q('SELECT COUNT(*) AS n FROM purchases p JOIN videos v ON v.id=p.video_id WHERE v.subject_id=? AND v.scholar_user_id=?',scope);
   if(n(legacy.n)!==0)deny('PAYSTACK_ELIGIBILITY_HISTORY_REVIEW_REQUIRED');}
  if(metadata.tables.payment_orders){const [[open]]=await q(`SELECT COUNT(*) AS n FROM payment_orders o WHERE o.subject_id=? AND o.scholar_id=?
   AND (o.state IS NULL OR o.state<>'fulfilled' OR NOT EXISTS(SELECT 1 FROM course_sale_proofs p WHERE p.subject_id=o.subject_id
    AND p.scholar_id=o.scholar_id AND p.purchase_id=o.purchase_id AND p.source_kind='phase2a' AND p.source_key=o.id))`,scope);
   if(n(open.n)!==0)deny('PAYSTACK_ELIGIBILITY_HISTORY_REVIEW_REQUIRED');}
  let newBaseline=false;
  if(!audits.length){
   // Prove empty across every available durable writer, not just purchases.
   const tables=['paystack_ng_orders','paystack_ng_allocations',...(metadata.tables.payment_orders?['payment_orders']:[])];
   if(purchases.length||proofs.length)deny('PAYSTACK_ELIGIBILITY_HISTORY_REVIEW_REQUIRED');
   for(const table of tables){const [[r]]=await q('SELECT COUNT(*) AS n FROM '+table+' WHERE subject_id=? AND scholar_id=?',scope);if(n(r.n)!==0)deny('PAYSTACK_ELIGIBILITY_HISTORY_REVIEW_REQUIRED');}
   for(const table of ['paystack_ng_sale_counters',...(metadata.tables.payment_sale_counters?['payment_sale_counters']:[])]){
    const [r]=await q('SELECT successful_sales FROM '+table+' WHERE subject_id=? AND scholar_id=?',scope);
    if(r.some(x=>n(x.successful_sales)!==0))deny('PAYSTACK_ELIGIBILITY_HISTORY_REVIEW_REQUIRED');
   }
   await q("INSERT INTO course_sale_audits(subject_id,scholar_id,review_version,baseline_count,baseline_digest,source_revision,review_id,writer_mode,state) VALUES(?,?,1,0,?,?,?,'legacy_verified','approved')",
    [...scope,H.digest([]),'commercial-publication-v1:'+config.releaseDigest,randomUUID()]);newBaseline=true;
  }
  // Reuse approved history without replacing its audit, proofs, counters or dates.
  try{
   const {audit,rows:facts}=await H.auditedFacts(db,{subjectId,scholarId});
   if(facts.length!==purchases.length||facts.some(r=>r.environment!=='live'||r.provider==='paystack'&&(r.merchant_account!==config.merchantAccount||r.entity!==config.entity)))throw Error();
   await H.resolveHistoricalSales(db,purchases.map(p=>({id:n(p.id),transactionId:p.transaction_id,currency:p.currency,amountMinor:toMinor(p.amount,p.currency)})),{subjectId,scholarId});
   const byId=new Map(purchases.map(p=>[n(p.id),p])),baselineCount=n(audit.baseline_count);
   const verify=require('../coursePayments/historicalSources').createStoredSourceVerifier({
    verifyProvenance:async fact=>n(fact.sale_ordinal)<=baselineCount||fact.source_kind==='paystack_ng'});
   for(const fact of facts)if(!await verify(db,fact,byId.get(n(fact.purchase_id))))throw Error();
  }catch(e){if(e.code?.startsWith('ER_'))throw e;deny('PAYSTACK_ELIGIBILITY_HISTORY_REVIEW_REQUIRED');}
  let checked;try{checked=await store.verifyLifetime(db,{subjectId,scholarId});}catch(e){if(e.code?.startsWith('ER_'))throw e;deny('PAYSTACK_ELIGIBILITY_HISTORY_REVIEW_REQUIRED');}
  const [[counts]]=await q(`SELECT (SELECT COUNT(*) FROM paystack_ng_orders WHERE subject_id=? AND scholar_id=? AND state='fulfilled') AS fulfilled,
   (SELECT COUNT(*) FROM paystack_ng_transactions t JOIN paystack_ng_orders o ON o.id=t.order_id WHERE o.subject_id=? AND o.scholar_id=?) AS transactions`,[...scope,...scope]);
  if(n(counts.fulfilled)!==checked.ownAllocations.length||n(counts.transactions)!==checked.ownAllocations.length)
   deny('PAYSTACK_ELIGIBILITY_HISTORY_REVIEW_REQUIRED');
  let changed=newBaseline;
  if(!checked.counter){const b=checked.baseline;await q('INSERT INTO paystack_ng_sale_counters(subject_id,scholar_id,historical_verified_sales,ng_successful_sales,successful_sales) VALUES(?,?,?,?,?)',[...scope,b.historicalSales,b.ngSales,b.successfulSales]);changed=true;}
  if(!offerings.length){await q("INSERT INTO paystack_ng_offerings(subject_id,scholar_id,merchant_account,environment,entity,currency,total_minor,policy_version,approved) VALUES(?,?,?,'live',?,'NGN',150000,?,1)",[...scope,config.merchantAccount,RULE.entity,RULE.version]);changed=true;}
  else if(n(offerings[0].approved)!==1){await q('UPDATE paystack_ng_offerings SET approved=1 WHERE subject_id=? AND scholar_id=? AND merchant_account=? AND environment=?',[...scope,config.merchantAccount,'live']);changed=true;}
  if(changed)await require('../operations/common').audit(db,actor,'PAYSTACK_COURSE_ELIGIBLE','course_workflow',offeringId,
   {subjectId,scholarId,merchantAccount:config.merchantAccount,environment:'live',releaseDigest:config.releaseDigest,baselineSales:checked.baseline.successfulSales,newBaseline,hidden:n(rows[0].hidden)===1});
  return {provider:'paystack',eligible:true,hidden:n(rows[0].hidden)===1,provisioned:changed};
 }};
}
// No request body, bank status, pilot authorization or individual course signature
// can select the merchant or turn this integration on.
const workflowPayments={
 enabled:()=>process.env.PAYSTACK_NG_MODE==='live'&&process.env.PAYSTACK_NG_APPROVAL_MODE==='public-commercial-v1',
 async provision(db,context){if(!this.enabled())return undefined;return require('./runtime').provisionPublishedCourse(db,context);}
};
module.exports={createPublicationEligibility,workflowPayments};
