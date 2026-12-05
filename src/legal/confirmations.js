'use strict';
const {hash,fail}=require('./service');
async function queue(db,{key,userId=null,recipient,text}){
 if(typeof text!=='string'||!text||text.length>100000||typeof key!=='string'||key.length>160)fail('CONFIRMATION_INVALID');
 const email=await require('../utils/emailService').mailbox(recipient),digest=hash(text);
 await db.query('INSERT INTO legal_confirmations(source_key,user_id,recipient,content_text,content_hash,created_at) VALUES(?,?,?,?,?,UTC_TIMESTAMP(3)) ON DUPLICATE KEY UPDATE id=LAST_INSERT_ID(id)',[key,userId,email,text,digest]);
 const [[row]]=await db.query('SELECT id,content_hash,recipient FROM legal_confirmations WHERE source_key=?',[key]);if(row.content_hash!==digest||row.recipient!==email)fail('CONFIRMATION_CONFLICT');return row.id;
}
// Explicit operator invocation only. No timer/startup or SMTP test is installed.
// Uncertain delivery must be reconciled, not automatically retried after key expiry.
async function deliverOne(pool,id,send){
 if(typeof send!=='function')fail('CONFIRMATION_DELIVERY_UNCONFIGURED');
 const [marked]=await pool.query("UPDATE legal_confirmations SET state='uncertain',attempted_at=UTC_TIMESTAMP(3) WHERE id=? AND state='pending'",[id]);if(marked.affectedRows!==1)fail('CONFIRMATION_NO_BLIND_RETRY');
 const [[row]]=await pool.query('SELECT * FROM legal_confirmations WHERE id=?',[id]);if(hash(row.content_text)!==row.content_hash)fail('CONFIRMATION_INTEGRITY');
 const result=await send({to:row.recipient,subject:'UniClips contract confirmation',text:row.content_text,messageId:`<legal-${row.id}-${row.content_hash.slice(0,16)}@myuniclips.com>`});
 if(!result?.accepted)fail('CONFIRMATION_DELIVERY_UNCERTAIN');
 await pool.query("UPDATE legal_confirmations SET state='delivered',delivered_at=UTC_TIMESTAMP(3),provider_reference=? WHERE id=? AND state='uncertain'",[String(result.reference||'accepted').slice(0,200),id]);return{delivered:true};
}
async function acceptance(db,userId,context,operationId){
 const [[row]]=await db.query('SELECT a.*,p.content_text,u.email FROM legal_acceptances a JOIN legal_publications p ON p.document_id=a.document_id AND p.version=a.version JOIN users u ON u.id=a.user_id WHERE a.user_id=? AND a.context=? AND a.operation_id=?',[userId,context,operationId]);
 if(!row)fail('CONFIRMATION_ACCEPTANCE_REQUIRED');
 return queue(db,{key:`acceptance:${row.id}`,userId,recipient:row.email,text:JSON.stringify({kind:'Agreement acceptance',entity:row.entity,market:row.market,document:row.document_id,version:row.version,sha256:row.content_hash,acceptedAt:row.accepted_at,context,reference:row.associated_id,text:row.content_text},null,2)});
}
async function purchase(db,{provider,orderId,purchaseId}){
 const contract=await require('./contracts').read(db,provider,orderId);if(!contract)return;
 const [[row]]=await db.query('SELECT sp.*,u.email,a.entity,a.version,a.content_hash,p.content_text FROM subject_purchases sp JOIN users u ON u.id=sp.buyer_user_id JOIN legal_acceptances a ON a.id=? JOIN legal_publications p ON p.document_id=a.document_id AND p.version=a.version WHERE sp.id=?',[contract.legal_acceptance_id,purchaseId]);if(!row)fail('PURCHASE_CONFIRMATION_REQUIRED');
 return queue(db,{key:`purchase:${provider}:${orderId}`,userId:row.buyer_user_id,recipient:row.email,text:JSON.stringify({kind:'Course purchase',reference:provider==='stripe-legacy'?`legacy_${purchaseId}`:orderId,entity:row.entity,amount:row.amount,currency:row.currency,purchasedAt:row.created_at,accessExpiresAt:row.access_expires_at,automaticRenewal:false,version:row.version,sha256:row.content_hash,terms:row.content_text,financialPolicy:contract.snapshot,withdrawal:'https://myuniclips.com/withdrawal',support:'support@myuniclips.com'},null,2)});
}
function createSender({env=process.env,mailer=require('nodemailer')}={}){return async item=>{
 const email=require('../utils/emailService'),from=await email.mailbox(env.EMAIL_USER),to=await email.mailbox(item.to);let transport;
 try{transport=mailer.createTransport({...email.transportOptions(env),requireTLS:true});const result=await transport.sendMail({from:{name:'UniClips',address:from},to:{address:to},envelope:{from,to:[to]},subject:item.subject,text:item.text,messageId:item.messageId,disableFileAccess:true,disableUrlAccess:true});return{accepted:Array.isArray(result.accepted)&&result.accepted.some(x=>String(x).toLowerCase()===to.toLowerCase()),reference:result.messageId};}finally{try{transport?.close?.();}catch{}}
};}
module.exports={queue,deliverOne,acceptance,purchase,createSender};
