'use strict';
// Explicit operator library. No environment loading, providers, automatic DDL,
// financial activation, or default production connection.
const crypto=require('node:crypto');
const assert=require('node:assert/strict');
const hash=value=>crypto.createHash('sha256').update(value).digest('hex');
function canonical(value){if(Array.isArray(value))return value.map(canonical);if(value&&typeof value==='object')return Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])]));return value;}
const sameEvidence=(a,b)=>JSON.stringify(canonical(typeof a==='string'?JSON.parse(a):a))===JSON.stringify(canonical(b));
const text=(v,max,label)=>{assert(typeof v==='string'&&v.trim()===v&&v.length>0&&[...v].length<=max&& !/[\u0000-\u001f\u007f]/u.test(v),'Invalid '+label);return v;};
function evidence(value){
 assert(value&&typeof value==='object'&&!Array.isArray(value),'Source evidence required');
 assert(Array.isArray(value.references)&&value.references.length>0,'Source references required');
 for(const ref of value.references){assert(ref&&typeof ref==='object','Invalid source reference');text(ref.sourceId,160,'source ID');const url=new URL(ref.url);assert(['https:','http:'].includes(url.protocol)&&!url.username&&!url.password,'Public academic source URL required');text(ref.locator,1200,'source locator');}
 assert(typeof value.curriculumVersion==='string'&&value.curriculumVersion.trim(),'Curriculum applicability required');
 assert(Buffer.byteLength(JSON.stringify(value))<=256*1024,'Excessive source evidence');
}
function validate(batch){
 assert(batch?.format==='uniclips-academic-catalogue-v1','Unsupported catalogue batch');
 const u=batch.university;assert(u&&['FI','NG'].includes(u.countryCode),'Supported country required');
 text(u.name,255,'university name');text(u.shortName,50,'university abbreviation');
 assert(Array.isArray(batch.programmes)&&batch.programmes.length>0&&batch.programmes.length<=1000,'Invalid programme count');
 assert(Array.isArray(batch.courses)&&batch.courses.length<=10000,'Split the institution into bounded course batches');
 const programmes=new Set(),programmeNames=new Set(),courses=new Set();
 for(const p of batch.programmes){text(p.key,200,'programme identity');text(p.undergraduateKey,200,'distinct undergraduate identity');text(p.name,500,'programme name');assert(!programmes.has(p.key),'Duplicate programme source identity');assert(!programmeNames.has(p.name),'Distinct programme identities require distinguishable programme labels');programmeNames.add(p.name);programmes.add(p.key);evidence(p.evidence);}
 for(const c of batch.courses){text(c.key,300,'course identity');text(c.title,200,'full course title');assert(programmes.has(c.programmeKey),'Unknown programme relationship');assert(!courses.has(c.key),'Duplicate course source identity');courses.add(c.key);evidence(c.evidence);if(c.sharedKey!==undefined&&c.sharedKey!==null){text(c.sharedKey,300,'verified shared academic identity');text(c.evidence.sharedRelationshipBasis,1600,'shared academic relationship evidence');}}
 assert(batch.approvedEurPrice===(u.countryCode==='FI'?'6.00':null),'Owner-approved initial pricing required');
 return {digest:hash(JSON.stringify(batch)),programmes:programmes.size,courses:courses.size};
}
function sourceKey(university,kind,key){return hash(JSON.stringify([university.countryCode,university.name,kind,key]));}
async function applyBatch(db,batch,{expectedSha256}={}){
 const valid=validate(batch);assert(expectedSha256===valid.digest,'Exact reviewed batch digest required');
 // DDL has implicit commits and must be separately qualified/applied before this
 // transaction. Caller supplies one dedicated mysql2 connection, never a pool.
 assert(typeof db.beginTransaction==='function'&&typeof db.commit==='function'&&typeof db.rollback==='function','Dedicated transactional connection required');
 const receipt={digest:valid.digest,universityId:null,createdUniversity:false,createdProgrammes:[],createdSubjects:[],existingProgrammes:0,existingCourses:0};
 await db.beginTransaction();
 try{
  const [[country]]=await db.query('SELECT id FROM countries WHERE code=?',[batch.university.countryCode]);assert(country,'Existing country required');
  let [[uni]]=await db.query('SELECT id,name,short_name FROM universities WHERE name=? AND country_id=? FOR UPDATE',[batch.university.name,country.id]);
  if(!uni){const [added]=await db.query('INSERT INTO universities(name,country_id,short_name) VALUES(?,?,?)',[batch.university.name,country.id,batch.university.shortName]);uni={id:added.insertId};receipt.createdUniversity=true;}
  else assert(uni.name===batch.university.name&&uni.short_name===batch.university.shortName,'Existing university identity differs; do not rename');
  receipt.universityId=Number(uni.id);
  const programmeIds=new Map();
  for(const p of batch.programmes){
   const key=sourceKey(batch.university,'programme',p.key);
   const undergraduateKey=sourceKey(batch.university,'undergraduate',p.undergraduateKey);
   let [[saved]]=await db.query('SELECT id,university_id,name,undergraduate_key,source_evidence FROM academic_catalogue_programmes WHERE source_key=? FOR UPDATE',[key]);
   if(saved){assert(Number(saved.university_id)===Number(uni.id)&&saved.name===p.name&&saved.undergraduate_key===undergraduateKey&&sameEvidence(saved.source_evidence,p.evidence),'Programme source identity conflict');receipt.existingProgrammes++;}
   else{const [added]=await db.query('INSERT INTO academic_catalogue_programmes(university_id,source_key,undergraduate_key,name,source_evidence,import_sha256) VALUES(?,?,?,?,?,?)',[uni.id,key,undergraduateKey,p.name,JSON.stringify(p.evidence),valid.digest]);saved={id:added.insertId};receipt.createdProgrammes.push(Number(saved.id));}
   programmeIds.set(p.key,Number(saved.id));
  }
  for(const c of batch.courses){
   const key=sourceKey(batch.university,'course',c.key),programmeId=programmeIds.get(c.programmeKey),p=batch.programmes.find(p=>p.key===c.programmeKey),sharedKey=c.sharedKey?sourceKey(batch.university,'shared-course',c.sharedKey):null;
   const [[saved]]=await db.query('SELECT a.subject_id,a.programme_id,a.shared_key,a.source_evidence,s.name,s.university_id,s.degree_programmes FROM academic_catalogue_courses a JOIN subjects s ON s.id=a.subject_id WHERE a.source_key=? FOR UPDATE',[key]);
   if(saved){assert(Number(saved.programme_id)===programmeId&&saved.shared_key===sharedKey&&saved.name===c.title&&Number(saved.university_id)===Number(uni.id)&&saved.degree_programmes===p.name&&sameEvidence(saved.source_evidence,c.evidence),'Course source identity conflict');receipt.existingCourses++;continue;}
   const [subject]=await db.query('INSERT INTO subjects(name,university_id,degree_programmes,bundle_price) VALUES(?,?,?,?)',[c.title,uni.id,p.name,batch.approvedEurPrice]);
   await db.query('INSERT INTO academic_catalogue_courses(subject_id,programme_id,source_key,shared_key,source_evidence,import_sha256) VALUES(?,?,?,?,?,?)',[subject.insertId,programmeId,key,sharedKey,JSON.stringify(c.evidence),valid.digest]);
   receipt.createdSubjects.push(Number(subject.insertId));
  }
  await db.commit();return receipt;
 }catch(error){await db.rollback();throw error;}
}
module.exports={validate,sourceKey,applyBatch};
