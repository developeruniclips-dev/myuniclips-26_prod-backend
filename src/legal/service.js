'use strict';
const crypto=require('node:crypto');
const originals=require('./documents.json');
const ids=new Set(originals.map(x=>x.id));
const hash=text=>crypto.createHash('sha256').update(text).digest('hex');
function fail(code,status=409){throw Object.assign(Error(code),{code,status});}
function uuid(value){if(typeof value!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(value))fail('LEGAL_OPERATION_REQUIRED',400);return value.toLowerCase();}
function packet(value){if(typeof value==='string'){try{value=JSON.parse(value);}catch{fail('LEGAL_ACCEPTANCE_REQUIRED',400);}}
 if(!value||value.accepted!==true||typeof value.version!=='string'||typeof value.sha256!=='string')fail('LEGAL_ACCEPTANCE_REQUIRED',400);return value;}
function createLegal({clock=()=>new Date()}={}){
 async function current(db,id,{lock=false}={}){
  if(!ids.has(id))fail('LEGAL_DOCUMENT_NOT_FOUND',404);
  const [rows]=await db.query(`SELECT document_id AS id,version,content_hash AS sha256,content_text AS text,effective_at AS effectiveAt,published_at AS publishedAt FROM legal_publications WHERE document_id=? AND effective_at<=? AND published_at<=? ORDER BY effective_at DESC LIMIT 1${lock?' FOR SHARE':''}`,[id,clock(),clock()]);
  const doc=rows[0];if(!doc)fail('LEGAL_PUBLICATION_REQUIRED',503);
  if(doc.sha256!==hash(doc.text))fail('LEGAL_DOCUMENT_INTEGRITY',503);
  return doc;
 }
 async function accept(db,{userId,documentId,acceptance,context,operationId,market,entity,associatedId=null}){
  if(!Number.isSafeInteger(userId)||userId<=0||!['registration','purchase','application','upload'].includes(context)||!['FI','NG','ACCOUNT'].includes(market)||typeof entity!=='string'||!entity.trim())fail('LEGAL_CONTEXT_INVALID',400);
  const p=packet(acceptance),operation=uuid(operationId),doc=await current(db,documentId,{lock:true});
  if(p.version!==doc.version||p.sha256!==doc.sha256)fail('LEGAL_VERSION_CHANGED');
  // Caller must hold a transaction. The unique operation key makes retry evidence stable.
  await db.query('INSERT INTO legal_acceptances(user_id,document_id,version,content_hash,accepted_at,market,entity,context,operation_id,associated_id) VALUES(?,?,?,?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE id=LAST_INSERT_ID(id)',[userId,documentId,doc.version,doc.sha256,clock(),market,entity,context,operation,associatedId]);
  const [[saved]]=await db.query('SELECT * FROM legal_acceptances WHERE user_id=? AND context=? AND operation_id=? AND document_id=? FOR UPDATE',[userId,context,operation,documentId]);
  if(saved.version!==doc.version||saved.content_hash!==doc.sha256||saved.market!==market||saved.entity!==entity||String(saved.associated_id??'')!==String(associatedId??''))fail('LEGAL_OPERATION_CONFLICT');
  return {id:saved.id,operationId:operation,documentId,version:doc.version,sha256:doc.sha256,acceptedAt:saved.accepted_at};
 }
 async function cookieChoice(db,body){
  const requestId=uuid(body.requestId),preferenceId=uuid(body.preferenceId),doc=await current(db,'cookies');
  if(body.policyVersion!==doc.version||body.sha256!==doc.sha256||typeof body.optionalAnalytics!=='boolean')fail('COOKIE_POLICY_CHANGED');
  await db.query('INSERT INTO legal_cookie_choices(request_id,preference_id,policy_version,content_hash,optional_analytics,recorded_at) VALUES(?,?,?,?,?,?) ON DUPLICATE KEY UPDATE request_id=request_id',[requestId,preferenceId,doc.version,doc.sha256,body.optionalAnalytics,clock()]);
  const [[row]]=await db.query('SELECT * FROM legal_cookie_choices WHERE request_id=?',[requestId]);
  if(row.preference_id!==preferenceId||row.policy_version!==doc.version||row.content_hash!==doc.sha256||Boolean(row.optional_analytics)!==body.optionalAnalytics)fail('COOKIE_CHOICE_CONFLICT');
  return {recorded:true,requestId,optionalAnalytics:body.optionalAnalytics};
 }
 return{current,accept,cookieChoice};
}
module.exports={createLegal,hash,packet,uuid,fail,originals};
