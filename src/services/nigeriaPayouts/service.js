'use strict';
const crypto=require('node:crypto'),S=require('./security'),A=require('../../utils/authSecurity');
const {sharedAuthAdmission}=require('../../middleware/authAdmission');
const activeStates=['reserved','uncertain','otp','pending','review'];
const canonical=v=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])])):Array.isArray(v)?v.map(canonical):v;
const actionDigest=(action,input)=>S.hash([action,canonical(input)]);
function createService({pool:rawPool,provider,config,policy=null,assertExecution,assertRead=()=>{},protection,
 passwordVerifier=require('../../utils/passwordHasher').verifyPassword,clock=Date.now,flushNotifications=async()=>{}}){
 const now=()=>new Date(clock()),one=async(db,sql,args=[])=>(await db.query(sql,args))[0][0];
 const pool={async getConnection(){const c=await rawPool.getConnection();return new Proxy(c,{get(t,k){if(k==='query')return async(sql,args)=>{try{return await t.query(typeof sql==='string'?{sql,timeout:10000}:{...sql,timeout:10000},args);}catch(e){if(e.code==='PROTOCOL_SEQUENCE_TIMEOUT')t.destroy();throw e;}};const v=t[k];return typeof v==='function'?v.bind(t):v;}});},async query(sql,args){const c=await this.getConnection();let failed=false;try{return await c.query(sql,args);}catch(e){failed=true;c.destroy();throw e;}finally{if(!failed)c.release();}}};
 const context={merchant:config.merchantAccount,environment:config.environment,entity:'UNICLIPS_NIGERIA_LIMITED',provider:'paystack',currency:'NGN'};
 let maintenanceState={lastAt:null,preparationCode:null};
 async function recordPolicy(db){if(policy)await db.query('INSERT IGNORE INTO ng_payout_policies(policy_digest,policy,release_digest,approval_reference,first_used_at) VALUES(?,?,?,?,?)',[policy.digest,JSON.stringify(policy),config.releaseDigest,policy.approvalReference,now()]);}
 async function tx(work){const db=await pool.getConnection();let broken=false,started=false;try{await db.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');await db.beginTransaction();started=true;const r=await work(db);await db.commit();return r;}catch(e){if(!started){broken=true;db.destroy();}else try{await db.rollback();}catch{broken=true;db.destroy();}throw e;}finally{if(!broken)db.release();}}
 async function event(db,p,actor,action,details={},evidence=null){await db.query('INSERT INTO ng_payout_events(payout_id,scholar_id,actor_id,action,evidence_digest,details,created_at) VALUES(?,?,?,?,?,?,?)',[p.id||null,p.scholar_id,actor,action,evidence,JSON.stringify(details),now()]);}
 async function account(db,id){
  id=S.minor(id);await db.query('INSERT IGNORE INTO ng_payout_accounts(scholar_id,merchant,environment) VALUES(?,?,?)',[id,context.merchant,context.environment]);
  const p=await one(db,'SELECT * FROM ng_payout_accounts WHERE scholar_id=? FOR UPDATE',[id]);
  if(p.merchant!==context.merchant||p.environment!==context.environment)S.fail('ACCOUNT_SCOPE');return p;
 }
 async function hold(db,id,reason){await db.query('UPDATE ng_payout_accounts SET revision=revision+1,security_hold=1,hold_reason=? WHERE scholar_id=?',[reason,id]);}
 async function destination(db,id){
  const p=await one(db,'SELECT * FROM ng_bank_profiles WHERE scholar_id=? FOR UPDATE',[id]);
  if(!p?.destination_id)S.fail('BANK_DETAILS_REQUIRED');
  if(p.merchant!==context.merchant||p.environment!==context.environment)S.fail('DESTINATION_SCOPE');
  const d=await one(db,'SELECT * FROM ng_bank_destinations WHERE id=? AND scholar_id=?',[p.destination_id,id]);
  const unresolved=await one(db,"SELECT id FROM ng_bank_challenges WHERE scholar_id=? AND state IN ('creating','uncertain') LIMIT 1",[id]);
  if(!d||unresolved||d.merchant!==context.merchant||d.environment!==context.environment||!/^RCP_[A-Za-z0-9]{5,90}$/.test(d.recipient_code))S.fail('DESTINATION_REVIEW');
  return {...d,revision:p.revision};
 }
 async function census(db,id){
  const [allocations]=await db.query('SELECT * FROM paystack_ng_allocations WHERE scholar_id=? ORDER BY order_id LIMIT 10001',[id]);
  if(allocations.length>10000)S.fail('CENSUS_CAPACITY',503);
  const [purchases]=await db.query('SELECT * FROM subject_purchases WHERE scholar_id=? ORDER BY id LIMIT 10001',[id]);
  if(purchases.length>10000)S.fail('CENSUS_CAPACITY',503);
  const facts=await require('../coursePayments/reporting').purchaseEvidence(db,purchases),byPurchase=new Map(facts.map(p=>[Number(p.id),p]));
  const [releases]=await db.query('SELECT order_id,SUM(amount_minor) AS amount FROM ng_payout_releases WHERE scholar_id=? GROUP BY order_id',[id]);
  const released=new Map(releases.map(r=>[r.order_id,S.minor(r.amount,true)]));
  const [uses]=await db.query("SELECT i.order_id,p.state,SUM(i.amount_minor) AS amount FROM ng_payout_items i JOIN ng_payouts p ON p.id=i.payout_id WHERE p.scholar_id=? AND p.state NOT IN ('proposed','cancelled','failed','reversed') GROUP BY i.order_id,p.state",[id]);
  const consumed=new Map(),paid=new Map(),reserved=new Map();
  for(const r of uses){const n=S.minor(r.amount),map=r.state==='success'?paid:reserved;map.set(r.order_id,(map.get(r.order_id)||0)+n);consumed.set(r.order_id,(consumed.get(r.order_id)||0)+n);}
  const [alerts]=await db.query("SELECT order_id FROM paystack_ng_events WHERE merchant_account=? AND environment=? AND state='review' AND (event_type LIKE 'refund.%' OR event_type LIKE 'charge.dispute.%') LIMIT 10001",[context.merchant,context.environment]);if(alerts.length>10000)S.fail('CENSUS_CAPACITY',503);
  const finance=await require('../nigeriaFinance/effects').read(db,allocations.map(a=>a.order_id));
  const balances=[];let total=0,held=0,available=0,paidMinor=0,reservedMinor=0,cancelledMinor=0,financialHeldMinor=0,platformPostPayoutRefundScholarMinor=0,review=false;
  for(const a of allocations){
   const p=byPurchase.get(Number(a.purchase_id));
   if(a.merchant_account!==context.merchant||a.environment!==context.environment||a.entity!==context.entity||a.currency!=='NGN'||p?.verificationState!=='verified'||p.provider!=='paystack'||Number(p.scholarMinor)!==S.minor(a.scholar_minor)) {review=true;continue;}
   const earned=S.minor(a.scholar_minor),r=released.get(a.order_id)||0,c=consumed.get(a.order_id)||0;
   if(r>earned||c>r)S.fail('LEDGER_CONFLICT');
   // The reconciled original allocation remains manual-release only.
   const recovery=require('./recoveryReconciliation').status(a,p.recoveryReconciled),recoveryProtected=recovery.protected;
   const financialHold=finance.holds.has(a.order_id)||recoveryProtected||!!p.adjustments?.length||alerts.some(e=>!e.order_id||e.order_id===a.order_id);
   const position=require('../nigeriaFinance/effects').balance({earned,released:r,paid:paid.get(a.order_id)||0,reserved:reserved.get(a.order_id)||0,refunded:finance.shares.get(a.order_id)?.scholarMinor||0,hold:financialHold});
   const row={orderId:a.order_id,purchaseId:a.purchase_id,earnedMinor:earned,releasedMinor:r,availableMinor:position.availableMinor,cancelledMinor:position.cancelledMinor,paidMinor:paid.get(a.order_id)||0,reservedMinor:reserved.get(a.order_id)||0,paidAt:p.created_at,financialHold,manualRecoveryReleaseRequired:recovery.manualReleaseRequired&&r<earned};
   balances.push(row);total+=earned;held+=position.heldMinor;cancelledMinor+=position.cancelledMinor;platformPostPayoutRefundScholarMinor+=position.platformRefundLossMinor;available+=row.availableMinor;paidMinor+=row.paidMinor;reservedMinor+=row.reservedMinor;financialHeldMinor+=financialHold?earned-c:0;
   if(p.adjustments?.some(x=>x.kind==='refund'&&['processed','completed','success'].includes(x.state)))platformPostPayoutRefundScholarMinor+=row.paidMinor;
  }
  if([...released.keys(),...consumed.keys()].some(k=>!balances.some(a=>a.orderId===k)))review=true;
  if(![total,held,available,paidMinor,reservedMinor].every(Number.isSafeInteger))S.fail('AMOUNT_OVERFLOW');
  return {totalMinor:total,heldMinor:held,availableMinor:available,reservedMinor,paidMinor,financialHeldMinor,platformPostPayoutRefundScholarMinor,cancelledLiabilityMinor:cancelledMinor,outstandingLiabilityMinor:total-paidMinor-cancelledMinor,reviewRequired:review,allocations:balances};
 }
 async function safeCensus(db,id){const r=await census(db,id);if(r.reviewRequired)S.fail('FINANCIAL_REVIEW_REQUIRED');return r;}
 async function proof(db,a,action,input,token){
  if(typeof token!=='string'||!/^\w{64}$/.test(token))S.fail('FRESH_AUTH_REQUIRED',403);
  const r=await one(db,'SELECT * FROM ng_payout_proofs WHERE token_hash=? FOR UPDATE',[S.hash(token)]);
  if(!r||r.actor_id!==a.id||r.session_hash!==a.sessionHash||r.email_hash!==a.emailHash||r.action_digest!==actionDigest(action,input)||r.used_at||new Date(r.expires_at)<=now())S.fail('FRESH_AUTH_REQUIRED',403);
  await db.query('UPDATE ng_payout_proofs SET used_at=? WHERE token_hash=?',[now(),r.token_hash]);
 }
 async function reauthenticate(claims,{action,input,password,token,backupCode}){
  if(!['release','authorize','execute','finalize','cancel','bank-receipt','finance-restore-access','finance-execute','finance-resolve','finance-evidence','finance-bank-authorize','finance-hold-clear','finance-transfer-review'].includes(action)||!input||typeof input!=='object'||JSON.stringify(input).length>4000||!A.passwordInput(password))S.fail('INPUT_INVALID',400);
  return sharedAuthAdmission.run(()=>tx(async db=>{
   const a=await S.actor(db,claims,['SuperAdmin']);
   const bucket=Math.floor(clock()/600000);
   await db.query("INSERT INTO ng_bank_limits(actor_id,action,bucket,attempts) VALUES(?,'payout-auth',?,1) ON DUPLICATE KEY UPDATE attempts=attempts+1",[a.id,bucket]);
   const rate=await one(db,"SELECT attempts FROM ng_bank_limits WHERE actor_id=? AND action='payout-auth' AND bucket=?",[a.id,bucket]);
   if(rate.attempts>5)return {denied:'RATE_LIMIT'};
   const verified=await passwordVerifier(password,a.password),state=A.factorState(a.two_factor_backup_codes);
   if(!verified.valid||Number(a.two_factor_enabled)!==1||!A.consumeFactor(a,state,{token,backupCode},clock()))return {denied:'AUTH_FAILED'};
   await db.query('UPDATE users SET two_factor_backup_codes=? WHERE id=?',[JSON.stringify(state),a.id]);
   const value=crypto.randomBytes(32).toString('hex'),expires=new Date(clock()+300000);
   await db.query('INSERT INTO ng_payout_proofs(token_hash,actor_id,session_hash,email_hash,action_digest,expires_at) VALUES(?,?,?,?,?,?)',[S.hash(value),a.id,a.sessionHash,a.emailHash,actionDigest(action,input),expires]);
   return {proof:value,expiresAt:expires};
  })).then(r=>{if(r.denied)S.fail(r.denied,r.denied==='RATE_LIMIT'?429:403);return r;});
 }
 async function admitted(db,claims,action,input,token,id){
  const a=await S.actor(db,claims,['SuperAdmin']);if(a.id===Number(id))S.fail('SELF_AUTHORIZATION',403);
  await proof(db,a,action,input,token);if(!policy)S.fail('POLICY_UNAPPROVED',503);await assertExecution(db);await recordPolicy(db);
  if(policy.frequency==='twice-monthly'){require('./calendar').assertExecutionDay(now(),policy);}
  const p=await account(db,id);if(p.security_hold)S.fail('SECURITY_HOLD');await S.scholar(db,id);return a;
 }
 async function release(claims,input,token){
  const {orderId,amountMinor,releaseId}=input;S.uuid(orderId);S.uuid(releaseId);S.minor(amountMinor);S.note(input.note);
  return tx(async db=>{
   const allocation=await one(db,'SELECT scholar_id FROM paystack_ng_allocations WHERE order_id=?',[orderId]);if(!allocation)S.fail('ALLOCATION_NOT_FOUND',404);
   const a=await admitted(db,claims,'release',input,token,allocation.scholar_id),prior=await one(db,'SELECT * FROM ng_payout_releases WHERE id=?',[releaseId]);
   if(prior){if(prior.order_id!==orderId||Number(prior.amount_minor)!==Number(amountMinor)||prior.actor_id!==a.id)S.fail('IDEMPOTENCY_CONFLICT');return {released:true,duplicate:true};}
   const c=await safeCensus(db,allocation.scholar_id),row=c.allocations.find(x=>x.orderId===orderId);
   if(!row||row.financialHold||row.earnedMinor-row.releasedMinor<amountMinor)S.fail('INSUFFICIENT_HELD_EARNINGS');
   if(policy.frequency==='twice-monthly'&&(require('./calendar').scheduledDate(row.paidAt,policy).eligibleDate>require('./calendar').lagosDate(now())||Number(amountMinor)!==row.earnedMinor-row.releasedMinor))S.fail('HOLD_PERIOD');
   if(clock()-new Date(row.paidAt).getTime()<policy.holdDays*86400000)S.fail('HOLD_PERIOD');
   await db.query('INSERT INTO ng_payout_releases(id,order_id,scholar_id,amount_minor,policy_digest,actor_id,note,created_at) VALUES(?,?,?,?,?,?,?,?)',[releaseId,orderId,allocation.scholar_id,amountMinor,policy.digest,a.id,input.note,now()]);
   await event(db,{scholar_id:allocation.scholar_id},a.id,'earnings_released',{releaseId,orderId,amountMinor,policyDigest:policy.digest,...(row.manualRecoveryReleaseRequired?{recoveryReconciliation:require('./recoveryReconciliation').evidence}:{})});return {released:true};
  });
 }
 async function propose(claims,input){
  const id=S.uuid(input.requestKey),scholarId=S.minor(input.scholarId),amount=S.minor(input.amountMinor);
  if(Object.keys(input).some(k=>!['requestKey','scholarId','amountMinor','finalSettlement'].includes(k)))S.fail('INPUT_INVALID',400);
  if(input.finalSettlement!==undefined&&input.finalSettlement!==true)S.fail('INPUT_INVALID',400);
  return tx(async db=>{
   const a=await S.actor(db,claims,['Admin','SuperAdmin']);if(!policy)S.fail('POLICY_UNAPPROVED',503);await assertExecution(db);await recordPolicy(db);
   if(a.id===scholarId)S.fail('SELF_AUTHORIZATION',403);const ac=await account(db,scholarId);if(ac.security_hold)S.fail('SECURITY_HOLD');await S.scholar(db,scholarId);
   const prior=await one(db,'SELECT * FROM ng_payouts WHERE request_key=?',[id]);if(prior){if(prior.scholar_id!==scholarId||Number(prior.amount_minor)!==amount||prior.proposed_by!==a.id||!!(typeof prior.policy_snapshot==='string'?JSON.parse(prior.policy_snapshot):prior.policy_snapshot)?.finalSettlement!==(input.finalSettlement===true))S.fail('IDEMPOTENCY_CONFLICT');return publicPayout(prior);}
   const owner=await one(db,'SELECT * FROM users WHERE id=?',[scholarId]);if(owner?.closed_at&&input.finalSettlement!==true)S.fail('FINAL_SETTLEMENT_REVIEW_REQUIRED');
   const d=await destination(db,scholarId),c=await safeCensus(db,scholarId);const finalSettlement=await require('../../legal/finalSettlement').proposal(db,{scholarId,amount,available:c.availableMinor,requested:input.finalSettlement});if(amount>c.availableMinor)S.fail('INSUFFICIENT_AVAILABLE_EARNINGS');
   const reference='ucng_'+crypto.randomBytes(16).toString('hex');
   await insertProposal(db,{id,reference,scholarId,d,amount,actor:a.id,finalSettlement});
   const p=await one(db,'SELECT * FROM ng_payouts WHERE id=?',[id]);await event(db,p,a.id,'payout_proposed',{amountMinor:amount,destinationId:d.id});return publicPayout(p);
  });
 }
 async function insertProposal(db,{id,reference,scholarId,d,amount,actor=null,batch=null,scheduled=null,finalSettlement=null}){
  require('./providerLimits').assertTransfer(amount);const feeBudget=require('./fees').budget(amount,policy,now());
  await db.query("INSERT INTO ng_payouts(id,request_key,reference,scholar_id,merchant,environment,entity,provider,currency,destination_id,destination_revision,recipient_code,destination_fingerprint,bank_name,account_last4,amount_minor,fee_budget_minor,policy_digest,release_digest,state,proposed_by,batch_id,scheduled_date,policy_snapshot,created_at,updated_at) VALUES(?,?,?,?,?,?,?,'paystack','NGN',?,?,?,?,?,?,?,?,?,?,'proposed',?,?,?,?,?,?)",[id,id,reference,scholarId,context.merchant,context.environment,context.entity,d.id,d.revision,d.recipient_code,d.fingerprint,d.bank_name,d.account_last4,amount,feeBudget,policy.digest,config.releaseDigest,actor,batch,scheduled,JSON.stringify(finalSettlement?{...policy,finalSettlement}:policy),now(),now()]);
 }
 const publicPayout=p=>({id:p.id,reference:p.reference,scholarId:p.scholar_id,batchId:p.batch_id,scheduledDate:p.scheduled_date,policyDigest:p.policy_digest,finalSettlement:!!(typeof p.policy_snapshot==='string'?JSON.parse(p.policy_snapshot):p.policy_snapshot)?.finalSettlement,amountMinor:S.minor(p.amount_minor),currency:p.currency,state:p.state,authorizationUnavailableReason:p.state==='proposed'&&(p.policy_digest!==policy?.digest||p.release_digest!==config.releaseDigest)?'NG_PAYOUT_STATE_CHANGED':null,version:Number(p.version),bankName:p.bank_name,accountLast4:p.account_last4,feeMinor:p.actual_fee_minor==null?null:S.minor(p.actual_fee_minor,true),bankReceiptState:p.bank_receipt_state,createdAt:p.created_at,updatedAt:p.updated_at});
 function payoutScope(p){if(!p||p.merchant!==context.merchant||p.environment!==context.environment||p.entity!==context.entity||p.provider!=='paystack'||p.currency!=='NGN')S.fail('TRANSFER_SCOPE');return p;}
 async function lockedPayout(db,id){S.uuid(id);const p=await one(db,'SELECT * FROM ng_payouts WHERE id=?',[id]);if(!p)S.fail('NOT_FOUND',404);payoutScope(p);await account(db,p.scholar_id);return payoutScope(await one(db,'SELECT * FROM ng_payouts WHERE id=? FOR UPDATE',[id]));}
 function version(p,input){if(Number(input.version)!==Number(p.version))S.fail('STATE_CHANGED');if(input.confirmation!==`PAYOUT ${p.id} ${p.amount_minor} NGN ${p.account_last4}`)S.fail('CONFIRMATION_REQUIRED',400);}
 async function authorize(claims,input,token){
  return tx(async db=>{
   const a=await S.actor(db,claims,['SuperAdmin']),p=await lockedPayout(db,input.payoutId);
   // Account first for every financial mutation; all allocation consumption serializes here.
   await admitted(db,claims,'authorize',input,token,p.scholar_id);version(p,input);
   if(p.state!=='proposed'||p.policy_digest!==policy.digest||p.release_digest!==config.releaseDigest)S.fail('STATE_CHANGED');
   await require('../../legal/finalSettlement').recheck(db,p,typeof p.policy_snapshot==='string'?JSON.parse(p.policy_snapshot):p.policy_snapshot);
   const d=await destination(db,p.scholar_id);if(d.id!==p.destination_id||d.revision!==p.destination_revision||d.fingerprint!==p.destination_fingerprint||d.recipient_code!==p.recipient_code)S.fail('DESTINATION_CHANGED');
   const c=await safeCensus(db,p.scholar_id);if(c.availableMinor<Number(p.amount_minor))S.fail('INSUFFICIENT_AVAILABLE_EARNINGS');
   let remaining=Number(p.amount_minor);for(const r of c.allocations){const n=Math.min(remaining,r.availableMinor);if(n){await db.query('INSERT INTO ng_payout_items(payout_id,order_id,amount_minor) VALUES(?,?,?)',[p.id,r.orderId,n]);remaining-=n;}if(!remaining)break;}
   if(remaining)S.fail('LEDGER_CONFLICT');await db.query("UPDATE ng_payouts SET state='reserved',authorized_by=?,version=version+1,updated_at=? WHERE id=?",[a.id,now(),p.id]);await event(db,p,a.id,'payout_authorized',{amountMinor:Number(p.amount_minor),destinationId:p.destination_id});return publicPayout(await one(db,'SELECT * FROM ng_payouts WHERE id=?',[p.id]));
  });
 }
 async function checkDestination(p){
  const d=await one(pool,'SELECT * FROM ng_bank_destinations WHERE id=? AND scholar_id=?',[p.destination_id,p.scholar_id]);if(!d||d.recipient_code!==p.recipient_code||d.fingerprint!==p.destination_fingerprint)S.fail('DESTINATION_CHANGED');
  const remote=await provider.recipient(d);
  if(protection.fingerprint(context.environment+':'+context.merchant+':'+d.bank_code+':'+remote.details.account_number)!==d.fingerprint)S.fail('RECIPIENT_MISMATCH');
 }
 async function execute(claims,input,token,{otp}={}){
  const action=otp===undefined?'execute':'finalize';
  // Authenticate once before provider reads and again when consuming the action proof.
  const initial=await tx(async db=>{await S.actor(db,claims,['SuperAdmin']);return lockedPayout(db,input.payoutId);});
  await checkDestination(initial);const funding=await provider.balance();
  const p=await tx(async db=>{
   const a=await S.actor(db,claims,['SuperAdmin']),p=await lockedPayout(db,input.payoutId);await admitted(db,claims,action,input,token,p.scholar_id);version(p,input);
   const snapshot=typeof p.policy_snapshot==='string'?JSON.parse(p.policy_snapshot):p.policy_snapshot;
   if(!snapshot||snapshot.digest!==p.policy_digest||p.state!==(otp===undefined?'reserved':'otp')||otp===undefined&&p.attempted_at)S.fail('NO_BLIND_RETRY');
   await require('../../legal/finalSettlement').recheck(db,p,snapshot);
   if(snapshot.frequency==='twice-monthly'||policy.frequency==='twice-monthly'){
    if(snapshot.frequency==='twice-monthly'&&!require('./calendar').fixedActive(policy,now()))require('./calendar').assertExecutionDay(now(),snapshot);
    const currentFee=require('./fees').budget(Number(p.amount_minor),policy,now()),requiredFee=require('./calendar').fixedActive(policy,now())?currentFee:Math.max(currentFee,require('./fees').budget(Number(p.amount_minor),snapshot,now()));
    if(requiredFee>Number(p.fee_budget_minor))S.fail('FEE_SCHEDULE_REVIEW_REQUIRED');
   }
   const d=await destination(db,p.scholar_id);if(d.id!==p.destination_id||d.revision!==p.destination_revision)S.fail('DESTINATION_CHANGED');
   const ledger=await safeCensus(db,p.scholar_id),[items]=await db.query('SELECT order_id,amount_minor FROM ng_payout_items WHERE payout_id=?',[p.id]);
   if(!items.length||items.some(i=>!ledger.allocations.some(r=>r.orderId===i.order_id&&!r.financialHold))||items.reduce((n,i)=>n+S.minor(i.amount_minor),0)!==Number(p.amount_minor))S.fail('FINANCIAL_REVIEW_REQUIRED');
   require('./providerLimits').assertTransfer(Number(p.amount_minor));
   if(funding<Number(p.amount_minor)+Number(p.fee_budget_minor))S.fail('INSUFFICIENT_PROVIDER_FUNDS');
   // Commit uncertain BEFORE the external POST. Restart may verify but can never resubmit.
   await db.query("UPDATE ng_payouts SET state='uncertain',attempted_at=COALESCE(attempted_at,?),version=version+1,updated_at=? WHERE id=?",[now(),now(),p.id]);
   await event(db,p,a.id,otp===undefined?'transfer_submission_started':'transfer_otp_submission_started',{reference:p.reference,fundingObservedMinor:funding});return p;
  });
  try{if(otp===undefined)await provider.submit(p);else await provider.finalize(p,otp);}catch{return {id:p.id,state:'uncertain',verificationRequired:true};}
  // Request acceptance is never payment evidence. Even a success POST must be independently read.
  try{return await reconcile(p.id);}catch{return {id:p.id,state:'uncertain',verificationRequired:true};}
 }
 async function reconcile(id,{allowReview=false}={}){
  assertRead();const initial=await one(pool,'SELECT * FROM ng_payouts WHERE id=?',[S.uuid(id)]);if(!initial?.attempted_at)S.fail('TRANSFER_NOT_ATTEMPTED');
  payoutScope(initial);
  const verified=await provider.verify(initial.reference);let outcome;
  try{
   outcome=require('./provider').transferMatches(verified.data,initial);
   const dest=await one(pool,'SELECT * FROM ng_bank_destinations WHERE id=? AND scholar_id=?',[initial.destination_id,initial.scholar_id]),remote=verified.data.recipient;
   if(!dest||remote.details?.bank_code!==dest.bank_code||!/^\d{10}$/.test(remote.details?.account_number||'')||protection.fingerprint(context.environment+':'+context.merchant+':'+dest.bank_code+':'+remote.details.account_number)!==initial.destination_fingerprint)S.fail('RECIPIENT_MISMATCH');
  }catch(e){await tx(async db=>{const p=await lockedPayout(db,id);await hold(db,p.scholar_id,'transfer_evidence_mismatch');await db.query("UPDATE ng_payouts SET state='review',version=version+1,updated_at=? WHERE id=?",[now(),id]);await event(db,p,null,'transfer_evidence_mismatch',{},verified.digest);});throw e;}
  return tx(async db=>{
   const p=await lockedPayout(db,id);
   if(p.state==='review'&&outcome.state!=='reversed'){if(!allowReview)return publicPayout(p);const historicSuccess=await one(db,"SELECT id FROM ng_payout_events WHERE payout_id=? AND action='provider_success' LIMIT 1",[p.id]);if(historicSuccess&&outcome.state!=='success')S.fail('REVERSAL_EVIDENCE_REQUIRED');if(!['success','failed'].includes(outcome.state))S.fail('TERMINAL_EVIDENCE_REQUIRED');}
   if(p.state==='reversed'&&outcome.state!=='reversed'||p.state==='success'&&['pending','otp'].includes(outcome.state))return publicPayout(p);
   if(['success','failed'].includes(p.state)&&outcome.state!==p.state&&outcome.state!=='reversed'){
    await hold(db,p.scholar_id,'provider_terminal_conflict');await db.query("UPDATE ng_payouts SET state='review',version=version+1,updated_at=? WHERE id=?",[now(),p.id]);await event(db,p,null,'terminal_conflict',{},verified.digest);return {id:p.id,state:'review'};
   }
   if(p.state==='cancelled')S.fail('TRANSFER_STATE_UNVERIFIED');
   if(p.state===outcome.state&&p.transfer_code===outcome.code)return publicPayout(p);
   if(outcome.fee!=null&&outcome.fee>Number(p.fee_budget_minor))await hold(db,p.scholar_id,'fee_budget_exceeded');
   await db.query('UPDATE ng_payouts SET state=?,transfer_code=?,actual_fee_minor=?,bank_receipt_state=IF(?=\'reversed\',\'contested\',bank_receipt_state),version=version+1,updated_at=? WHERE id=?',[outcome.state,outcome.code,outcome.fee,outcome.state,now(),p.id]);
   await event(db,p,null,'provider_'+outcome.state,{reference:p.reference,transferCode:outcome.code,feeMinor:outcome.fee,bankReceiptConfirmed:false},verified.digest);
   return publicPayout(await one(db,'SELECT * FROM ng_payouts WHERE id=?',[id]));
  });
 }
 async function cancel(claims,input,token){return tx(async db=>{
  const a=await S.actor(db,claims,['SuperAdmin']),p=await lockedPayout(db,input.payoutId);await proof(db,a,'cancel',input,token);version(p,input);
  if(!['proposed','reserved'].includes(p.state)||p.attempted_at)S.fail('NO_BLIND_RETRY');await db.query("UPDATE ng_payouts SET state='cancelled',version=version+1,updated_at=? WHERE id=?",[now(),p.id]);await event(db,p,a.id,'payout_cancelled',{note:S.note(input.note)});return {id:p.id,state:'cancelled'};
 });}
 async function bankReceipt(claims,input,token){return tx(async db=>{
  const a=await S.actor(db,claims,['SuperAdmin']),p=await lockedPayout(db,input.payoutId);await proof(db,a,'bank-receipt',input,token);version(p,input);
  if(a.id===p.scholar_id||p.state!=='success'||!['confirmed','contested'].includes(input.receiptState))S.fail('BANK_RECEIPT_REVIEW_REQUIRED');
  await db.query('UPDATE ng_payouts SET bank_receipt_state=?,version=version+1,updated_at=? WHERE id=?',[input.receiptState,now(),p.id]);if(input.receiptState==='contested')await hold(db,p.scholar_id,'bank_receipt_contested');
  await event(db,p,a.id,'bank_receipt_'+input.receiptState,{evidenceReference:S.note(input.evidenceReference)});return {id:p.id,bankReceiptState:input.receiptState};
 });}
 async function reportSecurity(claims,input){const result=await tx(async db=>{
  const a=await S.actor(db,claims,['Scholar','Admin','SuperAdmin']),id=a.roles.includes('Scholar')&&!a.roles.some(r=>['Admin','SuperAdmin'].includes(r))?a.id:S.minor(input.scholarId);
  await account(db,id);await hold(db,id,'reported_unauthorized_bank_change');await event(db,{scholar_id:id},a.id,'security_hold_reported',{note:S.note(input.note)});
  const u=await one(db,'SELECT email FROM users WHERE id=?',[id]),mailId=crypto.randomUUID();
  await db.query("INSERT INTO ng_bank_mail(id,scholar_id,kind,cipher,state,next_attempt,created_at) VALUES(?,?,'security_hold',?,'pending',?,?)",[mailId,id,protection.encrypt({email:u.email},'mail:'+mailId),now(),now()]);
  // No clear-hold/replacement action exists. Task 4 must resolve incidents under the approved waiting policy.
  return {securityHold:true,payoutsBlocked:true};
 });try{await flushNotifications();}catch{/* Durable outbox retries notification delivery. */}return result;}
 async function summary(claims,id){return tx(async db=>{
  const a=await S.actor(db,claims,['Scholar','Admin','SuperAdmin']);id=id==null?a.id:S.minor(id);if(id!==a.id&&!a.roles.some(r=>['Admin','SuperAdmin'].includes(r)))S.fail('AUTHORITY_REQUIRED',403);
  await S.scholar(db,id);const ac=await account(db,id),c=await census(db,id);
  const [rows]=await db.query('SELECT * FROM ng_payouts WHERE scholar_id=? ORDER BY created_at DESC,id DESC LIMIT 101',[id]);
  let bank=null,reason=null;try{bank=await destination(db,id);}catch(e){reason=e.code;}
  // A future forecast is advisory. Current execution still requires a covered
  // working day and verified fees, independently of the next scheduled cycle.
  let nextScheduledDate=null,calendarReason=null,currentCalendarReason=null,feeReason=null;
  if(policy?.frequency==='twice-monthly'){
   const C=require('./calendar');
   try{nextScheduledDate=C.cycleDate(now(),policy,{next:true});}catch(e){calendarReason=e.code;}
   try{C.assertExecutionDay(now(),policy);}catch(e){currentCalendarReason=e.code;}
  }
  if(policy)try{require('./fees').budget(Math.max(c.availableMinor,1),policy,now());}catch(e){feeReason=e.code;}
  const observedAt=now(),today=require('./calendar').lagosDate(observedAt);let overdueAvailableMinor=0,oldestAvailableScheduledDate=null;
  if(policy?.frequency==='twice-monthly')for(const row of c.allocations){if(!row.availableMinor)continue;try{const due=require('./calendar').scheduledDate(row.paidAt,policy).eligibleDate;if(due<today){overdueAvailableMinor+=row.availableMinor;if(!oldestAvailableScheduledDate||due<oldestAvailableScheduledDate)oldestAvailableScheduledDate=due;}}catch{/* Unknown dates are never described as verified overdue earnings. */}}
  let disbursementEnabled=true;try{await assertExecution(db);}catch{disbursementEnabled=false;}
  const proposalReason=!policy?'NG_PAYOUT_POLICY_UNAPPROVED':ac.security_hold?'NG_PAYOUT_SECURITY_HOLD':c.reviewRequired?'NG_PAYOUT_FINANCIAL_REVIEW_REQUIRED':!disbursementEnabled?'NG_PAYOUT_DISABLED':currentCalendarReason||feeReason||reason||(c.availableMinor===0?'NG_PAYOUT_NO_AVAILABLE_EARNINGS':c.availableMinor<require('./providerLimits').minimumMinor?'NG_PAYOUT_PROVIDER_MINIMUM':null);
  return {...c,forecast:require('./readOnlyForecast').forecast({census:c,policy,at:now(),securityHold:!!ac.security_hold,bankAvailable:!!bank,disbursementEnabled,schedulingReason:calendarReason||feeReason}),allocations:a.roles.includes('SuperAdmin')?c.allocations:undefined,minimumPayoutMinor:policy?.minimumMinor??null,scheduleMode:require('./calendar').fixedActive(policy,now())?'fixed-calendar-days-v1':'working-days-v1',scheduleEffectiveFrom:policy?.scheduleEffectiveFrom??null,nextScheduledDate,schedulingWarning:calendarReason,currentCalendarReason,feeReason,feesVerifiedThrough:policy?.feesVerifiedThrough??null,calendarCoverageThrough:require('./calendar').fixedActive(policy,now())?null:policy?.calendar?.coverageThrough??null,policyApproved:!!policy,disbursementEnabled,securityHold:!!ac.security_hold,payoutsAutomatic:false,automaticInclusion:policy?.automaticInclusion===true,eligible:!proposalReason,reason:proposalReason,
   observedAt,today,overdueAvailableMinor,oldestAvailableScheduledDate,destination:bank?{bankName:bank.bank_name,accountLast4:bank.account_last4,accountNameMasked:bank.account_name_masked}:null,history:rows.slice(0,100).map(publicPayout),historyHasMore:rows.length>100,historyBefore:rows.length>100?rows[99].id:null,bankReceiptNote:'Provider-confirmed success is distinct from independently confirmed bank receipt.'};
 });}
 async function list(claims){return tx(async db=>{await S.actor(db,claims,['Admin','SuperAdmin']);const [r]=await db.query('SELECT * FROM ng_payouts ORDER BY created_at DESC,id DESC LIMIT 100');return {payouts:r.map(publicPayout),policyApproved:!!policy,maintenanceState};});}
 async function history(claims,before){return tx(async db=>{
  const a=await S.actor(db,claims,['Learner','Scholar','Admin','SuperAdmin']);let clause='',args=[a.id];
  if(before){const last=await one(db,'SELECT created_at,id FROM ng_payouts WHERE id=? AND scholar_id=?',[S.uuid(before),a.id]);if(!last)S.fail('NOT_FOUND',404);clause=' AND (created_at<? OR (created_at=? AND id<?))';args.push(last.created_at,last.created_at,last.id);}
  const [rows]=await db.query('SELECT * FROM ng_payouts WHERE scholar_id=?'+clause+' ORDER BY created_at DESC,id DESC LIMIT 101',args);return {history:rows.slice(0,100).map(publicPayout),historyHasMore:rows.length>100,historyBefore:rows.length>100?rows[99].id:null};
 });}
 async function verify(claims,id){await tx(db=>S.actor(db,claims,['Admin','SuperAdmin']));return reconcile(id);}
 async function eligibility(id){return tx(async db=>{
  if(!policy)return {eligible:false,reason:'NG_PAYOUT_POLICY_UNAPPROVED'};await assertExecution(db);const ac=await account(db,id);if(ac.security_hold)return {eligible:false,reason:'NG_PAYOUT_SECURITY_HOLD'};
  await S.scholar(db,id);const d=await destination(db,id),c=await safeCensus(db,id);return {eligible:c.availableMinor>=require('./providerLimits').minimumMinor,reason:c.availableMinor>0&&c.availableMinor<require('./providerLimits').minimumMinor?'NG_PAYOUT_PROVIDER_MINIMUM':null,destinationId:d.id,revision:d.revision};
 });}
 const deterministicId=parts=>{const h=S.hash(parts);return h.slice(0,8)+'-'+h.slice(8,12)+'-'+h.slice(12,16)+'-'+h.slice(16,20)+'-'+h.slice(20,32);};
 async function prepareScheduled(){
  if(policy?.frequency!=='twice-monthly')return {prepared:0};assertRead();const C=require('./calendar'),today=C.lagosDate(now()),cycle=C.cycleDate(now(),policy),batch=deterministicId(['batch',cycle,policy.digest]);
  const [scholars]=await pool.query('SELECT DISTINCT scholar_id FROM paystack_ng_allocations WHERE merchant_account=? AND environment=? ORDER BY scholar_id LIMIT 10001',[context.merchant,context.environment]);if(scholars.length>10000)S.fail('CENSUS_CAPACITY',503);
  let prepared=0;for(const sc of scholars){
   try{await tx(async db=>{
    const ac=await account(db,sc.scholar_id);if(ac.security_hold)return;const owner=await one(db,'SELECT * FROM users WHERE id=?',[sc.scholar_id]);if(owner?.closed_at)return;await S.scholar(db,sc.scholar_id);await recordPolicy(db);
    const c=await safeCensus(db,sc.scholar_id);for(const row of c.allocations){
     if(row.financialHold||row.manualRecoveryReleaseRequired||row.releasedMinor===row.earnedMinor||now().getTime()<require('../../legal/financialPolicy').holdBoundary(row.paidAt,'NG'))continue;
     const due=C.scheduledDate(row.paidAt,policy);if(due.eligibleDate>today||due.eligibleDate>cycle)continue;
     const releaseId=deterministicId(['release',row.orderId,policy.digest]);
     await db.query('INSERT INTO ng_payout_releases(id,order_id,scholar_id,amount_minor,policy_digest,actor_id,note,created_at) VALUES(?,?,?,?,?,NULL,?,?)',[releaseId,row.orderId,sc.scholar_id,row.earnedMinor-row.releasedMinor,policy.digest,'Automatic maturity under '+policy.approvalReference,now()]);
     await event(db,{scholar_id:sc.scholar_id},null,'scheduled_earnings_matured',{orderId:row.orderId,amountMinor:row.earnedMinor-row.releasedMinor,policyDigest:policy.digest,eligibleDate:due.eligibleDate});
    }
    const current=await safeCensus(db,sc.scholar_id);if(current.availableMinor<require('./providerLimits').minimumMinor)return;
    const pending=await one(db,"SELECT id FROM ng_payouts WHERE scholar_id=? AND state IN ('proposed','reserved','uncertain','otp','pending','review') LIMIT 1",[sc.scholar_id]);if(pending)return;
    let d;try{d=await destination(db,sc.scholar_id);}catch{return;}
    await db.query('INSERT IGNORE INTO ng_payout_batches(id,cycle_date,policy_digest,calendar_digest,created_at) VALUES(?,?,?,?,?)',[batch,cycle,policy.digest,S.hash(policy.calendar),now()]);
    const existing=await one(db,'SELECT id FROM ng_payouts WHERE batch_id=? AND scholar_id=?',[batch,sc.scholar_id]);if(existing)return;
    if(C.fixedPolicy(policy)){
     const nominal=C.instructionCycle(cycle,policy),[priorCycles]=await db.query('SELECT scheduled_date,policy_snapshot FROM ng_payouts WHERE scholar_id=? AND batch_id IS NOT NULL AND scheduled_date BETWEEN ? AND ? LIMIT 1001',[sc.scholar_id,C.addDays(cycle,-32),C.addDays(cycle,32)]);
     if(priorCycles.length>1000)S.fail('CENSUS_CAPACITY',503);
     for(const prior of priorCycles){const snapshot=typeof prior.policy_snapshot==='string'?JSON.parse(prior.policy_snapshot):prior.policy_snapshot;if(C.instructionCycle(prior.scheduled_date instanceof Date?prior.scheduled_date.toISOString().slice(0,10):String(prior.scheduled_date).slice(0,10),snapshot)===nominal)return;}
    }
    const id=deterministicId(['batch-scholar',batch,sc.scholar_id]);
    try{await insertProposal(db,{id,reference:'ucng_'+crypto.randomBytes(16).toString('hex'),scholarId:sc.scholar_id,d,amount:current.availableMinor,batch,scheduled:cycle});}catch(e){if(e.code==='NG_PAYOUT_FEE_SCHEDULE_REVIEW_REQUIRED')return;throw e;}
    await event(db,{id,scholar_id:sc.scholar_id},null,'scheduled_payout_proposed',{batch,scheduledDate:cycle,amountMinor:current.availableMinor,policyDigest:policy.digest});prepared++;
   });}catch(e){if(['ER_LOCK_DEADLOCK','ER_LOCK_WAIT_TIMEOUT','NG_PAYOUT_APPROVED_NIGERIAN_SCHOLAR_REQUIRED','NG_PAYOUT_FINANCIAL_REVIEW_REQUIRED','NG_PAYOUT_DESTINATION_REVIEW'].includes(e.code))continue;throw e;}
  }return {prepared,cycleDate:cycle,batchId:batch};
 }
 async function webhook(raw,headers){
  require('../paystackNigeria/webhooks').authenticate(raw,headers,config,clock);
  const v=require('../paystackNigeria/transportJson').decode(raw),d=v.data;
  if(!['transfer.success','transfer.failed','transfer.reversed'].includes(v.event)||!d||!/^ucng_[a-f0-9]{32}$/.test(d.reference||''))S.fail('WEBHOOK_INVALID',400);
  const p=await one(pool,'SELECT * FROM ng_payouts WHERE reference=?',[d.reference]);if(!p)return {ignored:true};
  if(d.domain!==p.environment||String(d.integration)!==p.merchant||d.currency!=='NGN'||S.minor(d.amount)!==Number(p.amount_minor))S.fail('WEBHOOK_SCOPE',400);
  await pool.query('INSERT IGNORE INTO ng_payout_webhooks(digest,reference,event_type,created_at) VALUES(?,?,?,?)',[S.hash(raw.toString('utf8')),p.reference,v.event,now()]);
  // Payload status never moves money in the ledger. The bounded worker independently verifies by reference.
  return {queued:true};
 }
 let busy=false;
 async function maintenance(){if(busy)return;busy=true;try{
  assertRead();maintenanceState={lastAt:now().toISOString(),preparationCode:null};try{await prepareScheduled();}catch(e){maintenanceState.preparationCode=e.code?.startsWith('NG_PAYOUT_')?e.code:'NG_PAYOUT_PREPARATION_REVIEW_REQUIRED';}
  const [p]=await pool.query("SELECT id FROM ng_payouts WHERE attempted_at IS NOT NULL AND state IN ('uncertain','otp','pending','review') ORDER BY updated_at LIMIT 10");
  for(const r of p)try{await reconcile(r.id);}catch{/* Durable unresolved state stays reserved. */}
  for(let i=0;i<10;i++){
   const hook=await tx(async db=>{const h=await one(db,"SELECT * FROM ng_payout_webhooks WHERE state='pending' AND (lease_until IS NULL OR lease_until<=?) ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED",[now()]);if(!h)return null;await db.query('UPDATE ng_payout_webhooks SET lease_until=?,attempts=attempts+1 WHERE digest=?',[new Date(clock()+60000),h.digest]);return h;});if(!hook)break;
   try{const p=await one(pool,'SELECT id FROM ng_payouts WHERE reference=?',[hook.reference]);await reconcile(p.id);await pool.query("UPDATE ng_payout_webhooks SET state='processed',lease_until=NULL WHERE digest=?",[hook.digest]);}catch{/* Lease allows independent read retry after restart. Never retries transfer POST. */}
  }
 }finally{busy=false;}}
 async function authorizeOperation(db,claims,action,input,token,target){const a=await S.actor(db,claims,['SuperAdmin']);if(target&&Number(target)===a.id)S.fail('SELF_AUTHORIZATION',403);await proof(db,a,action,input,token);return a;}
 async function inspectRegisteredDestination(id){const d=await tx(db=>destination(db,id)),r=await provider.recipient(d);if(protection.fingerprint(context.environment+':'+context.merchant+':'+d.bank_code+':'+r.details.account_number)!==d.fingerprint)S.fail('RECIPIENT_MISMATCH');return {id:d.id,revision:d.revision};}
 async function fundingSnapshot(){assertRead();return {availableMinor:await provider.balance(),currency:'NGN',observedAt:now(),businessBankBalanceInferred:false};}
 return {inspectRegisteredDestination,fundingSnapshot,reconcileReview:id=>reconcile(id,{allowReview:true}),reauthenticate,release,propose,authorize,execute,cancel,bankReceipt,reportSecurity,summary,list,history,verify,webhook,maintenance,prepareScheduled,eligibility,authorizeOperation};
}
module.exports={createService,actionDigest,activeStates};
