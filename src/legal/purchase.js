'use strict';
// Admission evidence is not a payment/fulfilment record. Existing order idempotency remains authoritative.
async function admit(pool,req,offering){
 const db=await pool.getConnection();try{await db.beginTransaction();
  await require('./admission').createAdmission().record(db,{userId:req.user.id,documentId:'learner',context:'purchase',operationId:req.body.operationId,acceptance:req.body.legalAcceptance,market:offering.universityCountryCode,target:`${offering.subjectId}:${offering.scholarId}`});
  await db.commit();
 }catch(e){await db.rollback();throw e;}finally{db.release();}
}
module.exports={admit};
