'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {buildGeneralCourseIndex}=require('../src/utils/generalCourses');
const {validate}=require('../src/services/academicCatalogue/importBatch');
const evidence={curriculumVersion:'2025/2026',references:[{sourceId:'OFFICIAL-1',url:'https://university.example/guide',locator:'Programme curriculum / study unit123'}]};
const batch=()=>({format:'uniclips-academic-catalogue-v1',university:{name:'Synthetic University',shortName:'SYN',countryCode:'FI'},approvedEurPrice:'6.00',programmes:[{key:'mechanical',undergraduateKey:'mechanical',name:'Mechanical Engineering',evidence}],courses:[]});
const unit=(id,programme,extra={})=>({id,university_id:100,name:'Mathematics',degree_programmes:'Route '+id,catalogue_context:1,catalogue_shared_identity:'verified-unit',catalogue_programme_identity:programme,...extra});
test('Four verified undergraduate identities qualify without merging subject identities',()=>{
 const index=buildGeneralCourseIndex([1,2,3,4].map(i=>unit(i,'degree-'+i)));
 assert.equal(index.size,4);for(const row of index.values()){assert.equal(row.is_general_university_course,true);assert.equal(row.distinct_programme_count,4);}
});
test('Repeated versions, translated views and modes cannot supply a fourth degree',()=>{
 const index=buildGeneralCourseIndex([unit(1,'degree-A'),unit(2,'degree-A'),unit(3,'degree-B'),unit(4,'degree-C')]);
 for(const row of index.values()){assert.equal(row.is_general_university_course,false);assert.equal(row.distinct_programme_count,3);}
});
test('A programme in another university cannot inflate the same-university threshold',()=>{
 const rows=[unit(1,'A'),unit(2,'B'),unit(3,'C'),unit(4,'D',{university_id:101})];
 for(const row of buildGeneralCourseIndex(rows).values())assert.equal(row.is_general_university_course,false);
});
test('Equal titles without a verified shared relationship remain separate',()=>{
 const rows=[1,2,3,4,5].map(i=>unit(i,'degree-'+i,{catalogue_shared_identity:null}));
 for(const row of buildGeneralCourseIndex(rows).values()){assert.equal(row.is_general_university_course,false);assert.equal(row.distinct_programme_count,1);}
});
test('Existing legacy four-label classification remains intact',()=>{
 const rows=[1,2,3,4].map(i=>unit(i,'degree-'+i,{catalogue_context:0}));
 for(const row of buildGeneralCourseIndex(rows).values()){assert.equal(row.is_general_university_course,true);assert.equal(row.distinct_programme_count,4);}
});
test('A verified empty programme needs no fake course',()=>{
 assert.equal(validate(batch()).courses,0);
});
test('A shared key requires academic relationship evidence',()=>{
 const b=batch();b.courses=[{key:'one',programmeKey:'mechanical',title:'Mathematics',sharedKey:'shared-unit',evidence}];
 assert.throws(()=>validate(b),/relationship evidence/);
 b.courses[0].evidence={...evidence,sharedRelationshipBasis:'Same official unit123 explicitly included in each linked curriculum'};
 assert.equal(validate(b).courses,1);
});
test('Distinct codes/titles/versions can remain distinct course records',()=>{
 const b=batch();b.courses=[
  {key:'drawing-BMAS',programmeKey:'mechanical',title:'Engineering Drawing I',evidence:{...evidence,researchCode:'MEE205',curriculumVersion:'BMAS'}},
  {key:'fluid-CCMAS',programmeKey:'mechanical',title:'Fundamentals of Fluid Mechanics',evidence:{...evidence,researchCode:'MEE205',curriculumVersion:'CCMAS'}},
  {key:'drawing-CCMAS',programmeKey:'mechanical',title:'Engineering Drawing I',evidence:{...evidence,researchCode:'MEE208',curriculumVersion:'CCMAS'}}];
 assert.equal(validate(b).courses,3);
});
test('Duplicate source keys and nonexistent programme links are rejected',()=>{
 const b=batch();const c={key:'one',programmeKey:'mechanical',title:'Course',evidence};b.courses=[c,{...c}];assert.throws(()=>validate(b),/Duplicate course/);
 b.courses=[{...c,programmeKey:'wrong'}];assert.throws(()=>validate(b),/Unknown programme/);
});
test('Full course titles are never truncated to fit storage',()=>{
 const b=batch();b.courses=[{key:'one',programmeKey:'mechanical',title:'x'.repeat(201),evidence}];assert.throws(()=>validate(b),/full course title/);assert.equal(b.courses[0].title.length,201);
});
test('Source provenance and approved country-specific initial pricing are mandatory',()=>{
 const b=batch();b.approvedEurPrice='7.00';assert.throws(()=>validate(b),/pricing/);
 b.approvedEurPrice='6.00';b.programmes[0].evidence={...evidence,references:[]};assert.throws(()=>validate(b),/references/);
});
