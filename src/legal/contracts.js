'use strict';
const {createLegal,fail,uuid}=require('./service'),F=require('./financialPolicy');
async function bind(db,{provider,orderId,buyerId,subjectId,scholarId,operationId,market}){
 if(!['stripe','stripe-legacy','paystack'].includes(provider)||!['FI','NG'].includes(market))fail('FINANCIAL_CONTRACT_SCOPE_REQUIRED');
 uuid(operationId);
 const [[acceptance]]=await db.query("SELECT * FROM legal_acceptances WHERE user_id=? AND context='purchase' AND operation_id=? AND document_id='learner' AND associated_id=?",[buyerId,operationId,`${subjectId}:${scholarId}`]);
 const current=await createLegal().current(db,'learner');
 if(!acceptance||acceptance.market!==market||acceptance.version!==current.version||acceptance.content_hash!==current.sha256)fail('LEGAL_PURCHASE_ACCEPTANCE_REQUIRED');
 const [[policy]]=await db.query('SELECT * FROM financial_policy_publications WHERE effective_at<=UTC_TIMESTAMP(3) ORDER BY effective_at DESC LIMIT 1');
 if(!policy||policy.version!==F.VERSION)fail('FINANCIAL_POLICY_PUBLICATION_REQUIRED',503);
 const snapshot=typeof policy.snapshot==='string'?JSON.parse(policy.snapshot):policy.snapshot;
 if(snapshot.refundResponsibility!=='approval-time-holding-boundary'||snapshot.holdDays!==10||snapshot.postHoldRefundBearer!=='platform'||snapshot.feeBearer!=='platform'||snapshot.FI?.timezone!=='Europe/Helsinki'||snapshot.FI?.minimumMinor!==0)fail('FINANCIAL_POLICY_REVIEW_REQUIRED',503);
 await db.query('INSERT INTO task6_order_contracts(provider,order_id,policy_version,snapshot,legal_acceptance_id,created_at) VALUES(?,?,?,?,?,UTC_TIMESTAMP(3))',[provider,orderId,policy.version,JSON.stringify(snapshot),acceptance.id]);
}
async function read(db,provider,orderId){const [[row]]=await db.query('SELECT * FROM task6_order_contracts WHERE provider=? AND order_id=?',[provider,orderId]);return row?{...row,snapshot:typeof row.snapshot==='string'?JSON.parse(row.snapshot):row.snapshot}:null;}
async function approval(db,{provider,actionId,orderId,actorId,approvedAt,amountMinor,reference}){
 if(!await read(db,provider,orderId))return; // Preserve legacy contracts; never backfill a prospective approval.
 if(!Number.isSafeInteger(amountMinor)||amountMinor<=0||!Number.isFinite(new Date(approvedAt).getTime())||typeof reference!=='string'||reference.length<8)fail('REFUND_APPROVAL_REQUIRED');
 await db.query('INSERT INTO task6_refund_approvals(provider,action_id,order_id,approved_at,approved_by,amount_minor,legitimate,approval_reference) VALUES(?,?,?,?,?,?,1,?)',[provider,actionId,orderId,approvedAt,actorId,amountMinor,reference]);
}
async function effect(db,{provider,actionId,orderId,paidAt,grossMinor,scholarMinor,refundMinor,priorGrossMinor,priorScholarAdjustmentMinor,market}){
 const contract=await read(db,provider,orderId);if(!contract)return null;
 const [[approved]]=await db.query('SELECT * FROM task6_refund_approvals WHERE provider=? AND action_id=? AND order_id=?',[provider,actionId,orderId]);
 if(!approved||!approved.legitimate||Number(approved.amount_minor)!==refundMinor)fail('INDEPENDENT_REFUND_APPROVAL_REVIEW_REQUIRED');
 const [[history]]=await db.query('SELECT COALESCE(SUM(CASE WHEN protected_earnings=0 THEN gross_minor ELSE 0 END),0) AS pre_hold,COALESCE(SUM(scholar_minor),0) AS adjusted FROM task6_refund_effects WHERE provider=? AND order_id=?',[provider,orderId]);
 return F.refundEffect({policyVersion:contract.policy_version,market,paidAt,approvedAt:approved.approved_at,grossMinor,scholarMinor,refundMinor,priorGrossMinor,priorPreHoldGrossMinor:Number(history.pre_hold),priorScholarAdjustmentMinor:Number(history.adjusted)});
}
module.exports={bind,read,approval,effect};
