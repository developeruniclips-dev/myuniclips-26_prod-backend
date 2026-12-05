'use strict';
// Staff-assisted closure preserves relational evidence. PII disposition is separately reviewed.
const {fail}=require('./service');
async function closeAccount(db,{actorId,targetId,caseId,identityReference,confirmation}){
 if(![actorId,targetId,caseId].every(n=>Number.isSafeInteger(n)&&n>0)||actorId===targetId||confirmation!==`CLOSE ACCOUNT ${targetId}`||typeof identityReference!=='string'||identityReference.trim().length<8||identityReference.length>200)fail('PRIVACY_REVIEW_REQUIRED',400);
 const [roles]=await db.query('SELECT r.name FROM roles r JOIN user_roles ur ON ur.role_id=r.id WHERE ur.user_id=?',[actorId]);
 if(!roles.some(r=>r.name==='SuperAdmin'))fail('PRIVACY_AUTHORITY_REQUIRED',403);
 const [[user]]=await db.query('SELECT id,closed_at FROM users WHERE id=? FOR UPDATE',[targetId]);if(!user)fail('USER_NOT_FOUND',404);
 const [[ticket]]=await db.query('SELECT id,user_id FROM support_cases WHERE id=? FOR UPDATE',[caseId]);if(ticket?.user_id!==targetId)fail('PRIVACY_SUPPORT_CASE_REQUIRED');
 const [targetRoles]=await db.query('SELECT r.name FROM roles r JOIN user_roles ur ON ur.role_id=r.id WHERE ur.user_id=?',[targetId]);
 if(targetRoles.some(r=>['Admin','SuperAdmin'].includes(r.name)))fail('PRIVILEGED_CLOSURE_REVIEW_REQUIRED');
 const [[previous]]=await db.query('SELECT * FROM privacy_closures WHERE user_id=? FOR UPDATE',[targetId]);
 if(previous){if(Number(previous.support_case_id)!==caseId)fail('CLOSURE_ALREADY_RECORDED');return{closed:true,reviewState:previous.review_state};}
 // Do not extinguish a learner's purchased service through an assumed request interpretation.
 const [[active]]=await db.query('SELECT COUNT(*) AS n FROM subject_purchases WHERE buyer_user_id=? AND is_access_active=1 AND (access_expires_at IS NULL OR access_expires_at>UTC_TIMESTAMP())',[targetId]);
 if(Number(active.n)>0)fail('ACTIVE_LEARNER_OBLIGATIONS_REQUIRE_RESOLUTION');
 const [courses]=await db.query('SELECT id FROM scholar_subjects WHERE scholar_user_id=? ORDER BY id FOR UPDATE',[targetId]);
 for(const course of courses)await db.query('INSERT INTO course_visibility(offering_id,hidden,revision,updated_by) VALUES(?,1,1,?) ON DUPLICATE KEY UPDATE hidden=1,revision=revision+1,updated_by=VALUES(updated_by)',[course.id,actorId]);
 // Retain Scholar approval, publication, media, allocations and destinations for existing learners and debts.
 await db.query('UPDATE users SET closed_at=UTC_TIMESTAMP(3),refresh_token=NULL,refresh_token_expires=NULL,password_reset_token=NULL,password_reset_expires=NULL WHERE id=?',[targetId]);
 await db.query("INSERT INTO privacy_closures(user_id,support_case_id,verified_by,identity_reference,closed_at,review_state) VALUES(?,?,?,?,UTC_TIMESTAMP(3),'retention-and-processor-review')",[targetId,caseId,actorId,identityReference.trim()]);
 return{closed:true,reviewState:'retention-and-processor-review',personalDataErased:false,financialHistoryPreserved:true,learnerEntitlementsPreserved:true};
}
module.exports={closeAccount};
