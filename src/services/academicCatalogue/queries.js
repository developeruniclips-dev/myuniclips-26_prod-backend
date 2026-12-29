'use strict';
const {readBounded,readQuery,catalogueReads,pageInput,pageRows}=require('../../utils/readCapacity');
// A verified programme is selectable even before its first verified course is
// available. The old subject-derived programmes remain intact.
const availableUniversity=alias=>`(EXISTS (SELECT 1 FROM subjects s WHERE s.university_id=${alias}.id) OR EXISTS (SELECT 1 FROM academic_catalogue_programmes ap WHERE ap.university_id=${alias}.id))`;
async function programmes(db,universityId){
 const scoped=universityId!==undefined;
 return readBounded(db,`SELECT name COLLATE utf8mb4_bin AS program FROM academic_catalogue_programmes ${scoped?'WHERE university_id=?':''}
 UNION SELECT degree_programmes COLLATE utf8mb4_bin AS program FROM subjects
 WHERE degree_programmes IS NOT NULL AND degree_programmes!='' ${scoped?'AND university_id=?':''}
 ORDER BY program`,scoped?[universityId,universityId]:[]);
}
async function programmeExists(db,universityId,name){
 const [[row]]=await readQuery(db,`SELECT EXISTS(SELECT 1 FROM academic_catalogue_programmes WHERE university_id=? AND name=?) OR EXISTS(SELECT 1 FROM subjects WHERE university_id=? AND degree_programmes=?) AS available`,[universityId,name,universityId,name]);
 return Boolean(Number(row.available));
}
async function subjectPage(db,query={}){
 const page=pageInput(query,100,100),where=['s.id<?'],args=[page.before];
 const invalid=()=>Object.assign(new Error('Invalid catalogue filter'),{status:400});
 if(query.university!==undefined){if(typeof query.university!=='string'||! /^[1-9]\d{0,9}$/.test(query.university)||Number(query.university)>2147483647)throw invalid();where.push('s.university_id=?');args.push(Number(query.university));}
 if(query.programme!==undefined){if(typeof query.programme!=='string'||[...query.programme].length>500)throw invalid();where.push('s.degree_programmes=?');args.push(query.programme);}
 if(query.q!==undefined){if(typeof query.q!=='string'||[...query.q].length>120)throw invalid();where.push('s.name LIKE ?');args.push('%'+query.q+'%');}
 const [rows]=await catalogueReads.run(null,()=>readQuery(db,`SELECT s.* FROM subjects s WHERE ${where.join(' AND ')} ORDER BY s.id DESC LIMIT ?`,[...args,page.limit+1]));
 return pageRows(rows,page);
}
async function programmesWithCounts(db){
 const [rows,fields]=await readBounded(db,`SELECT program,SUM(subject_count) AS subject_count FROM (
  SELECT degree_programmes COLLATE utf8mb4_bin AS program,COUNT(*) AS subject_count FROM subjects
  WHERE degree_programmes IS NOT NULL AND degree_programmes!='' GROUP BY degree_programmes COLLATE utf8mb4_bin
  UNION ALL SELECT DISTINCT name COLLATE utf8mb4_bin AS program,0 AS subject_count FROM academic_catalogue_programmes
 ) available GROUP BY program ORDER BY program`);
 return [rows.map(row=>({...row,subject_count:Number(row.subject_count)})),fields];
}
module.exports={availableUniversity,programmes,programmeExists,subjectPage,programmesWithCounts};
