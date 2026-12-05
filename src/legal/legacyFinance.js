'use strict';
// Extends the existing signed Stripe release path; never backfills historical contracts.
const {fail,uuid,hash}=require('./service'),contracts=require('./contracts');
function install({pool,provider,locked,ticket,clock=Date.now}){
 async function tx(work){const d=await pool.getConnection();try{await d.beginTransaction();const r=await work(d);await d.commit();return r;}catch(e){await d.rollback();throw e;}finally{d.release();}}
 async function context(d,purchaseId){
  const [[p]]=await d.query('SELECT * FROM subject_purchases WHERE id=? FOR UPDATE',[purchaseId]);if(!p||p.currency?.toUpperCase()!=='EUR')fail('FI_PURCHASE_REQUIRED');
  const [rows]=await d.query("SELECT * FROM scholar_payouts WHERE JSON_VALID(description) AND JSON_UNQUOTE(JSON_EXTRACT(CASE WHEN JSON_VALID(description) THEN description ELSE '{}' END,'$.purchaseId'))=? AND JSON_UNQUOTE(JSON_EXTRACT(CASE WHEN JSON_VALID(description) THEN description ELSE '{}' END,'$.kind'))='uniclips_legacy_verified_v1' FOR UPDATE",[String(purchaseId)]);
  if(rows.length!==1)fail('FI_INSTRUCTION_REVIEW_REQUIRED');const row=rows[0],instruction=typeof row.description==='string'?JSON.parse(row.description):row.description;
  const contract=instruction.policyNonce&&await contracts.read(d,'stripe-legacy',instruction.policyNonce);if(!contract)fail('HISTORICAL_POLICY_REVIEW_REQUIRED');
  return{p,row,instruction,contract};
 }
 async function propose(actor,input){return tx(async d=>{
  const id=uuid(input.actionId),amount=Number(input.amountMinor);if(!Number.isSafeInteger(amount)||amount<=0||typeof input.reason!=='string'||input.reason.trim().length<8||input.reason.length>1000)fail('REFUND_PROPOSAL_REQUIRED',400);
  const c=await context(d,Number(input.purchaseId));if([Number(c.p.buyer_user_id),Number(c.p.scholar_id)].includes(actor.id))fail('SELF_AUTHORIZATION',403);
  const [[support]]=await d.query('SELECT id,user_id FROM support_cases WHERE id=?',[input.caseId]);if(Number(support?.user_id)!==Number(c.p.buyer_user_id))fail('REFUND_SUPPORT_CASE_REQUIRED');
  const digest=hash(JSON.stringify([Number(input.purchaseId),amount,Number(input.caseId),input.reason]));
  const [[old]]=await d.query('SELECT * FROM task6_fi_refunds WHERE id=? FOR UPDATE',[id]);if(old){if(old.proposal_hash!==digest||Number(old.proposed_by)!==actor.id)fail('REFUND_OPERATION_CONFLICT');return{id,state:old.state};}
  const [[used]]=await d.query("SELECT COALESCE(SUM(amount_minor),0) AS n FROM task6_fi_refunds WHERE purchase_id=? AND state NOT IN ('failed','cancelled')",[c.p.id]);
  if(Number(used.n)+amount>c.instruction.grossMinor)fail('REFUND_EXCEEDS_SALE');
  await d.query("INSERT INTO task6_fi_refunds(id,purchase_id,support_case_id,amount_minor,proposed_by,proposal_hash,reason,state,created_at) VALUES(?,?,?,?,?,?,?,'proposed',?)",[id,c.p.id,input.caseId,amount,actor.id,digest,input.reason,new Date(clock())]);return{id,state:'proposed'};
 });}
 async function execute(actor,input){
  const id=uuid(input.actionId);return locked('task6_fi_refund:'+id,async()=>{
   const prepared=await tx(async d=>{const [[x]]=await d.query('SELECT * FROM task6_fi_refunds WHERE id=? FOR UPDATE',[id]);if(!x)fail('REFUND_NOT_FOUND',404);const c=await context(d,x.purchase_id);
    if(x.state!=='proposed'||x.attempted_at)fail('NO_BLIND_RETRY');if([Number(x.proposed_by),Number(c.p.buyer_user_id),Number(c.p.scholar_id)].includes(actor.id))fail('INDEPENDENT_APPROVAL_REQUIRED',403);
    if(input.confirmation!==`EXECUTE REFUND ${id} ${x.amount_minor} EUR`)fail('REFUND_CONFIRMATION_REQUIRED');
    const now=new Date(clock());await contracts.approval(d,{provider:'stripe-legacy',actionId:id,orderId:c.instruction.policyNonce,actorId:actor.id,approvedAt:now,amountMinor:Number(x.amount_minor),reference:`Support case ${x.support_case_id}; action ${id}`});
    await d.query("UPDATE task6_fi_refunds SET approved_by=?,attempted_at=?,state='uncertain' WHERE id=?",[actor.id,now,id]);return{x,c};
   });
   let refund;try{const e=await provider.evidence(prepared.c.instruction.sessionId),s=ticket(e.session);
    if(e.identity.account!==prepared.c.instruction.account||e.identity.livemode!==prepared.c.instruction.livemode||s.nonce!==prepared.c.instruction.policyNonce||e.charge?.id!==prepared.c.instruction.chargeId||e.charge.disputed)fail('FI_PROVIDER_SCOPE_REQUIRED');
    refund=await provider.createPolicyRefund(prepared.c.instruction,prepared.x);
   }catch{return{id,state:'uncertain',reconciliationRequired:true};}
   // A response alone is not final financial evidence. Re-read independently.
   await pool.query('UPDATE task6_fi_refunds SET provider_id=? WHERE id=?',[refund.id,id]);return reconcile(actor,{actionId:id});
  });
 }
 async function reconcile(actor,input){const id=uuid(input.actionId),[[initial]]=await pool.query('SELECT * FROM task6_fi_refunds WHERE id=?',[id]);if(!initial?.attempted_at)fail('REFUND_NOT_ATTEMPTED');
  const ref=initial.provider_id||input.providerId;if(typeof ref!=='string'||!/^re_[a-zA-Z0-9]+$/.test(ref))fail('PROVIDER_REFERENCE_REQUIRED');
  const [r,identity]=await Promise.all([provider.retrievePolicyRefund(ref),provider.identity()]);
  return tx(async d=>{const [[x]]=await d.query('SELECT * FROM task6_fi_refunds WHERE id=? FOR UPDATE',[id]),c=await context(d,x.purchase_id);
   if(r.id!==ref||r.charge!==c.instruction.chargeId||r.payment_intent!==c.instruction.paymentId||r.currency!=='eur'||r.amount!==Number(x.amount_minor)||r.metadata?.uniclipsAction!==id||r.livemode!==c.instruction.livemode||identity.account!==c.instruction.account||identity.livemode!==c.instruction.livemode)fail('REFUND_PROVIDER_MISMATCH');
   const state=r.status==='succeeded'?'completed':['failed','canceled'].includes(r.status)?'failed':['pending','requires_action'].includes(r.status)?'pending':null;if(!state)fail('REFUND_PROVIDER_STATE_UNKNOWN');
   if(['completed','failed'].includes(x.state)&&state!==x.state)fail('REFUND_TERMINAL_CONFLICT');
   const [[old]]=await d.query("SELECT * FROM task6_refund_effects WHERE provider='stripe-legacy' AND source_id=?",[ref]);
   if(state==='completed'&&!old){const [[prior]]=await d.query("SELECT COALESCE(SUM(gross_minor),0) AS gross,COALESCE(SUM(scholar_minor),0) AS scholar FROM task6_refund_effects WHERE provider='stripe-legacy' AND order_id=?",[c.instruction.policyNonce]);
    const effect=await contracts.effect(d,{provider:'stripe-legacy',actionId:id,orderId:c.instruction.policyNonce,paidAt:c.p.created_at,grossMinor:c.instruction.grossMinor,scholarMinor:c.instruction.amountMinor,refundMinor:r.amount,priorGrossMinor:Number(prior.gross),priorScholarAdjustmentMinor:Number(prior.scholar),market:'FI'});
    await d.query('INSERT INTO task6_refund_effects(provider,source_id,order_id,action_id,gross_minor,scholar_minor,protected_earnings,recorded_at) VALUES(?,?,?,?,?,?,?,?)',['stripe-legacy',ref,c.instruction.policyNonce,id,r.amount,effect.scholarAdjustmentMinor,effect.protectedEarnings,new Date(clock())]);
    if(Number(prior.gross)+r.amount===c.instruction.grossMinor)await d.query('UPDATE subject_purchases SET is_access_active=0 WHERE id=? AND transaction_id=?',[c.p.id,c.instruction.paymentId]);
   }
   await d.query('UPDATE task6_fi_refunds SET provider_id=?,state=?,evidence_hash=?,reconciled_at=? WHERE id=?',[ref,state,hash(JSON.stringify(r)),new Date(clock()),id]);return{id,state};
  });
 }
 async function position(d,instruction){
  const [[totals]]=await d.query("SELECT COALESCE(SUM(gross_minor),0) AS gross,COALESCE(SUM(scholar_minor),0) AS scholar FROM task6_refund_effects WHERE provider='stripe-legacy' AND order_id=?",[instruction.policyNonce]);
  const [[pending]]=await d.query("SELECT COUNT(*) AS n FROM task6_fi_refunds WHERE purchase_id=? AND state NOT IN ('completed','failed','cancelled')",[instruction.purchaseId]);
  return{refundedGross:Number(totals.gross),amountMinor:instruction.amountMinor-Number(totals.scholar),held:Number(pending.n)>0};
 }
 async function due(afterId=0){if(!Number.isSafeInteger(afterId)||afterId<0)fail('FI_CURSOR_INVALID',400);const [rows]=await pool.query("SELECT id,description FROM scholar_payouts WHERE id>? AND status='pending' AND JSON_VALID(description) AND JSON_EXTRACT(CASE WHEN JSON_VALID(description) THEN description ELSE '{}' END,'$.policyNonce') IS NOT NULL ORDER BY id LIMIT 10",[afterId]);return{references:rows.map(r=>'legacy_'+(typeof r.description==='string'?JSON.parse(r.description):r.description).purchaseId),nextCursor:rows.length?Number(rows.at(-1).id):null};}
 async function cancel(actor,input){return tx(async d=>{const id=uuid(input.actionId),[[x]]=await d.query('SELECT * FROM task6_fi_refunds WHERE id=? FOR UPDATE',[id]);if(!x||x.state!=='proposed'||x.attempted_at||input.confirmation!==`CANCEL REFUND ${id}`)fail('NO_BLIND_RETRY');const c=await context(d,x.purchase_id);if([Number(x.proposed_by),Number(c.p.buyer_user_id),Number(c.p.scholar_id)].includes(actor.id))fail('INDEPENDENT_APPROVAL_REQUIRED',403);await d.query("UPDATE task6_fi_refunds SET state='cancelled',approved_by=?,reconciled_at=? WHERE id=?",[actor.id,new Date(clock()),id]);return{id,state:'cancelled',providerRequestSubmitted:false};});}
 return{propose,execute,reconcile,position,due,cancel};
}
module.exports={install};
