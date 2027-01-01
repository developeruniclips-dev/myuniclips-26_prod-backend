'use strict';
const test=require('node:test'),a=require('node:assert/strict'),mysql=require('mysql2/promise'),express=require('express'),crypto=require('node:crypto');
if(process.env.PROMOTION_ISOLATED_TEST!=='1')throw Error('Explicit isolated promotion fixture required');
process.env.JWT_SECRET=crypto.randomBytes(32).toString('hex');
let db,server,base;const {promotionCourses}=require('../src/services/coursePromotion');
test.before(async()=>{
 const admin=await mysql.createConnection({host:'127.0.0.1',port:3306,user:'root',password:''});await admin.query('CREATE DATABASE uniclips_promotion_fixture');await admin.end();
 db=mysql.createPool({host:'127.0.0.1',port:3306,user:'root',password:'',database:'uniclips_promotion_fixture'});
 for(const sql of [
 'CREATE TABLE users(id INT PRIMARY KEY,fname VARCHAR(80),lname VARCHAR(80),password VARCHAR(80),refresh_token VARCHAR(100),refresh_token_expires DATETIME,two_factor_secret VARCHAR(50),two_factor_enabled TINYINT,last_activity DATETIME)',
 'CREATE TABLE roles(id INT PRIMARY KEY,name VARCHAR(30))','CREATE TABLE user_roles(user_id INT,role_id INT)',
 'CREATE TABLE universities(id INT PRIMARY KEY,name VARCHAR(400),short_name VARCHAR(50))',
 'CREATE TABLE subjects(id INT PRIMARY KEY,name VARCHAR(400),university_id INT)',
 'CREATE TABLE scholar_subjects(id INT PRIMARY KEY,subject_id INT,scholar_user_id INT,approved TINYINT)',
 'CREATE TABLE scholar_profile(user_id INT PRIMARY KEY,approved TINYINT)',
 'CREATE TABLE course_workflows(offering_id INT PRIMARY KEY,state VARCHAR(50),legacy_published TINYINT)',
 'CREATE TABLE course_visibility(offering_id INT PRIMARY KEY,hidden TINYINT)',
 'CREATE TABLE videos(id INT PRIMARY KEY,subject_id INT,scholar_user_id INT,approved TINYINT,sequence_index INT,retired_at DATETIME)',
 'CREATE TABLE financial_preservation(id INT PRIMARY KEY,evidence JSON)'
 ])await db.query(sql);
 const f=require.resolve('../src/config/db');require.cache[f]={id:f,filename:f,loaded:true,exports:{pool:db}};
 const app=express();app.use('/scholar-subjects',require('../src/routes/scholarSubjects'));server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));base='http://127.0.0.1:'+server.address().port;
});
test.beforeEach(async()=>{
 for(const t of ['users','roles','user_roles','universities','subjects','scholar_subjects','scholar_profile','course_workflows','course_visibility','videos','financial_preservation'])await db.query('DELETE FROM '+t);
 await db.query("INSERT INTO users VALUES(50,'Synthetic','Nigeria','fixture-password',?,DATE_ADD(NOW(),INTERVAL 1 DAY),NULL,0,NOW()),(60,'Synthetic','Finland','fixture-password',?,DATE_ADD(NOW(),INTERVAL 1 DAY),NULL,0,NOW()),(70,'Synthetic','Learner','fixture-password',?,DATE_ADD(NOW(),INTERVAL 1 DAY),NULL,0,NOW())",Array(3).fill('sha256:'+'a'.repeat(64)));
 await db.query("INSERT INTO roles VALUES(1,'Scholar'),(2,'Learner')");await db.query('INSERT INTO user_roles VALUES(50,1),(60,1),(70,2)');
 await db.query("INSERT INTO universities VALUES(1,'Federal University of Agriculture, Abeokuta','FUNAAB'),(2,'University of Helsinki','UH')");
 await db.query("INSERT INTO subjects VALUES(10,'Engineering Mathematics I',1),(20,'Suomen kieli II – Finnish Language',2)");
 await db.query('INSERT INTO scholar_subjects VALUES(100,10,50,1),(200,20,60,1)');await db.query('INSERT INTO scholar_profile VALUES(50,1),(60,1)');await db.query("INSERT INTO course_workflows(offering_id,state,legacy_published) VALUES(100,'PUBLISHED',0),(200,'PUBLISHED',1)");await db.query('INSERT INTO videos VALUES(1,10,50,1,1,NULL),(2,10,50,1,2,NULL),(3,20,60,1,1,NULL)');await db.query('INSERT INTO financial_preservation VALUES(1,?)',[JSON.stringify({paid:105000,held:105000,reference:'synthetic-paid',history:['cancelled','success']})]);
});
test.after(async()=>{if(server)await new Promise(r=>server.close(r));if(db)await db.end();});
async function request(path,id=50,roles=['Scholar']){const [[user]]=id?await db.query('SELECT * FROM users WHERE id=?',[id]):[[null]];const token=id?require('../src/utils/authSecurity').signAccess(user,roles):null;const r=await fetch(base+path,{headers:token?{Authorization:'Bearer '+token}:{}});return {status:r.status,cache:r.headers.get('cache-control'),body:await r.json()};}
test('existing published Nigerian and Finnish offerings are immediately eligible with verified metadata and exact links',async()=>{
 for(const [owner,subject,abbr] of [[50,10,'FUNAAB'],[60,20,'UH']]){const rows=await promotionCourses(db,owner);a.equal(rows.length,1);a.equal(rows[0].abbreviation,abbr);a.equal(rows[0].coursePath,`/course/${subject}/${owner}`);a.equal(rows[0].firstLessonFree,true);a(!('profile_image_url' in rows[0]));a(!('email' in rows[0]));}
});
test('authenticated route rejects unauthenticated, wrong-role and another Scholar course; server ignores client metadata',async()=>{
 a.equal((await request('/scholar-subjects/promotion/10',null)).status,401);a.equal((await request('/scholar-subjects/promotion/10',70,['Learner'])).status,403);a.equal((await request('/scholar-subjects/promotion/20',50)).status,404);
 const r=await request('/scholar-subjects/promotion/10?scholarId=60&title=Forged&university=Forged');a.equal(r.status,200);a.equal(r.body.course.title,'Engineering Mathematics I');a.equal(r.body.course.scholarId,50);a.equal(r.cache,'no-store');
});
test('unapproved, rejected, unpublished, hidden and revoked Scholar permissions cannot export metadata',async()=>{
 for(const sql of ["UPDATE scholar_subjects SET approved=0 WHERE id=100","UPDATE course_workflows SET state='DRAFT' WHERE offering_id=100","UPDATE course_workflows SET state='CHANGES_REQUESTED' WHERE offering_id=100","UPDATE scholar_profile SET approved=0 WHERE user_id=50","INSERT INTO course_visibility VALUES(100,1)","DELETE FROM user_roles WHERE user_id=50"]){await db.query(sql);a.equal((await request('/scholar-subjects/promotion/10')).status,404);await db.query('UPDATE scholar_subjects SET approved=1');await db.query("UPDATE course_workflows SET state='PUBLISHED'");await db.query('UPDATE scholar_profile SET approved=1');await db.query('DELETE FROM course_visibility');await db.query('DELETE FROM user_roles WHERE user_id=50');await db.query('INSERT INTO user_roles VALUES(50,1)');}
});
test('published revision remains eligible while a private edit exists; no draft title enters the card',async()=>{await db.query('ALTER TABLE course_workflows ADD COLUMN edit_draft JSON');await db.query('UPDATE course_workflows SET edit_draft=? WHERE offering_id=100',[JSON.stringify({state:'CHANGES_REQUESTED',title:'Private unpublished title'})]);a.equal((await promotionCourses(db,50))[0].title,'Engineering Mathematics I');});
test('invalid lesson ordering, withdrawn lessons and ambiguous offerings fail closed',async()=>{
 await db.query('UPDATE videos SET sequence_index=1 WHERE id=2');a.equal((await promotionCourses(db,50)).length,0);await db.query('UPDATE videos SET sequence_index=2 WHERE id=2');await db.query('UPDATE videos SET retired_at=NOW()');a.equal((await promotionCourses(db,50)).length,0);await db.query('UPDATE videos SET retired_at=NULL');await db.query('INSERT INTO scholar_subjects VALUES(101,10,50,0)');a.equal((await promotionCourses(db,50)).length,0);await db.query('UPDATE scholar_subjects SET approved=1 WHERE id=101');await db.query("INSERT INTO course_workflows(offering_id,state,legacy_published) VALUES(101,'PUBLISHED',0)");a.equal((await promotionCourses(db,50)).length,0);
});
test('legacy published first lesson is advertised free only when approved; newer publication requires all approved lessons',async()=>{await db.query('UPDATE videos SET approved=0 WHERE id=1');a.equal((await promotionCourses(db,50)).length,0);await db.query('UPDATE course_workflows SET legacy_published=1 WHERE offering_id=100');a.equal((await promotionCourses(db,50))[0].firstLessonFree,false);});
test('eligibility is freshly read after suspension and does not mutate course or financial evidence',async()=>{
 const before={};for(const table of ['subjects','scholar_subjects','course_workflows','videos','financial_preservation'])before[table]=(await db.query('SELECT * FROM '+table))[0];for(let n=0;n<3;n++)a.equal((await request('/scholar-subjects/promotion/10')).status,200);for(const table of Object.keys(before))a.deepEqual((await db.query('SELECT * FROM '+table))[0],before[table]);await db.query('INSERT INTO course_visibility VALUES(100,1)');a.equal((await request('/scholar-subjects/promotion/10')).status,404);
});
