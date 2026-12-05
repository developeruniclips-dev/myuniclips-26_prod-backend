'use strict';
const {fail,hash}=require('../services/nigeriaPayouts/security');
const VERSION='task6-ng-closure-settlement-v1';
// Only an explicitly requested staff proposal can use this exception. No scheduler calls it.
async function closureEvidence(db,scholarId){
 const [[r]]=await db.query('SELECT u.closed_at,p.support_case_id,p.verified_by,p.identity_reference,p.closed_at AS recorded_closed_at FROM users u JOIN privacy_closures p ON p.user_id=u.id WHERE u.id=? FOR UPDATE',[scholarId]);
 if(!r?.closed_at||!r.recorded_closed_at||!Number.isSafeInteger(Number(r.support_case_id))||Number(r.support_case_id)<=0||!Number.isSafeInteger(Number(r.verified_by))||Number(r.verified_by)<=0||typeof r.identity_reference!=='string'||r.identity_reference.trim().length<8)fail('PERMANENT_CLOSURE_VERIFICATION_REQUIRED');
 const closedAt=new Date(r.closed_at).toISOString(),recordedClosedAt=new Date(r.recorded_closed_at).toISOString();
 if(closedAt!==recordedClosedAt)fail('PERMANENT_CLOSURE_VERIFICATION_REQUIRED');
 return {version:VERSION,supportCaseId:Number(r.support_case_id),verifiedBy:Number(r.verified_by),closedAt,identityReferenceDigest:hash(r.identity_reference)};
}
async function proposal(db,{scholarId,amount,available,minimum,requested}){
 if(requested!==undefined&&requested!==true)fail('INPUT_INVALID',400);
 if(!requested)return null;
 if(amount<=0||amount>=minimum||amount!==available)fail('FINAL_SETTLEMENT_AMOUNT_REVIEW_REQUIRED');
 return closureEvidence(db,scholarId);
}
async function recheck(db,p,snapshot){
 if(!snapshot?.finalSettlement)return;
 const evidence=await closureEvidence(db,p.scholar_id);
 const saved=snapshot.finalSettlement;
 if(Object.keys(saved).length!==Object.keys(evidence).length||Object.keys(evidence).some(k=>evidence[k]!==saved[k])||Number(p.amount_minor)<=0||Number(p.amount_minor)>=snapshot.minimumMinor)fail('FINAL_SETTLEMENT_REVIEW_REQUIRED');
}
module.exports={VERSION,closureEvidence,proposal,recheck};
