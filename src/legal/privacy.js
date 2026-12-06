'use strict';
const {fail}=require('./service');
// Call only within a staff-authenticated transaction after identity/retention review.
async function minimize(db,{actorId,targetId,caseId,decisionReference,confirmation,review}){
 if(!Number.isSafeInteger(targetId)||targetId<1||targetId===actorId||confirmation!==`MINIMIZE CLOSED ACCOUNT ${targetId}`||typeof decisionReference!=='string'||decisionReference.length<8||decisionReference.length>200)fail('PRIVACY_DECISION_REQUIRED');
 const [[closure]]=await db.query('SELECT * FROM privacy_closures WHERE user_id=? FOR UPDATE',[targetId]);if(!closure||Number(closure.support_case_id)!==caseId)fail('CLOSED_SUPPORT_CASE_REQUIRED');
 const [[user]]=await db.query('SELECT id,closed_at,profile_image_url FROM users WHERE id=? FOR UPDATE',[targetId]);if(!user?.closed_at)fail('ACCOUNT_NOT_CLOSED');
 if(closure.review_state==='minimized-external-review'){if(closure.retention_decision!==decisionReference)fail('PRIVACY_DECISION_CONFLICT');return{minimized:true,alreadyRecorded:true,anonymized:false,financialHistoryPreserved:true,externalReviewRequired:true};}
 if(review?.noLegalHold!==true||review?.noUnresolvedDispute!==true||review?.minimumEvidencePreserved!==true||review?.processorAndMediaPlan!==true)fail('PRIVACY_RETENTION_REVIEW_REQUIRED');
 // No financial, purchase, payout, support or Scholar academic/approval rows are deleted.
 // Scholar academic linkage is required by existing learners' content authorization.
 await db.query("UPDATE users SET fname='Closed',lname='account',email=?,password=?,profile_image_url=NULL,two_factor_secret=NULL,two_factor_enabled=0,two_factor_backup_codes=NULL,refresh_token=NULL,refresh_token_expires=NULL,password_reset_token=NULL,password_reset_expires=NULL WHERE id=?",[`closed-${targetId}@invalid.example`,require('node:crypto').randomBytes(48).toString('hex'),targetId]);
 const [columns]=await db.query("SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='users'");
 const allowed=['bio','favorite_subject','favorite_food','hobbies','avatar_id','avatar_selected_at'],clear=allowed.filter(n=>columns.some(c=>c.COLUMN_NAME===n));
 if(clear.length)await db.query('UPDATE users SET '+clear.map(n=>'`'+n+'`=NULL').join(',')+' WHERE id=?',[targetId]);
 await db.query('INSERT INTO privacy_dispositions(user_id,actor_id,support_case_id,action,decision_reference,details,recorded_at) VALUES(?,?,?,?,?,?,UTC_TIMESTAMP(3))',[targetId,actorId,caseId,'account-pii-minimized',decisionReference,JSON.stringify({retained:['financial','support-under-review','scholar-content-obligations','legal-acceptance'],profileFileForRestrictedCleanup:user.profile_image_url||null,processorAndMediaReviewRequired:true,restoreRestrictionRequired:true})]);
 await db.query("UPDATE privacy_closures SET review_state='minimized-external-review',retention_decision=? WHERE user_id=?",[decisionReference,targetId]);
 return{minimized:true,anonymized:false,financialHistoryPreserved:true,externalReviewRequired:true};
}
async function restoreManifest(db){const [rows]=await db.query('SELECT user_id,closed_at,review_state,retention_decision FROM privacy_closures ORDER BY user_id');return{version:1,instruction:'Before reopening any restore: reapply closure/session revocation, then approved minimization and processor restrictions from the protected disposition ledger. Resolve omitted post-backup requests against the separately preserved ledger.',restrictions:rows};}
module.exports={minimize,restoreManifest};
