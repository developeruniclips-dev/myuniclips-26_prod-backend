'use strict';
const crypto=require('node:crypto'),A=require('../../utils/authSecurity');
const fail=(code,status=409)=>{throw Object.assign(Error('Nigerian payout action refused: '+code),{code:'NG_PAYOUT_'+code,status});};
const hash=x=>crypto.createHash('sha256').update(typeof x==='string'?x:JSON.stringify(x)).digest('hex');
const minor=(v,zero=false)=>{if(!/^(0|[1-9]\d*)$/.test(String(v))||!Number.isSafeInteger(Number(v))||Number(v)<(zero?0:1))fail('AMOUNT_INVALID',400);return Number(v);};
const uuid=v=>{if(typeof v!=='string'||!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(v))fail('REFERENCE_INVALID',400);return v;};
const note=v=>{if(typeof v!=='string'||v.trim().length<8||v.length>1000||/[\x00-\x1f\x7f]/.test(v))fail('REVIEW_NOTE_REQUIRED',400);return v.trim();};
async function actor(db,claims,roles){
 const [[u]]=await db.query('SELECT *,refresh_token_expires>UTC_TIMESTAMP() AS session_valid,TIMESTAMPDIFF(SECOND,last_activity,UTC_TIMESTAMP()) AS idle,locked_until>UTC_TIMESTAMP() AS account_locked FROM users WHERE id=? FOR UPDATE',[claims?.id||0]);
 const timeout=Number(process.env.SESSION_TIMEOUT_MINUTES||30);
 if(!u||!/^sha256:[a-f0-9]{64}$/.test(u.refresh_token||'')||!u.session_valid||u.account_locked||u.idle==null||u.idle>Math.min(1440,timeout>0?timeout:30)*60||!A.equalHex(claims.session,A.credentialBinding(u)))fail('SESSION_EXPIRED',401);
 const [r]=await db.query('SELECT r.name FROM user_roles ur JOIN roles r ON r.id=ur.role_id WHERE ur.user_id=?',[u.id]);
 u.roles=r.map(x=>x.name);if(!roles.some(x=>u.roles.includes(x)))fail('AUTHORITY_REQUIRED',403);
 return {...u,sessionHash:hash(claims.session),emailHash:hash(u.email)};
}
async function scholar(db,id){
 const [r]=await db.query("SELECT c.code FROM scholar_profile sp JOIN universities u ON (CONVERT(sp.university USING utf8mb4) COLLATE utf8mb4_unicode_ci=CONVERT(u.name USING utf8mb4) COLLATE utf8mb4_unicode_ci OR CONVERT(sp.university USING utf8mb4) COLLATE utf8mb4_unicode_ci=CONVERT(CONCAT(u.name,' (',u.short_name,')') USING utf8mb4) COLLATE utf8mb4_unicode_ci) JOIN countries c ON c.id=u.country_id JOIN user_roles ur ON ur.user_id=sp.user_id JOIN roles r ON r.id=ur.role_id AND r.name='Scholar' WHERE sp.user_id=? AND sp.approved=1",[id]);
 if(r.length!==1||r[0].code!=='NG')fail('APPROVED_NIGERIAN_SCHOLAR_REQUIRED',403);
}
function policy(raw){
 if(raw==null)return null;
 // No business defaults. Only explicitly owner-approved, manual platform-fee policies are supported.
 if(raw.ownerApproved!==true||!['manual','twice-monthly'].includes(raw.frequency)||raw.feeBearer!=='platform'||!Number.isSafeInteger(raw.holdDays)||raw.holdDays<0||raw.holdDays>3650||!Number.isSafeInteger(raw.minimumMinor)||raw.minimumMinor!==0||!Number.isSafeInteger(raw.feeReserveMinor)||raw.feeReserveMinor<0||typeof raw.approvalReference!=='string'||raw.approvalReference.length<8||raw.approvalReference.length>200)fail('POLICY_UNAPPROVED',503);
 if(raw.frequency==='twice-monthly'){
  if(raw.timezone!=='Africa/Lagos'||raw.refundReserveBps!==0||raw.postPayoutRefundLoss!=='platform'||raw.automaticInclusion!==true||raw.automaticDisbursement!==false)fail('POLICY_UNAPPROVED',503);
  require('./calendar').calendar(raw.calendar);
  if(raw.scheduleMode!==undefined&&(raw.scheduleMode!=='fixed-calendar-days-v1'||!require('./calendar').validDate(raw.scheduleEffectiveFrom)||raw.scheduleEffectiveFrom<=raw.calendar.coverageThrough||raw.holdDays!==10||raw.version!==3))fail('POLICY_UNAPPROVED',503);
  if(raw.scheduleEffectiveFrom!==undefined&&raw.scheduleMode!=='fixed-calendar-days-v1')fail('POLICY_UNAPPROVED',503);
  if(!require('./calendar').validDate(raw.feesVerifiedThrough))fail('FEE_SCHEDULE_REVIEW_REQUIRED',503);
 }
 const copy=JSON.parse(JSON.stringify(raw));delete copy.digest;
 const deepFreeze=v=>{if(v&&typeof v==='object'){for(const x of Object.values(v))deepFreeze(x);Object.freeze(v);}return v;};
 return deepFreeze({...copy,digest:hash(copy)});
}
module.exports={fail,hash,minor,uuid,note,actor,scholar,policy};
