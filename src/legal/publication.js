'use strict';
const {originals,hash,fail}=require('./service');
// Explicit release helper only. Never invoked by application startup.
async function publish(db,{effectiveAt,approvalReference,verification,entities=require('./entities.json'),documentIds=originals.map(d=>d.id)}){
 // Readiness findings remain operational work, not an application master switch.
 // Publication still requires explicit owner approval and a supplied effective date.
 if(typeof approvalReference!=='string'||approvalReference.length<8||approvalReference.length>200)fail('LEGAL_PUBLICATION_REVIEW_REQUIRED');
 const date=new Date(effectiveAt);if(effectiveAt==null||effectiveAt===''||!Number.isFinite(date.getTime()))fail('LEGAL_EFFECTIVE_DATE_REQUIRED');
 if(!Array.isArray(documentIds)||!documentIds.length||new Set(documentIds).size!==documentIds.length||documentIds.some(id=>!originals.some(d=>d.id===id)))fail('LEGAL_DOCUMENT_NOT_FOUND',400);
 const selected=originals.filter(d=>documentIds.includes(d.id));
 for(const d of selected){if(hash(d.text)!==d.sha256||d.text.includes('[actual effective date]'))fail('LEGAL_ORIGINAL_INTEGRITY');
  const [[old]]=await db.query('SELECT content_hash,effective_at FROM legal_publications WHERE document_id=? AND version=? FOR UPDATE',[d.id,d.version]);
  if(old){if(old.content_hash!==d.sha256||new Date(old.effective_at).getTime()!==date.getTime())fail('LEGAL_IMMUTABLE_PUBLICATION');continue;}
  await db.query('INSERT INTO legal_publications(document_id,version,content_hash,content_text,effective_at,published_at,approval_reference) VALUES(?,?,?,?,?,UTC_TIMESTAMP(3),?)',[d.id,d.version,d.sha256,d.text,date,approvalReference]);
 }
 return{published:selected.map(d=>({id:d.id,version:d.version,sha256:d.sha256})),effectiveAt:date.toISOString()};
}
module.exports={publish};
