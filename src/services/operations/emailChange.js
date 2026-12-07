'use strict';
const crypto=require('node:crypto'),jwt=require('jsonwebtoken');
const {owner,fail,id,text,tx,audit}=require('./common');
const {normalizeEmail,credentialBinding,equalHex}=require('../../utils/authSecurity');
const digest=x=>crypto.createHash('sha256').update(x).digest('hex');
const verifier=(nonce,code)=>crypto.createHmac('sha256',process.env.JWT_SECRET).update(JSON.stringify(['email-change',nonce,code])).digest('hex');
function createEmailChange(pool,{send=sendMail,verify=require('../../utils/passwordHasher').verifyPassword,clock=Date.now}={}){
 async function context(db,actor,target,body){
  if(!owner(actor))fail(403,'SuperAdmin required');
  const [[operator]]=await db.query('SELECT * FROM users WHERE id=?',[actor.id]);
  if(!operator||!(await verify(body.password,operator.password)).valid)fail(403,'Confirm your current password');
  const [[user]]=await db.query('SELECT id,email,closed_at FROM users WHERE id=? FOR UPDATE',[id(target)]);if(!user||user.closed_at)fail(409,'Active account required');
  const [[support]]=await db.query('SELECT id,user_id FROM support_cases WHERE id=?',[id(body.caseId)]);if(!support||Number(support.user_id)!==user.id)fail(400,'Use the account holder’s Support case');
  return{operator,user,support};
 }
 async function request(actor,target,body){
  const email=await normalizeEmail(body.email);if(!email)fail(400,'Valid new email required');
  const code=crypto.randomBytes(8).toString('hex').toUpperCase(),nonce=crypto.randomUUID();
  const challenge=await tx(pool,async db=>{const c=await context(db,actor,target,body);
   const [[column]]=await db.query("SELECT CHARACTER_MAXIMUM_LENGTH AS n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='users' AND COLUMN_NAME='email'");
   if(email.length>Number(column.n))fail(400,`Email must not exceed ${column.n} characters`);
   if(email===await normalizeEmail(c.user.email))fail(400,'Use a different email address');
   const [[duplicate]]=await db.query('SELECT id FROM users WHERE email=? FOR UPDATE',[email]);if(duplicate)fail(409,'Email already registered');
   const [[recent]]=await db.query("SELECT COUNT(*) n FROM admin_activity_log WHERE action='EMAIL_CHANGE_CHALLENGE' AND user_id=? AND created_at>DATE_SUB(UTC_TIMESTAMP(),INTERVAL 15 MINUTE)",[actor.id]);if(Number(recent.n)>=5)fail(429,'Please wait before requesting another verification code');
   const evidence=text(body.identityEvidence,'Identity verification evidence reference',1000);if(evidence.length<12)fail(400,'Record the completed identity check and evidence reference');
   const payload={purpose:'support-email-change',target:c.user.id,oldEmail:c.user.email,email,actor:actor.id,session:credentialBinding(c.operator),caseId:c.support.id,nonce,verifier:verifier(nonce,code),identityEvidence:evidence};
   const token=jwt.sign(payload,process.env.JWT_SECRET,{algorithm:'HS256',expiresIn:900});await audit(db,actor,'EMAIL_CHANGE_CHALLENGE','user',c.user.id,{nonce,caseId:c.support.id,newEmailHash:digest(email),identityEvidence:evidence});return token;
  });
  await send(email,`Your UniClips email ownership verification code is ${code}. It expires in 15 minutes. Give it to UniClips Support only if you requested this change. Your registered email has not changed.`);
  return{challenge,message:'Verification code sent to the proposed address. Confirm it through the account holder’s Support case before changing the email.'};
 }
 async function complete(actor,target,body){
  if(!owner(actor))fail(403,'SuperAdmin required');let proof;try{proof=jwt.verify(body.challenge,process.env.JWT_SECRET,{algorithms:['HS256'],clockTimestamp:Math.floor(clock()/1000)});}catch{fail(400,'Verification expired or invalid');}
  if(proof.purpose!=='support-email-change'||proof.actor!==actor.id||proof.target!==id(target)||proof.caseId!==id(body.caseId))fail(403,'Verification scope mismatch');
  const result=await tx(pool,async db=>{const c=await context(db,actor,target,body);if(c.user.email!==proof.oldEmail||credentialBinding(c.operator)!==proof.session)fail(409,'Account changed; restart verification');
   const [[used]]=await db.query("SELECT COUNT(*) n FROM admin_activity_log WHERE action IN ('EMAIL_CHANGED','EMAIL_CHANGE_ATTEMPT') AND target_type='user' AND target_id=? AND JSON_VALID(details) AND JSON_UNQUOTE(JSON_EXTRACT(details,'$.nonce'))=?",[c.user.id,proof.nonce]);
   if(Number(used.n)>=5)fail(429,'Verification attempts exhausted');
   const [[done]]=await db.query("SELECT id FROM admin_activity_log WHERE action='EMAIL_CHANGED' AND target_id=? AND JSON_VALID(details) AND JSON_UNQUOTE(JSON_EXTRACT(details,'$.nonce'))=?",[c.user.id,proof.nonce]);if(done)fail(409,'Verification already used');
   await audit(db,actor,'EMAIL_CHANGE_ATTEMPT','user',c.user.id,{nonce:proof.nonce});
   if(typeof body.code!=='string'||!/^[A-F0-9]{16}$/.test(body.code)||!equalHex(verifier(proof.nonce,body.code),proof.verifier))return{invalid:true};
   if(body.confirmation!==`CHANGE EMAIL ${c.user.email}`)fail(400,'Confirm the original account email');
   const [[duplicate]]=await db.query('SELECT id FROM users WHERE email=? FOR UPDATE',[proof.email]);if(duplicate)fail(409,'Email already registered');
   await db.query('UPDATE users SET email=?,refresh_token=NULL,refresh_token_expires=NULL,password_reset_token=NULL,password_reset_expires=NULL WHERE id=?',[proof.email,c.user.id]);
   await audit(db,actor,'EMAIL_CHANGED','user',c.user.id,{nonce:proof.nonce,caseId:proof.caseId,previous:c.user.email,next:proof.email,identityEvidence:proof.identityEvidence,ownershipVerified:true});return{previous:c.user.email,next:proof.email};
  });if(result.invalid)fail(400,'Incorrect verification code');
  let notificationsSent=true;for(const address of [result.previous,result.next])try{await send(address,'Your registered UniClips email was changed following a verified Support request. Existing account records remain attached to the same account. Sign in with the new email. Contact support@myuniclips.com immediately if you did not request this.');}catch{notificationsSent=false;}
  try{await audit(pool,actor,'EMAIL_CHANGE_NOTIFICATIONS','user',id(target),{nonce:proof.nonce,notificationsSent});}catch{notificationsSent=false;}
  return{success:true,notificationsSent,message:notificationsSent?'Email changed. The account holder must sign in again using the new email.':'Email changed; security notification delivery requires operator follow-up.'};
 }
 return{request,complete};
}
async function sendMail(to,message){const {mailbox,transportOptions}=require('../../utils/emailService');const from=await mailbox(process.env.EMAIL_USER),address=await mailbox(to),transport=require('nodemailer').createTransport(transportOptions(process.env));try{await transport.sendMail({from:{name:'UniClips',address:from},to:address,subject:'UniClips registered email security',text:message,disableFileAccess:true,disableUrlAccess:true});}finally{transport.close?.();}}
module.exports={createEmailChange};
