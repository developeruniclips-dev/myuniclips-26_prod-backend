'use strict';
const {uuid,hash,fail}=require('./service');
const bounded=(s,max)=>{if(typeof s!=='string'||!s.trim()||s.length>max||/[\x00-\x1f\x7f]/.test(s))fail('WITHDRAWAL_INFORMATION_REQUIRED',400);return s.trim();};
async function submit(pool,body,{clock=()=>new Date()}={}){
 const requestId=uuid(body.requestId),name=bounded(body.name,200),reference=bounded(body.contractReference,100),email=await require('../utils/emailService').mailbox(body.email);
 if(body.confirm!==true)fail('WITHDRAWAL_CONFIRMATION_REQUIRED',400);
 const statement='I withdraw from the contract identified above.',digest=hash(JSON.stringify([name,email,reference,statement]));
 const db=await pool.getConnection();try{await db.beginTransaction();
  const [[old]]=await db.query('SELECT * FROM legal_withdrawals WHERE request_id=? FOR UPDATE',[requestId]);
  if(old){if(old.payload_hash!==digest)fail('WITHDRAWAL_REQUEST_CONFLICT');await db.commit();return receipt(old);}
  const received=clock();
  const [[buyer]]=await db.query("SELECT u.id FROM users u WHERE u.email=? AND (EXISTS(SELECT 1 FROM subject_purchases p WHERE p.buyer_user_id=u.id AND (p.transaction_id=? OR CONCAT('legacy_',p.id)=?)) OR EXISTS(SELECT 1 FROM paystack_ng_orders n WHERE n.buyer_id=u.id AND (n.id=? OR n.reference=?)))",[email,reference,reference,reference,reference]);
  let caseId=null;if(buyer){const [ticket]=await db.query('INSERT INTO support_cases(user_id,category,subject,description) VALUES(?,?,?,?)',[buyer.id,'Account','Statutory contract withdrawal',`${statement}\nContract: ${reference}\nReceived: ${received.toISOString()}\nNotice: ${requestId}`]);caseId=ticket.insertId;}
  await db.query('INSERT INTO legal_withdrawals(request_id,payload_hash,customer_name,contact_email,contract_reference,statement,received_at,support_case_id) VALUES(?,?,?,?,?,?,?,?)',[requestId,digest,name,email,reference,statement,received,caseId]);
  await require('./confirmations').queue(db,{key:'withdrawal:'+requestId,userId:buyer?.id||null,recipient:email,text:JSON.stringify({noticeId:requestId,name,contractReference:reference,statement,receivedAt:received.toISOString()},null,2)});await db.commit();
  return receipt({request_id:requestId,customer_name:name,contact_email:email,contract_reference:reference,statement,received_at:received});
 }catch(e){await db.rollback();throw e;}finally{db.release();}
}
function receipt(row){return{reference:row.request_id,name:row.customer_name,email:row.contact_email,contractReference:row.contract_reference,statement:row.statement,receivedAt:new Date(row.received_at).toISOString(),refundExecuted:false,confirmationDelivery:'pending'};}
module.exports={submit,receipt};
