'use strict';
const {createLegal,uuid,fail}=require('./service');
function createAdmission({legal=createLegal(),entities=require('./entities.json')}={}){
 function entity(market){const found=market==='ACCOUNT'?entities.accountController:entities.markets?.[market]?.name;if(!entities.verified||!found)fail('LEGAL_ENTITY_VERIFICATION_REQUIRED',503);return found;}
 async function record(db,{userId,documentId,context,operationId,acceptance,market,target}){
  const operation=uuid(operationId),contractor=entity(market);
  return legal.accept(db,{userId,documentId,context,operationId:operation,acceptance,market,entity:contractor,associatedId:target});
 }
 async function reserveUpload(db,{userId,operationId,acceptance,market,target}){
  const operation=uuid(operationId);
  // Refuse the retry before a second provider transfer. Never infer that an ambiguous upload failed.
  const [[existing]]=await db.query('SELECT * FROM legal_operations WHERE operation_id=? FOR UPDATE',[operation]);
  if(existing)fail('UPLOAD_OPERATION_ALREADY_ADMITTED');
  await record(db,{userId,documentId:'earnings',context:'upload',operationId:operation,acceptance,market,target});
  await db.query("INSERT INTO legal_operations(operation_id,user_id,context,target,state,created_at) VALUES(?,?,'upload',?,'admitted',UTC_TIMESTAMP(3))",[operation,userId,target]);
  return operation;
 }
 return{entity,record,reserveUpload};
}
module.exports={createAdmission};
