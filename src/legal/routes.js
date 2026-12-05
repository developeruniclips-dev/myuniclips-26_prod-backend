'use strict';
const router=require('express').Router(),{pool}=require('../config/db');
const {authMiddleware}=require('../middleware/auth');
const legal=require('./service').createLegal();
const run=work=>async(req,res)=>{try{res.set('Cache-Control','no-store');const result=await work(req);if(result?.status&&result?.body)return res.status(result.status).json(result.body);res.json(result);}catch(e){res.status(e.status||503).json({code:e.code||'LEGAL_UNAVAILABLE',message:'Legal information is unavailable. Please try again before continuing.'});}};
router.get('/documents/:id',run(req=>legal.current(pool,req.params.id)));
router.get('/entities/:market',run(req=>{const entities=require('./entities.json');if(!entities.verified||!entities.markets[req.params.market])require('./service').fail('LEGAL_ENTITY_VERIFICATION_REQUIRED',503);return{...entities.markets[req.params.market],market:req.params.market,contact:'support@myuniclips.com'};}));
router.get('/accepted/:id',authMiddleware,run(async req=>{const id=Number(req.params.id);if(!Number.isSafeInteger(id)||id<1)require('./service').fail('LEGAL_RECORD_INVALID',400);const [[row]]=await pool.query('SELECT a.*,p.content_text,p.effective_at FROM legal_acceptances a JOIN legal_publications p ON p.document_id=a.document_id AND p.version=a.version WHERE a.id=? AND a.user_id=?',[id,req.user.id]);if(!row)require('./service').fail('LEGAL_RECORD_NOT_FOUND',404);return row;}));
router.post('/cookie-choices',run(req=>legal.cookieChoice(pool,req.body)));
router.post('/withdrawal',run(req=>require('./withdrawal').submit(pool,req.body)));
router.post('/staff/:action',authMiddleware,run(async req=>{
 const actor=await require('./staff').authenticate(req,{proposal:req.params.action==='fi-propose'}),input=req.body;
 if(['fi-propose','fi-execute','fi-reconcile','fi-due','fi-cancel'].includes(req.params.action)){
  const runtime=require('../services/paymentRelease').paymentRuntime();if(!runtime.finance)require('./service').fail('FI_ARCHITECTURE_REVIEW_REQUIRED');
  if(req.params.action==='fi-due'){if(input.confirmation!=='PROCESS DUE FINNISH PAYOUTS')require('./service').fail('FI_BATCH_CONFIRMATION_REQUIRED');return runtime.processDue(Number(input.afterId||0));}
  return runtime.finance[{'fi-propose':'propose','fi-execute':'execute','fi-reconcile':'reconcile','fi-cancel':'cancel'}[req.params.action]](actor,input);
 }
 return require('../services/operations/common').tx(pool,async db=>{
  if(req.params.action==='minimize')return require('./privacy').minimize(db,{actorId:actor.id,targetId:Number(input.userId),caseId:Number(input.caseId),decisionReference:input.decisionReference,confirmation:input.confirmation,review:input.review});
  if(req.params.action==='restore-manifest')return require('./privacy').restoreManifest(db);
  if(req.params.action==='withdrawals'){const [rows]=await db.query('SELECT request_id,customer_name,contact_email,contract_reference,received_at,support_case_id,confirmation_state FROM legal_withdrawals ORDER BY received_at DESC LIMIT 100');return{notices:rows};}
  if(req.params.action==='confirmations'){const [rows]=await db.query('SELECT id,source_key,state,created_at,attempted_at,delivered_at FROM legal_confirmations ORDER BY id DESC LIMIT 100');return{confirmations:rows};}
  require('./service').fail('LEGAL_ACTION_UNKNOWN',404);
 });
}));
router.post('/closures/:id',authMiddleware,run(async req=>require('../middleware/authAdmission').sharedAuthAdmission.run(()=>require('../services/authLifecycle').lockedSession(req.user,async(db,actor)=>{
 const lifecycle=require('../services/authLifecycle'),roles=await lifecycle.rolesFor(db,actor.id);
 if(!roles.includes('SuperAdmin'))require('./service').fail('PRIVACY_AUTHORITY_REQUIRED',403);
 const proof=await require('../utils/passwordHasher').verifyPassword(req.body.password,actor.password);
 const security=require('../utils/authSecurity'),factor=security.factorState(actor.two_factor_backup_codes);
 if(!proof.valid||Number(actor.two_factor_enabled)!==1||!security.consumeFactor(actor,factor,{token:req.body.token,backupCode:req.body.backupCode},Date.now())){await lifecycle.failedAttempt(db,actor);return{status:401,body:{code:'PRIVACY_REAUTH_REQUIRED'}};}
 await db.query('UPDATE users SET two_factor_backup_codes=? WHERE id=?',[JSON.stringify(factor),actor.id]);
 const result=await require('./closure').closeAccount(db,{actorId:actor.id,targetId:Number(req.params.id),caseId:Number(req.body.caseId),identityReference:req.body.identityReference,confirmation:req.body.confirmation});
 await require('../services/operations/common').audit(db,{id:actor.id},'ACCOUNT_CLOSED','users',Number(req.params.id),{caseId:Number(req.body.caseId),reviewState:result.reviewState});
 return{status:200,body:result};
}))));
router.get('/accepted',authMiddleware,run(async req=>{const [rows]=await pool.query('SELECT a.id,a.document_id,a.version,a.content_hash,a.accepted_at,a.market,a.entity,a.context,a.operation_id,a.associated_id,p.content_text,p.effective_at FROM legal_acceptances a JOIN legal_publications p ON p.document_id=a.document_id AND p.version=a.version WHERE a.user_id=? ORDER BY a.id DESC LIMIT 100',[req.user.id]);return{acceptances:rows};}));
module.exports=router;
