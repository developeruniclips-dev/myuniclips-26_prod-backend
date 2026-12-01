'use strict';
const crypto=require('node:crypto'),S=require('./common');
function install({api,calendar,waitWorkingDays=2,flushNotifications=async()=>{},assertExecution}){
 const {tx,now,one,audit,getCase,lockScholar,version,privileged,notify}=api._internal;
 async function requestBankChange(claims,input){const result=await tx(async d=>{
  const a=await S.actor(d,claims,['Scholar','Admin','SuperAdmin']),support=await one(d,'SELECT * FROM support_cases WHERE id=?',[S.minor(input.supportCaseId)]);
  if(!support||support.status==='RESOLVED'||!a.roles.some(r=>['Admin','SuperAdmin'].includes(r))&&support.user_id!==a.id)S.fail('SUPPORT_REQUEST_REQUIRED',403);
  const scholarId=Number(support.user_id);await S.scholar(d,scholarId);const id=S.uuid(input.requestKey),prior=await one(d,'SELECT * FROM ng_finance_bank_changes WHERE case_id=?',[id]);if(prior){if(prior.scholar_id!==scholarId)S.fail('IDEMPOTENCY_CONFLICT');return {caseId:prior.case_id,state:prior.state,notBefore:prior.not_before};}const ac=await lockScholar(d,scholarId);if(ac.security_hold){const duplicate=await one(d,'SELECT * FROM ng_finance_bank_changes WHERE case_id=?',[id]);if(duplicate?.scholar_id===scholarId)return {caseId:duplicate.case_id,state:duplicate.state,notBefore:duplicate.not_before};S.fail('EXISTING_SECURITY_HOLD');}
  const active=await one(d,"SELECT case_id FROM ng_finance_bank_changes WHERE scholar_id=? AND state NOT IN ('completed','denied') LIMIT 1",[scholarId]);if(active)S.fail('EXISTING_BANK_CHANGE');
  const profile=await one(d,'SELECT * FROM ng_bank_profiles WHERE scholar_id=? FOR UPDATE',[scholarId]);if(!profile?.destination_id)S.fail('INITIAL_REGISTRATION_REQUIRED');
  const reason=S.text(input.reason),notBefore=S.waitingDate(now(),waitWorkingDays,calendar);
  await d.query("INSERT INTO ng_finance_cases(id,kind,scholar_id,support_case_id,severity,created_by,reason,created_at,updated_at) VALUES(?,'bank-change',?,?,'high',?,?,?,?)",[id,scholarId,support.id,a.id,reason,now(),now()]);
  const mailId=await notify(d,scholarId,'bank_change_requested');
  await d.query('INSERT INTO ng_finance_bank_changes(case_id,scholar_id,original_destination,original_revision,wait_working_days,calendar,not_before,notification_id,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)',[id,scholarId,profile.destination_id,profile.revision,waitWorkingDays,JSON.stringify(calendar),notBefore,mailId,now(),now()]);
  await d.query('UPDATE ng_payout_accounts SET revision=revision+1,security_hold=1,hold_reason=? WHERE scholar_id=?',['bank_replacement:'+id,scholarId]);
  const c=await getCase(d,id);await audit(d,c,a,'bank_change_requested',null,'requested',reason,{supportCaseId:support.id,notBefore,waitWorkingDays,calendarDigest:S.hash(calendar)});return {caseId:id,state:'requested',notBefore};
 });try{await flushNotifications();}catch{}return result;}
 async function bankChangeStatus(claims,supportCaseId){return tx(async d=>{const a=await S.actor(d,claims,['Scholar','Admin','SuperAdmin']),support=await one(d,'SELECT user_id FROM support_cases WHERE id=?',[S.minor(supportCaseId)]);if(!support||support.user_id!==a.id&&!a.roles.some(x=>['Admin','SuperAdmin'].includes(x)))S.fail('SUPPORT_REQUEST_REQUIRED',403);let enabled=true;try{await S.scholar(d,support.user_id);}catch{enabled=false;}const profile=await one(d,'SELECT destination_id FROM ng_bank_profiles WHERE scholar_id=?',[support.user_id]);enabled=enabled&&!!profile?.destination_id;const change=await one(d,'SELECT b.case_id,b.state,b.not_before,b.wait_working_days FROM ng_finance_bank_changes b JOIN ng_finance_cases c ON c.id=b.case_id WHERE c.support_case_id=? ORDER BY b.created_at DESC LIMIT 1',[supportCaseId]);return {enabled,change:change||null};});}
 async function authorizeBankChange(claims,input,proof){return tx(async d=>{
  const c=await getCase(d,input.caseId,true);if(c.kind!=='bank-change')S.fail('BANK_CASE_REQUIRED');version(c,input);const ac=await lockScholar(d,c.scholar_id),b=await one(d,'SELECT * FROM ng_finance_bank_changes WHERE case_id=? FOR UPDATE',[c.id]);
  const a=await privileged(d,claims,'bank-authorize',input,proof,c.scholar_id);if(a.id===c.created_by||c.state!=='escalated')S.fail('INDEPENDENT_ADMIN_REVIEW_REQUIRED');
  if(input.decision==='deny'){if(input.confirmation!==`DENY BANK REPLACEMENT ${c.id}`)S.fail('CONFIRMATION_REQUIRED');if(!['requested','authorized','contested'].includes(b.state))S.fail('BANK_CHANGE_UNRESOLVED');await d.query("UPDATE ng_finance_bank_changes SET state='denied',updated_at=? WHERE case_id=?",[now(),c.id]);await audit(d,c,a,'bank_change_denied',b.state,'denied',S.text(input.reason),{securityHoldRetained:true});return {denied:true,securityHoldRetained:true};}
  const review=await one(d,"SELECT actor_id FROM ng_finance_events WHERE case_id=? AND action='case_reviewed' AND actor_id<>? ORDER BY id DESC LIMIT 1",[c.id,a.id]);if(!review)S.fail('INDEPENDENT_ADMIN_REVIEW_REQUIRED');
  const mail=await one(d,"SELECT state FROM ng_bank_mail WHERE id=?",[b.notification_id]);if(mail?.state!=='sent')S.fail('SECURITY_NOTIFICATION_NOT_DELIVERED');
  if(b.state!=='requested'||new Date(b.not_before)>now()||ac.hold_reason!=='bank_replacement:'+c.id)S.fail('WAIT_OR_SECURITY_HOLD');
  // A newer calendar may extend an existing wait, never shorten its retained deadline.
  const deadline=S.waitingDate(b.created_at,Math.max(waitWorkingDays,Number(b.wait_working_days)),calendar);if(deadline>now())S.fail('WAIT_PERIOD');
  if(input.confirmation!==`AUTHORIZE BANK REPLACEMENT ${c.id}`)S.fail('CONFIRMATION_REQUIRED',400);
  const p=await one(d,'SELECT * FROM ng_bank_profiles WHERE scholar_id=? FOR UPDATE',[c.scholar_id]);if(p?.destination_id!==b.original_destination||p.revision!==b.original_revision)S.fail('DESTINATION_CHANGED');
  await d.query("UPDATE ng_finance_bank_changes SET state='authorized',authorized_by=?,authorized_at=?,updated_at=? WHERE case_id=?",[a.id,now(),now(),c.id]);await d.query('UPDATE ng_finance_cases SET version=version+1,updated_at=? WHERE id=?',[now(),c.id]);await notify(d,c.scholar_id,'bank_change_authorized');await audit(d,c,a,'bank_change_authorized','requested','authorized',S.text(input.reason),{originalDestination:b.original_destination,notBefore:b.not_before});return {authorized:true,accountReplaced:false};
 });}
 async function replacementAccess(d,a,p,phase,input){
  await assertExecution(d);
  const id=S.uuid(input.replacementCaseId),c=await getCase(d,id,true),b=await one(d,'SELECT * FROM ng_finance_bank_changes WHERE case_id=? FOR UPDATE',[id]),ac=await lockScholar(d,a.id);
  if(c.scholar_id!==a.id||!b||b.scholar_id!==a.id||b.state!=='authorized'||new Date(b.not_before)>now()||ac.hold_reason!=='bank_replacement:'+id||!ac.security_hold||p.destination_id!==b.original_destination||p.revision!==b.original_revision)S.fail('REPLACEMENT_NOT_AUTHORIZED',403);
  if(phase==='resolved')await d.query('UPDATE ng_finance_bank_changes SET challenge_id=?,updated_at=? WHERE case_id=?',[input.challengeId,now(),id]);
  if(phase==='commit'){
   if(b.challenge_id!==input.challengeId)S.fail('REPLACEMENT_CHALLENGE_CHANGED');
   await d.query("UPDATE ng_finance_bank_changes SET state='completed',challenge_id=?,updated_at=? WHERE case_id=?",[input.challengeId,now(),id]);await d.query("UPDATE ng_finance_cases SET state='investigating',version=version+1,updated_at=? WHERE id=?",[now(),id]);await notify(d,a.id,'bank_change_completed');await audit(d,c,a,'bank_destination_replaced','authorized','completed','Scholar freshly authenticated, resolved and explicitly confirmed replacement',{originalDestination:b.original_destination,challengeId:input.challengeId,securityHoldRetained:true});
  }
  return {replacement:true,caseId:id};
 }
 async function contestBankChange(claims,input){const result=await tx(async d=>{const a=await S.actor(d,claims,['Scholar','Admin','SuperAdmin']),c=await getCase(d,input.caseId,true);if(c.kind!=='bank-change'||c.scholar_id!==a.id&&!a.roles.some(r=>['Admin','SuperAdmin'].includes(r)))S.fail('AUTHORITY_REQUIRED',403);await lockScholar(d,c.scholar_id);await d.query("UPDATE ng_finance_bank_changes SET state='contested',updated_at=? WHERE case_id=?",[now(),c.id]);await d.query("UPDATE ng_payout_accounts SET revision=revision+1,security_hold=1,hold_reason='reported_unauthorized_bank_change' WHERE scholar_id=?",[c.scholar_id]);await d.query("UPDATE ng_finance_cases SET state='escalated',severity='urgent',version=version+1,updated_at=? WHERE id=?",[now(),c.id]);await notify(d,c.scholar_id);await audit(d,c,a,'unauthorized_bank_change_reported',c.state,'escalated',S.text(input.reason));return {blocked:true};});try{await flushNotifications();}catch{}return result;}
 async function replacementQuarantine(d,challenge,profile){const b=await one(d,'SELECT * FROM ng_finance_bank_changes WHERE challenge_id=? FOR UPDATE',[challenge.id]);if(!b||b.scholar_id!==challenge.scholar_id||!['denied','contested'].includes(b.state)||b.original_destination!==profile.destination_id||b.original_revision!==profile.revision)S.fail('REPLACEMENT_QUARANTINE_REQUIRED');return true;}
 return {requestBankChange,bankChangeStatus,authorizeBankChange,replacementAccess,replacementQuarantine,contestBankChange};
}
module.exports={install};
