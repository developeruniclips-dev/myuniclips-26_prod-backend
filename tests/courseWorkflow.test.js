// Synthetic local MySQL only; no dotenv, configured DB, provider/email, or credentials.
const test=require('node:test'),assert=require('node:assert/strict'),mysql=require('mysql2/promise'),fs=require('node:fs'),path=require('node:path'),express=require('express'),jwt=require('jsonwebtoken');
const leaseScope=new (require('node:async_hooks').AsyncLocalStorage)();
if(process.env.COURSE_WORKFLOW_ISOLATED_TEST!=='1')throw Error('Explicit local workflow fixture required');
require('../src/utils/uploadBarrier').shared.resume(); // Explicit isolated fixture admission.
process.env.JWT_SECRET=require('node:crypto').randomBytes(32).toString('hex');process.env.ADMIN_IP_WHITELIST_ENABLED='false';
let uploadCount=0;
let actual,pool,service,server,base,providerMode={},providerAdapter,connections=0,providerState='READY',blockReady,releaseReady,providerReads=0,failAudit=false,queries=[];
const inject=(file,value)=>{const f=require.resolve(file);require.cache[f]={id:f,filename:f,loaded:true,exports:value};};
function instrument(db,isConnection=false,scope){return new Proxy(db,{get(t,k){if(k==='query')return async(sql,args)=>{const text=typeof sql==='string'?sql:sql.sql;assert.doesNotMatch(text,/\b(CREATE|ALTER|DROP|TRUNCATE)\b/i);queries.push(text);if(failAudit&&text.startsWith('INSERT INTO admin_activity_log'))throw Error('SYNTHETIC_PRIVATE_ERROR');return t.query(sql,args);};if(k==='getConnection')return async()=>{const owner=leaseScope.getStore();connections++;if(owner)owner.connections++;return instrument(await t.getConnection(),true,owner);};if(['release','destroy'].includes(k)&&isConnection)return()=>{connections--;if(scope)scope.connections--;t[k]();};const value=t[k];return typeof value==='function'?value.bind(t):value;}});}
const readiness={async read(){providerReads++;assert.equal(leaseScope.getStore()?.connections??connections,0,'This operation must release its DB connection before provider readiness');if(blockReady){blockReady=false;await new Promise(r=>releaseReady=r);}return {state:providerState,policyVerified:providerState==='READY'};}};
const actor=id=>({id,roles:['SuperAdmin']});
async function openEditing(){await submit();await publish();return service.transition(actor(4),1,'reopen',{reason:'Owner requested correction of published lessons'});}
async function draftContent(){return (await http('/videos/scholar/courses/10',7)).body;}
async function draftUpload(replaceId){const form=new FormData(),doc=require('../src/legal/documents.json').find(d=>d.id==='earnings');form.append('operationId',require('node:crypto').randomUUID());form.append('legalAcceptance',JSON.stringify({accepted:true,version:doc.version,sha256:doc.sha256}));form.append('title','Corrected lesson');form.append('description','Verified synthetic replacement');form.append('subjectId','10');form.append('video',new Blob([require('./fixtures/uploadFiles').mp4],{type:'video/mp4'}),'synthetic.mp4');const r=await fetch(base+'/videos?subjectId=10'+(replaceId!==undefined?'&replaceVideoId='+encodeURIComponent(replaceId):''),{method:'POST',headers:{Authorization:'Bearer '+await token(7)},body:form});return {status:r.status,body:await r.json()};}
async function state(){return (await actual.query('SELECT * FROM course_workflows WHERE offering_id=1'))[0][0];}
async function token(id){const[[row]]=await actual.query('SELECT * FROM users WHERE id=?',[id]);return jwt.sign({id,roles:id===7?['Scholar']:id===3?['Admin']:id===4?['SuperAdmin']:['Learner'],purpose:'access',session:require('../src/utils/authSecurity').credentialBinding(row)},process.env.JWT_SECRET,{expiresIn:'1h'});}
async function http(route,id=7,method='GET',body){const r=await fetch(base+route,{method,headers:{...(id?{Authorization:'Bearer '+await token(id)}:{}),...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});return {status:r.status,body:await r.json()};}
const deny=(work,status)=>assert.rejects(work,e=>e.status===status);
async function submit(){return leaseScope.run({connections:0},()=>service.transition(actor(7),1,'submit'));}
async function publish(){return leaseScope.run({connections:0},()=>service.transition(actor(3),1,'publish',{confirmation:'PUBLISH COURSE 1',count:2}));}
test.before(async()=>{
 const config={host:'127.0.0.1',port:Number(process.env.TASK6_ISOLATED_MYSQL_PORT||33316),user:'root',password:'',database:process.env.TASK6_ISOLATED_MYSQL_PORT?'uniclips_course_workflow_task6_test':'uniclips_course_workflow_test'};
 const admin=await mysql.createConnection({...config,database:undefined});await admin.query('CREATE DATABASE IF NOT EXISTS `'+config.database+'`');await admin.end();actual=mysql.createPool({...config,connectionLimit:8});assert.equal((await actual.query('SELECT DATABASE() AS name'))[0][0].name,config.database);
 await actual.query('SET FOREIGN_KEY_CHECKS=0');const[tables]=await actual.query('SHOW TABLES');for(const row of tables){const name=Object.values(row)[0];assert.match(name,/^[a-z0-9_]+$/);await actual.query('DROP TABLE '+name);}await actual.query('SET FOREIGN_KEY_CHECKS=1');
 for(const sql of [
 'CREATE TABLE users(id INT PRIMARY KEY,password VARCHAR(255),refresh_token VARCHAR(500),refresh_token_expires DATETIME,last_activity DATETIME,locked_until DATETIME,two_factor_enabled TINYINT,two_factor_secret VARCHAR(255),fname VARCHAR(30),lname VARCHAR(30))',
 'CREATE TABLE roles(id INT PRIMARY KEY,name VARCHAR(30))','CREATE TABLE user_roles(user_id INT,role_id INT)',
 'CREATE TABLE subjects(id INT PRIMARY KEY,name VARCHAR(100),bundle_price DECIMAL(10,2))','CREATE TABLE scholar_profile(user_id INT PRIMARY KEY,approved TINYINT)',
 'CREATE TABLE scholar_subjects(id INT PRIMARY KEY,subject_id INT,scholar_user_id INT,approved TINYINT)',
 'CREATE TABLE videos(id INT AUTO_INCREMENT PRIMARY KEY,subject_id INT,scholar_user_id INT,sequence_index INT,approved TINYINT DEFAULT 0,is_free TINYINT,title VARCHAR(200),description TEXT,price DECIMAL(10,2),video_url TEXT,created_at DATETIME DEFAULT CURRENT_TIMESTAMP)',
 'CREATE TABLE subject_purchases(id INT PRIMARY KEY,buyer_user_id INT,subject_id INT,scholar_id INT,created_at DATETIME,renewed_at DATETIME,access_expires_at DATETIME,is_access_active TINYINT)',
 'CREATE TABLE admin_activity_log(id INT AUTO_INCREMENT PRIMARY KEY,user_id INT,action VARCHAR(100),target_type VARCHAR(50),target_id INT,details JSON,created_at DATETIME DEFAULT CURRENT_TIMESTAMP)'
 ])await actual.query(sql);
 await actual.query('CREATE TABLE video_progress(id INT AUTO_INCREMENT PRIMARY KEY,user_id INT NOT NULL,video_id INT NOT NULL,progress_seconds INT NOT NULL DEFAULT 0,watched TINYINT NOT NULL DEFAULT 0,watched_at DATETIME NULL,UNIQUE KEY user_video(user_id,video_id)) ENGINE=InnoDB');
 for(const sql of require('../src/services/learningProgress').statements)await actual.query(sql);
 await actual.query("INSERT INTO roles VALUES(1,'Learner'),(2,'Admin'),(3,'SuperAdmin'),(4,'Scholar')");for(const id of [1,3,4,7,8]){await actual.query("INSERT INTO users VALUES(?, 'SYNTHETIC_HASH',?,DATE_ADD(NOW(),INTERVAL 1 DAY),NOW(),NULL,0,NULL,'Synthetic','User')",[id,'sha256:'+'1'.repeat(64)]);await actual.query('INSERT INTO user_roles VALUES(?,?)',[id,id===3?2:id===4?3:id>=7?4:1]);}
 await actual.query("INSERT INTO subjects VALUES(10,'Synthetic course',6),(20,'Other course',6)");await actual.query('INSERT INTO scholar_profile VALUES(7,1),(8,1)');await actual.query('INSERT INTO scholar_subjects VALUES(1,10,7,1),(2,20,8,1)');
 await actual.query('CREATE TABLE countries(id INT PRIMARY KEY,code CHAR(2))');await actual.query("INSERT INTO countries VALUES(1,'FI')");
 await actual.query('CREATE TABLE universities(id INT PRIMARY KEY,name VARCHAR(100),short_name VARCHAR(20),country_id INT)');await actual.query("INSERT INTO universities VALUES(1,'Synthetic FI university','SYN',1)");
 await actual.query('ALTER TABLE subjects ADD university_id INT DEFAULT 1,ADD degree_programmes VARCHAR(100) DEFAULT NULL');
 await actual.query('ALTER TABLE scholar_profile ADD university VARCHAR(100) NULL,ADD degree VARCHAR(100) NULL');
 await actual.query('ALTER TABLE scholar_subjects ADD expertise TEXT NULL');
 for(const sql of require('./fixtures/courseWorkflowSchema.cjs').split(';').map(x=>x.replace(/--[^\n]*/g,'').trim()).filter(Boolean))await actual.query(sql);
 await actual.query('CREATE TABLE user_library(id INT AUTO_INCREMENT PRIMARY KEY,user_id INT,subject_id INT,scholar_id INT,added_at DATETIME DEFAULT CURRENT_TIMESTAMP,UNIQUE KEY own_course(user_id,subject_id,scholar_id))');
 await actual.query('ALTER TABLE users ADD email VARCHAR(50)');await actual.query("UPDATE users SET email=CONCAT('synthetic',id,'@example.invalid')");
 const legalSql=fs.readFileSync(path.join(__dirname,'../src/legal/migration.sql'),'utf8').replace(/^--.*$/gm,'');for(const stmt of legalSql.split(';').filter(x=>x.trim()))await actual.query(stmt);
 for(const d of require('../src/legal/documents.json'))await actual.query('INSERT INTO legal_publications(document_id,version,content_hash,content_text,effective_at,published_at,approval_reference) VALUES(?,?,?,?,?,?,?)',[d.id,d.version,d.sha256,d.text,'2026-01-01','2026-01-01','SYNTHETIC ISOLATED ONLY']);
 pool=instrument(actual);inject('../src/config/db',{pool});providerAdapter=require('./fixtures/vimeoPolicy').syntheticVimeo({beforeRequest(){assert.equal(connections,0);},state:()=>providerMode});inject('../src/config/vimeo',{...providerAdapter,upload(file,opts,done){assert.equal(connections,0);assert.deepEqual(opts.privacy,{view:'nobody',embed:'private',download:false});const uri='/videos/'+(900999+uploadCount++);providerAdapter.uploaded(uri,opts);done(uri);}});
 service=require('../src/services/courseWorkflow').createCourseWorkflow(pool,readiness);
 const app=express();app.use(express.json());app.use('/videos',require('../src/routes/videoRoutes'));app.use('/library',require('../src/routes/libraryRoutes'));app.use('/operations',require('../src/routes/operationsRoutes'));server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));base='http://127.0.0.1:'+server.address().port;
});
test.after(async()=>{if(server)await new Promise(r=>server.close(r));if(actual)await actual.end();});
test('500 public catalogue openings coalesce, while later hiding and private entitlements stay fresh',async()=>{
 await submit();await publish();
 const openings=await Promise.all(Array.from({length:500},()=>http('/videos/all-videos?limit=100',0)));
 assert(openings.every(r=>r.status===200&&r.body.videos.length===2));
 assert(openings.every(r=>r.body.videos.every(v=>!Object.hasOwn(v,'video_url')&&!Object.hasOwn(v,'player_url'))));
 await actual.query('INSERT INTO subject_purchases(id,buyer_user_id,subject_id,scholar_id,created_at,access_expires_at,is_access_active) VALUES(1,1,10,7,NOW(),DATE_ADD(NOW(),INTERVAL 5 MONTH),1)');
 const purchase=(await actual.query('SELECT * FROM subject_purchases'))[0];await visibility(4,true);
 assert.equal((await http('/videos/all-videos?limit=100',0)).body.videos.length,0);
 const [buyer,nonbuyer]=await Promise.all([http('/videos/learning-catalogue?limit=100',1),http('/videos/learning-catalogue?limit=100',8)]);
 assert.equal(buyer.status,200);assert.equal(buyer.body.videos.length,2);assert.equal(nonbuyer.status,200);assert.equal(nonbuyer.body.videos.length,0);
 assert.deepEqual((await actual.query('SELECT * FROM subject_purchases'))[0],purchase);
});
test.beforeEach(async()=>{uploadCount=0;await actual.query('DELETE FROM video_progress');providerState='READY';providerMode={};providerAdapter.assets.clear();blockReady=false;releaseReady=null;failAudit=false;queries=[];providerReads=0;await actual.query('DELETE FROM user_roles WHERE user_id=7');await actual.query('INSERT INTO user_roles VALUES(7,4)');await actual.query('DELETE FROM course_workflow_uploads');await actual.query('DELETE FROM admin_activity_log');await actual.query('DELETE FROM course_visibility');await actual.query('DELETE FROM videos');await actual.query('DELETE FROM subject_purchases');await actual.query("UPDATE course_workflows SET state='DRAFT',revision=0,legacy_published=0,feedback=NULL,edit_draft=NULL");await actual.query('UPDATE scholar_subjects SET approved=1');await actual.query('UPDATE scholar_profile SET approved=1');await actual.query("INSERT INTO videos(id,subject_id,scholar_user_id,sequence_index,approved,is_free,title,description,price,video_url) VALUES(101,10,7,1,0,1,'First','Synthetic',0,'https://vimeo.com/900101'),(102,10,7,2,0,0,'Second','Synthetic',1.25,'https://vimeo.com/900102')");});
test('new empty course is Draft; staff see Draft uploads before submission without publication',async()=>{assert.equal((await state()).state,'DRAFT');for(const id of [3,4]){const r=await http('/operations/course-workflows',id);assert.equal(r.status,200);assert.equal(r.body.rows[0].state,'DRAFT');assert.equal(r.body.rows[0].lesson_count,2);assert.equal((await http('/operations/course-workflows/1',id)).body.videos.length,2);}assert.equal((await http('/videos/101',1)).status,404);});

const visibility=(id,hidden,revision=0)=>http('/operations/course-workflows/1/visibility',id,'POST',{hidden,revision});
test('visibility is opt-in, SuperAdmin-only and separate from publication',async()=>{
 const before=await state();assert.equal((await actual.query('SELECT COUNT(*) AS n FROM course_visibility'))[0][0].n,0);
 for(const id of [1,3,7])assert.equal((await visibility(id,true)).status,403);
 const r=await visibility(4,true);assert.equal(r.status,200);assert.deepEqual(r.body,{success:true,hidden:true,revision:1});assert.deepEqual(await state(),before);
 const list=await http('/operations/course-workflows?state=ALL',4);assert.equal(list.body.rows[0].public_hidden,1);
 assert.equal((await visibility(4,false,1)).status,200);assert.equal((await http('/videos/101',1)).status,404,'unhide never publishes a draft');
});
test('published hide removes public previews but preserves entitled buyer, Scholar and staff access',async()=>{
 await submit();await publish();const access=require('../src/services/contentAuthorization').createContentAuthorization(pool),before=await state();
 await actual.query('INSERT INTO subject_purchases(id,buyer_user_id,subject_id,scholar_id,created_at,access_expires_at,is_access_active) VALUES(1,1,10,7,NOW(),DATE_ADD(NOW(),INTERVAL 5 MONTH),1)');
 const financialBefore=(await actual.query('SELECT * FROM subject_purchases'))[0];
 assert.equal((await visibility(4,true)).status,200);
 assert.equal((await access.playback(actor(1),102)).video.can_access,true);
 assert.equal((await http('/videos/101',8)).status,404,'nonbuyer cannot preview hidden course');
 for(const id of [7,3,4])assert.equal((await http('/videos/102',id)).status,200);
 assert.equal((await actual.query('SELECT COUNT(*) AS n FROM videos'))[0][0].n,2);assert.deepEqual((await actual.query('SELECT * FROM subject_purchases'))[0],financialBefore);assert.deepEqual(await state(),before);
 await actual.query('UPDATE subject_purchases SET access_expires_at=DATE_SUB(NOW(),INTERVAL 1 DAY)');assert.equal((await http('/videos/101',1)).status,404,'expired buyer cannot use the hidden preview');
 assert.equal((await visibility(4,false,1)).status,200);assert.equal((await http('/videos/101',8)).status,200);
});
test('stale revisions, duplicate actions and competing hide submissions cannot toggle visibility',async()=>{
 const results=await Promise.all([visibility(4,true),visibility(4,true)]);assert.equal(results.filter(r=>r.status===200).length,1);assert.equal(results.filter(r=>r.status===409).length,1);
 assert.equal((await visibility(4,false,0)).status,409);assert.equal((await visibility(4,true,1)).status,409);
 assert.equal((await actual.query("SELECT COUNT(*) AS n FROM admin_activity_log WHERE action='COURSE_HIDE'"))[0][0].n,1);
});
test('visibility and audit commit atomically and service rechecks database roles',async()=>{
 failAudit=true;assert.equal((await visibility(4,true)).status,503);assert.equal((await actual.query('SELECT COUNT(*) AS n FROM course_visibility'))[0][0].n,0);failAudit=false;
 await assert.rejects(require('../src/services/courseVisibility').setVisibility(pool,{id:3,roles:['SuperAdmin']},1,{hidden:true,revision:0}),e=>e.status===403);
 await actual.query('DELETE FROM user_roles WHERE user_id=4');try{assert.equal((await visibility(4,true)).status,503,'existing operations actor refuses unverifiable current roles');await assert.rejects(require('../src/services/courseVisibility').setVisibility(pool,{id:4,roles:['SuperAdmin']},1,{hidden:true,revision:0}),e=>e.status===403);}finally{await actual.query('INSERT INTO user_roles VALUES(4,3)');}
});
test('hidden courses stay in the entitled learning catalogue, not public discovery',async()=>{
 await submit();await publish();await visibility(4,true);const {VideoModel}=require('../src/models/videos');
 assert.equal((await VideoModel.getAllVideos())[0].length,0);
 await actual.query('INSERT INTO subject_purchases(id,buyer_user_id,subject_id,scholar_id,created_at,access_expires_at,is_access_active) VALUES(1,1,10,7,NOW(),DATE_ADD(NOW(),INTERVAL 5 MONTH),1)');
 assert.equal((await VideoModel.getAllVideos(undefined,1))[0].length,2);assert.equal((await VideoModel.getAllVideos(undefined,8))[0].length,0);
 const r=await http('/videos/learning-catalogue',1);assert.equal(r.status,200);assert.equal(r.body.videos.length,2);assert.equal(r.body.videos[0].public_hidden,true);assert.equal(r.body.videos[0].video_url,undefined);
});
test('owner, live Scholar role and exact application required; client privileged roles grant nothing',async()=>{await deny(service.transition(actor(8),1,'submit'),403);await deny(service.transition(actor(1),1,'submit'),403);await actual.query('DELETE FROM user_roles WHERE user_id=7');await deny(submit(),403);assert.equal(providerReads,0);});
test('empty, malformed ordering and unusable media cannot be declared complete',async()=>{await actual.query('DELETE FROM videos');await deny(submit(),409);await actual.query("INSERT INTO videos(id,subject_id,scholar_user_id,sequence_index,title,description,video_url) VALUES(101,10,7,1,'Lesson','', 'https://vimeo.com/123'),(102,10,7,1,'Lesson','', 'https://vimeo.com/124')");await deny(submit(),409);await actual.query("UPDATE videos SET sequence_index=2,video_url='https://evil.example/124' WHERE id=102");await deny(submit(),503);});
test('processing, failed and unknown readiness deny submission, without holding DB connections',async()=>{for(const value of ['PROCESSING','FAILED','UNKNOWN']){providerState=value;await deny(submit(),409);assert.equal((await state()).state,'DRAFT');}});
test('explicit submission locks whole course and records actor/time/history without provider data',async()=>{assert.equal((await submit()).state,'SUBMITTED_FOR_REVIEW');const row=await state();assert.equal(row.submitted_by,7);assert.ok(row.submitted_at);const [logs]=await actual.query('SELECT * FROM admin_activity_log');assert.equal(logs[0].action,'COURSE_SUBMIT');assert.doesNotMatch(JSON.stringify(logs),/vimeo|900101|token/);assert.equal((await http('/videos/scholar/courses/10')).body.editable,false);});
test('Draft Move Up/Down, metadata edit and UniClips-only removal remain real route operations',async()=>{for(const ids of [[102,101],[101,102]])assert.equal((await http('/videos/scholar/courses/10/order',7,'PUT',{videoIds:ids})).status,200);assert.equal((await http('/videos/my/101',7,'PATCH',{title:'Corrected',description:'Updated'})).status,200);assert.equal((await http('/videos/my/102',7,'DELETE')).status,200);assert.equal((await http('/operations/course-workflows/1',3)).body.videos.length,1);assert.equal(providerReads,0);});
test('submitted upload admission, deletion, reorder and protected edit deny direct API bypass',async()=>{await submit();for(const [route,method,body] of [['/videos?subjectId=10','POST',{}],['/videos/my/101','DELETE'],['/videos/my/101','PATCH',{title:'Attack',description:''}],['/videos/scholar/courses/10/order','PUT',{videoIds:[102,101]}]])assert.equal((await http(route,7,method,body)).status,409);assert.equal((await http('/videos/scholar/courses/10')).status,200);assert.equal((await http('/videos/101',1)).status,404);});
test('Draft upload accepts transfer without claiming playback, without provider DELETE or long connection',async()=>{const form=new FormData();const legalDoc=require('../src/legal/documents.json').find(d=>d.id==='earnings');form.append('operationId',require('node:crypto').randomUUID());form.append('legalAcceptance',JSON.stringify({accepted:true,version:legalDoc.version,sha256:legalDoc.sha256}));form.append('title','Third');form.append('description','Synthetic');form.append('subjectId','10');form.append('video',new Blob([require('./fixtures/uploadFiles').mp4],{type:'video/mp4'}),'synthetic.mp4');const r=await fetch(base+'/videos?subjectId=10',{method:'POST',headers:{Authorization:'Bearer '+await token(7)},body:form});assert.equal(r.status,201);const body=await r.json();assert.equal(body.uploadAccepted,true);assert.doesNotMatch(body.message,/ready|playable/i);assert.equal((await actual.query('SELECT COUNT(*) AS n FROM course_workflow_uploads'))[0][0].n,0);});

test('complete corrected upload route records consent, creates draft, submits, publishes and enforces paid playback',async()=>{
 const legalDoc=require('../src/legal/documents.json').find(d=>d.id==='earnings'),operationId=require('node:crypto').randomUUID();
 const upload=async acceptance=>{const form=new FormData();form.append('operationId',operationId);if(acceptance)form.append('legalAcceptance',JSON.stringify(acceptance));form.append('title','Complete synthetic lesson');form.append('description','Synthetic workflow');form.append('subjectId','10');form.append('video',new Blob([require('./fixtures/uploadFiles').mp4],{type:'video/mp4'}),'synthetic.mp4');return fetch(base+'/videos?subjectId=10',{method:'POST',headers:{Authorization:'Bearer '+await token(7)},body:form});};
 assert.equal((await upload(null)).status,400);assert.equal((await upload({accepted:true,version:'stale',sha256:legalDoc.sha256})).status,409);
 assert.equal((await upload({accepted:true,version:legalDoc.version,sha256:legalDoc.sha256})).status,201);
 assert([409,429].includes((await upload({accepted:true,version:legalDoc.version,sha256:legalDoc.sha256})).status),'duplicate operation or still-active upload must be denied');
 const [[acceptance]]=await actual.query('SELECT * FROM legal_acceptances WHERE operation_id=?',[operationId]);assert.equal(acceptance.content_hash,legalDoc.sha256);
 const [[video]]=await actual.query("SELECT * FROM videos WHERE title='Complete synthetic lesson'");assert.equal(video.approved,0);assert.equal((await state()).state,'DRAFT');assert.equal((await http('/videos/'+video.id,1)).status,404);
 await submit();assert.equal((await state()).state,'SUBMITTED_FOR_REVIEW');await leaseScope.run({connections:0},()=>service.transition(actor(3),1,'publish',{confirmation:'PUBLISH COURSE 1',count:3}));
 assert.equal((await http('/videos/'+video.id,1)).status,403);await actual.query('INSERT INTO subject_purchases(id,buyer_user_id,subject_id,scholar_id,created_at,access_expires_at,is_access_active) VALUES(1,1,10,7,NOW(),DATE_ADD(NOW(),INTERVAL 5 MONTH),1)');assert.equal((await http('/videos/'+video.id,1)).status,200);assert.equal((await http('/videos/'+video.id,8)).status,403);
});
test('request changes requires feedback, persists it, unlocks corrections and resubmission relocks',async()=>{await submit();await deny(service.transition(actor(3),1,'request-changes',{reason:'bad'}),400);await service.transition(actor(3),1,'request-changes',{reason:'Please clarify the second lesson.'});assert.equal((await state()).feedback,'Please clarify the second lesson.');assert.equal((await http('/videos/my/102',7,'PATCH',{title:'Clarified',description:''})).status,200);await submit();assert.equal((await state()).state,'SUBMITTED_FOR_REVIEW');assert.equal((await http('/videos/my/101',7,'DELETE')).status,409);const[log]=await actual.query('SELECT action FROM admin_activity_log ORDER BY id');assert.deepEqual(log.map(r=>r.action),['COURSE_SUBMIT','COURSE_REQUEST_CHANGES','COURSE_SUBMIT']);});
test('SuperAdmin reopen requires current DB authority/reason and never mutates provider',async()=>{await submit();await deny(service.transition(actor(3),1,'reopen',{reason:'Reviewed exception'}),403);await service.transition(actor(4),1,'reopen',{reason:'Reviewed exception for clarification'});assert.equal((await state()).state,'CHANGES_REQUESTED');});
test('publication requires submitted state, exact confirmation and entire lesson count',async()=>{await deny(publish(),409);await submit();await deny(service.transition(actor(3),1,'publish',{confirmation:'PUBLISH COURSE 1',count:1}),400);await publish();assert.equal((await state()).state,'PUBLISHED');assert.deepEqual((await actual.query('SELECT approved FROM videos ORDER BY id'))[0].map(r=>r.approved),[1,1]);});
test('published complete course first is authenticated free, paid lesson exact entitlement, no client flags',async()=>{await submit();await publish();assert.equal((await http('/videos/101',0)).status,401);assert.equal((await http('/videos/101',1)).status,200);assert.equal((await http('/videos/102?isPurchased=true&userId=3&role=SuperAdmin',1)).status,403);await actual.query('INSERT INTO subject_purchases VALUES(1,1,10,7,NOW(),NULL,DATE_ADD(NOW(),INTERVAL 5 MONTH),1)');assert.equal((await http('/videos/102',1)).status,200);await actual.query('UPDATE subject_purchases SET access_expires_at=NOW()');assert.equal((await http('/videos/102',1)).status,403);});
test('Published Scholar operations remain locked; staff review does not itself publish',async()=>{await submit();assert.equal((await http('/operations/course-workflows/1',3)).status,200);assert.equal((await state()).state,'SUBMITTED_FOR_REVIEW');await publish();assert.equal((await http('/videos/my/101',7,'DELETE')).status,409);assert.equal((await http('/videos/my/102',7,'PATCH',{title:'Changed',description:''})).status,409);});
test('all unpublished workflow states deny learner regardless of video approved/client flag',async()=>{await actual.query('UPDATE videos SET approved=1');for(const s of ['DRAFT','SUBMITTED_FOR_REVIEW','CHANGES_REQUESTED']){await actual.query('UPDATE course_workflows SET state=? WHERE offering_id=1',[s]);assert.equal((await http('/videos/101?published=true',1)).status,404);assert.equal((await http('/videos/101',7)).status,200);assert.equal((await http('/videos/101',3)).status,200);}});
test('durable upload reservation and ambiguous transfer prohibit course submission',async()=>{await require('../src/utils/courseContent').withCourseLock(pool,7,10,db=>service.reserve(db,7,10,100));await deny(submit(),409);const[[row]]=await actual.query('SELECT * FROM course_workflow_uploads');await service.ambiguous({id:row.id});await deny(submit(),409);assert.equal((await actual.query('SELECT state FROM course_workflow_uploads'))[0][0].state,'RECONCILIATION_REQUIRED');});
test('concurrent submission has at most one commit and one audit event',async()=>{const results=await Promise.allSettled([submit(),submit()]);assert.equal(results.filter(r=>r.status==='fulfilled').length,1);assert.equal((await actual.query("SELECT COUNT(*) AS n FROM admin_activity_log WHERE action='COURSE_SUBMIT'"))[0][0].n,1);});
test('reorder during readiness causes stale submission to deny without locking the DB over provider wait',async()=>{blockReady=true;const pending=submit();while(!releaseReady)await new Promise(r=>setTimeout(r,2));assert.equal((await http('/videos/scholar/courses/10/order',7,'PUT',{videoIds:[102,101]})).status,200);releaseReady();await deny(pending,409);assert.equal((await state()).state,'DRAFT');});
test('delete during readiness causes stale submission to deny and review listing loses reference',async()=>{blockReady=true;const pending=submit();while(!releaseReady)await new Promise(r=>setTimeout(r,2));assert.equal((await http('/videos/my/102',7,'DELETE')).status,200);releaseReady();await deny(pending,409);assert.equal((await http('/operations/course-workflows/1',3)).body.videos.length,1);});
test('upload reservation during readiness prevents stale submission finalization',async()=>{blockReady=true;const pending=submit();while(!releaseReady)await new Promise(r=>setTimeout(r,2));await require('../src/utils/courseContent').withCourseLock(pool,7,10,db=>service.reserve(db,7,10,100));releaseReady();await deny(pending,409);});
test('request changes racing publication cannot commit both transitions',async()=>{await submit();const results=await Promise.allSettled([publish(),service.transition(actor(3),1,'request-changes',{reason:'Please improve explanation'})]);assert.equal(results.filter(r=>r.status==='fulfilled').length,1);assert.ok(['PUBLISHED','CHANGES_REQUESTED'].includes((await state()).state));});
test('audit failure rolls back state and all publication approval writes',async()=>{await submit();failAudit=true;await assert.rejects(publish());assert.equal((await state()).state,'SUBMITTED_FOR_REVIEW');assert.deepEqual((await actual.query('SELECT approved FROM videos'))[0].map(r=>r.approved),[0,0]);});
test('legacy per-video and pending-only publication aliases fail closed without changing prices',async()=>{for(const route of ['/operations/approvals/videos/101','/operations/approvals/videos/offering/1/approve-pending'])assert.equal((await http(route,3,'POST',{decision:'approve',price:999,confirmation:'APPROVE 2 VIDEOS #1'})).status,409);assert.equal((await actual.query('SELECT price FROM videos WHERE id=102'))[0][0].price,'1.25');});
test('review readiness auth is own/staff only; no provider credential or raw failure reaches response',async()=>{assert.equal((await http('/videos/101/readiness',0)).status,401);assert.equal((await http('/videos/101/readiness',1)).status,404);const r=await http('/videos/101/readiness',3);assert.equal(r.status,200);assert.equal(r.body.state,'READY');assert.doesNotMatch(JSON.stringify(r.body),/access_token|client_secret|files|password/);});
test('normal workflow/startup paths execute no DDL and no provider mutation is mounted',async()=>{await submit();await service.transition(actor(3),1,'request-changes',{reason:'Synthetic review feedback'});assert.ok(queries.length);assert.ok(queries.every(q=>!/^\s*(CREATE|ALTER|DROP)/i.test(q)));assert.doesNotMatch(fs.readFileSync(path.join(__dirname,'../src/services/videoReadiness.js'),'utf8'),/method:\s*['"](?:DELETE|POST|PATCH|PUT)/);assert.doesNotMatch(fs.readFileSync(path.join(__dirname,'../src/index.js'),'utf8'),/course_workflow_proposal/);});

test('actual submit and publication routes deny Public policy even when processing is complete',async()=>{
 providerMode={public:true};assert.equal((await http('/videos/scholar/courses/10/submit',7,'POST',{})).status,409);assert.equal((await state()).state,'DRAFT');
 providerMode={};assert.equal((await http('/videos/scholar/courses/10/submit',7,'POST',{})).status,200);
 providerMode={public:true};assert.equal((await http('/operations/course-workflows/1/publish',3,'POST',{confirmation:'PUBLISH COURSE 1',count:2})).status,409);
 assert.equal((await state()).state,'SUBMITTED_FOR_REVIEW');assert.deepEqual((await actual.query('SELECT approved FROM videos'))[0].map(r=>r.approved),[0,0]);
});
test('Draft review and direct lesson routes fail closed on incorrect owner, Public policy or processing',async()=>{
 for(const mode of [{wrongOwner:true},{public:true},{processing:true},{failure:403},{failure:429},{failure:500}]){
  providerMode=mode;const review=await http('/videos/101/readiness',3);assert.equal(review.body.player_url,undefined);assert.notEqual(review.body.state,'READY');
  const direct=await http('/videos/101',7);assert.equal(direct.status,503);assert.equal(direct.body.player_url,undefined);
 }
});
test('resubmission rechecks policy; a forged READY-only reader cannot certify publication',async()=>{
 await submit();await service.transition(actor(3),1,'request-changes',{reason:'Please clarify the second lesson.'});
 providerMode={public:true};assert.equal((await http('/videos/scholar/courses/10/submit',7,'POST',{})).status,409);assert.equal((await state()).state,'CHANGES_REQUESTED');
 const uncertified=require('../src/services/courseWorkflow').createCourseWorkflow(pool,{async read(){return {state:'READY'};}});
 await deny(uncertified.transition(actor(7),1,'submit'),409);
});
test('failed upload policy preserves durable reservation across service restart and prevents duplicate submission',async()=>{
 providerMode={failure:500};const form=new FormData();const legalDoc=require('../src/legal/documents.json').find(d=>d.id==='earnings');form.append('operationId',require('node:crypto').randomUUID());form.append('legalAcceptance',JSON.stringify({accepted:true,version:legalDoc.version,sha256:legalDoc.sha256}));form.append('title','Private');form.append('description','Synthetic');form.append('video',new Blob([require('./fixtures/uploadFiles').mp4],{type:'video/mp4'}),'synthetic.mp4');
 const response=await fetch(base+'/videos?subjectId=10',{method:'POST',headers:{Authorization:'Bearer '+await token(7)},body:form});assert.equal(response.status,503);const body=await response.json();
 assert.equal(body.videoUrl,undefined);assert.doesNotMatch(JSON.stringify(body),/SYNTHETIC_PROVIDER_SECRET/);assert.equal((await actual.query('SELECT COUNT(*) AS n FROM videos'))[0][0].n,2);
 const reservations=(await actual.query('SELECT * FROM course_workflow_uploads'))[0];assert.equal(reservations.length,1);assert.equal(reservations[0].state,'RECONCILIATION_REQUIRED');
 assert.equal(providerAdapter.asset(900999).privacy.view,'nobody');providerMode={};
 const restarted=require('../src/services/courseWorkflow').createCourseWorkflow(pool,readiness);await deny(restarted.transition(actor(7),1,'submit'),409);
});
test('legacy Published state and approvals are preserved when policy drift blocks playback',async()=>{
 await actual.query("UPDATE course_workflows SET state='PUBLISHED',legacy_published=1 WHERE offering_id=1");await actual.query('UPDATE videos SET approved=1');
 const before=(await actual.query('SELECT id,approved,video_url FROM videos ORDER BY id'))[0];providerMode={public:true};
 assert.equal((await http('/videos/101',1)).status,503);assert.equal((await state()).state,'PUBLISHED');assert.equal((await state()).legacy_published,1);
 assert.deepEqual((await actual.query('SELECT id,approved,video_url FROM videos ORDER BY id'))[0],before);
});

test('one ready lesson may submit; staff judge sufficiency, request changes, and the owner corrects/resubmits',async()=>{
 await actual.query('DELETE FROM videos WHERE id=102');
 assert.equal((await http('/operations/course-workflows?state=SUBMITTED_FOR_REVIEW',3)).body.rows.length,0);
 assert.equal((await http('/videos/scholar/courses/10/submit',7,'POST',{})).status,200);
 const detail=await http('/operations/course-workflows/1',3);
 assert.equal(detail.status,200);assert.equal(detail.body.offeringId,1);assert.equal(detail.body.courseName,'Synthetic course');assert.equal(detail.body.workflow.state,'SUBMITTED_FOR_REVIEW');assert.equal(detail.body.videos.length,1);
 assert.equal((await http('/operations/course-workflows?state=SUBMITTED_FOR_REVIEW',3)).body.rows[0].id,1);
 assert.equal((await http('/operations/course-workflows/1/request-changes',8,'POST',{reason:'Please add the planned remaining lessons.'})).status,403);
 assert.equal((await http('/operations/course-workflows/1/request-changes',3,'POST',{reason:'Please add the planned remaining lessons.'})).status,200);
 const scholar=await http('/videos/scholar/courses/10',7);
 assert.equal(scholar.body.workflow.state,'CHANGES_REQUESTED');assert.equal(scholar.body.editable,true);assert.equal(scholar.body.workflow.feedback,'Please add the planned remaining lessons.');
 assert.equal((await http('/videos/my/101',8,'PATCH',{title:'Unauthorized',description:''})).status,403);
 assert.equal((await http('/videos/my/101',7,'PATCH',{title:'Clarified introduction',description:'Agreed correction.'})).status,200);
 assert.equal((await state()).state,'CHANGES_REQUESTED');
 assert.equal((await http('/videos/scholar/courses/10/submit',7,'POST',{})).status,200);
 assert.equal((await state()).state,'SUBMITTED_FOR_REVIEW');assert.equal((await http('/videos/my/101',7,'PATCH',{title:'Too late',description:''})).status,409);
 assert.equal((await http('/operations/course-workflows/1',1)).status,403);
 assert.equal((await http('/operations/course-workflows/1',8)).status,403);
});
test('completed quarantined media cannot submit: safe lesson-specific security error and no mutation/retry',async()=>{
 await actual.query('DELETE FROM videos WHERE id=102');
 const asset=providerAdapter.asset(900101);asset.privacy={view:'nobody',embed:'private',download:false};asset.domains=[];
 const before=(await actual.query('SELECT * FROM videos'))[0],callStart=providerAdapter.calls.length;
 const r=await http('/videos/scholar/courses/10/submit',7,'POST',{minimumLessons:1,skipReadiness:true});
 assert.equal(r.status,409);assert.equal(r.body.code,'LESSON_SECURITY_CHECK_FAILED');assert.equal(r.body.lessonId,101);assert.equal(r.body.readinessState,'UNKNOWN');
 assert.match(r.body.message,/First/);assert.doesNotMatch(r.body.message,/Lesson 101/);assert.doesNotMatch(JSON.stringify(r.body),/900101|vimeo|secret|player_url|access_token/);
 assert.equal((await state()).state,'DRAFT');assert.equal((await state()).revision,0);
 assert.deepEqual((await actual.query('SELECT * FROM videos'))[0],before);
 assert.equal(providerAdapter.calls.slice(callStart).filter(c=>c.path.includes('/videos/900101?')).length,1);
 assert.ok(providerAdapter.calls.slice(callStart).every(c=>c.method==='GET'));
});
test('safe errors distinguish processing, failed processing, uncertified READY and unavailable verification',async()=>{
 const cases=[
 [{state:'PROCESSING',policyVerified:false},'LESSON_PROCESSING'],
 [{state:'FAILED',policyVerified:true},'LESSON_PROCESSING_FAILED'],
 [{state:'READY',policyVerified:false},'LESSON_SECURITY_CHECK_FAILED'],
 [{state:'UNKNOWN',policyVerified:false,code:'PROVIDER_PERMISSION'},'LESSON_SECURITY_VERIFICATION_UNAVAILABLE'],
 [{state:'UNKNOWN',policyVerified:false,code:'PRIVATE_PROVIDER_SECRET'},'LESSON_READINESS_UNAVAILABLE']
 ];
 for(const [result,code] of cases){
 const isolated=require('../src/services/courseWorkflow').createCourseWorkflow(pool,{async read(){return result;}});
 await assert.rejects(isolated.transition(actor(7),1,'submit'),e=>e.status===409&&e.code===code&&e.lessonId===101&&!/PRIVATE_PROVIDER_SECRET/.test(e.message));
 assert.equal((await state()).state,'DRAFT');assert.equal((await state()).revision,0);
 }
});

test('public covers require actual published approvals, use the canonical first lesson and revoke cached access immediately',async()=>{
 const seen=[],image=Buffer.from([255,216,255,224,0,16,74,70,73,70,0,1,255,217]);
 const handler=require('../src/services/courseCovers').createCourseCovers({pool:actual,privacy:{verify:async reference=>{seen.push(reference);return{state:'READY',policyVerified:true};}},client:{request(o,done){const uri=o.path.split('?')[0];done(null,{uri,pictures:{sizes:[{width:640,height:360,link:'https://i.vimeocdn.com/video/synthetic.jpg'}]}},200);}},download:async()=>({bytes:image,type:'image/jpeg'})});
 const read=async()=>{const r={statusCode:200,set(){return this;},type(){return this;},status(n){this.statusCode=n;return this;},send(b){this.body=b;},end(){}};await handler({params:{subjectId:'10',scholarId:'7'}},r);return r;};
 assert.equal((await read()).statusCode,404);assert.equal(seen.length,0);
 await submit();await publish();assert.deepEqual((await read()).body,image);assert.deepEqual(seen,['https://vimeo.com/900101']);
 await actual.query('UPDATE scholar_profile SET approved=0 WHERE user_id=7');assert.equal((await read()).statusCode,404);
 await actual.query('UPDATE scholar_profile SET approved=1 WHERE user_id=7');await actual.query('UPDATE scholar_subjects SET approved=0 WHERE id=1');assert.equal((await read()).statusCode,404);
 await actual.query('UPDATE scholar_subjects SET approved=1 WHERE id=1');await actual.query("UPDATE course_workflows SET state='CHANGES_REQUESTED' WHERE offering_id=1");assert.equal((await read()).statusCode,404);
 await actual.query("UPDATE course_workflows SET state='PUBLISHED' WHERE offering_id=1");await actual.query('UPDATE videos SET approved=0 WHERE id=102');assert.equal((await read()).statusCode,404);
 await actual.query('UPDATE videos SET approved=1');await actual.query('UPDATE videos SET sequence_index=CASE WHEN id=102 THEN 1 ELSE 2 END');assert.equal((await read()).statusCode,200);assert.deepEqual(seen,['https://vimeo.com/900101','https://vimeo.com/900102']);
 await actual.query('UPDATE videos SET sequence_index=NULL WHERE id=101');assert.equal((await read()).statusCode,404);await actual.query('UPDATE videos SET sequence_index=1');assert.equal((await read()).statusCode,404);
 assert.equal((await actual.query('SELECT COUNT(*) AS n FROM subject_purchases'))[0][0].n,0);
});

test('Task 7 hidden purchased library resolves through real selected-course loader and authorized playback with NG execution disabled',async()=>{
 await submit();await publish();await actual.query("UPDATE countries SET code='NG' WHERE id=1");
 for(const key of ['TEST_CHECKOUT','LIVE_CHECKOUT','VERIFICATION','WEBHOOKS','COMMERCIAL_ENABLED','BANK_DETAILS','PAYOUTS','FINANCIAL_OPERATIONS'])process.env['PAYSTACK_NG_'+key]='disabled';
 await actual.query('INSERT INTO subject_purchases(id,buyer_user_id,subject_id,scholar_id,created_at,access_expires_at,is_access_active) VALUES(1,1,10,7,NOW(),DATE_ADD(NOW(),INTERVAL 5 MONTH),1)');await actual.query('INSERT INTO user_library(user_id,subject_id,scholar_id) VALUES(1,10,7)');await visibility(4,true);
 const before=(await actual.query('SELECT * FROM subject_purchases'))[0];assert.equal((await http('/videos/all-videos?limit=100',0)).body.videos.length,0);
 const library=await http('/library/my-library',1);assert.equal(library.status,200);assert.equal(library.body.library[0].subject_id,10);
 const [owned]=await require('../src/models/purchases').PurchaseModel.getUserSubjectPurchases(1);const {buildPurchased,learningHref}=await import('../../frontend/src/pages/dashboard/learnerData.mjs');const purchased=buildPurchased([],owned,[],[],Date.now());assert.equal(learningHref(purchased[0]),'/course/10/7');
 const {selectedCourse}=await import('../../frontend/src/utils/selectedCourse.mjs');let requests=0;const client={get:async(url,options)=>{requests++;const r=await fetch(url,{headers:options.headers});if(!r.ok)throw Object.assign(Error('Denied'),{status:r.status});return{data:await r.json()};}};
 const data=await selectedCourse(client,base,{subjectId:10,scholarId:7,token:await token(1)});assert.equal(requests,1);assert.equal(data.hasPurchased,true);assert.equal(data.videos.length,2);assert.equal(data.videos[0].subject_name,'Synthetic course');assert(data.videos.every(v=>v.can_access));assert(data.videos.every(v=>!v.video_url&&!v.player_url));assert.equal((await http('/videos/102',1)).status,200);
 assert.equal((await http('/videos/courses/10/7',8)).status,404);assert.equal((await http('/videos/102',8)).status,404);assert.deepEqual((await actual.query('SELECT * FROM subject_purchases'))[0],before);assert.equal((await actual.query('SELECT hidden FROM course_visibility WHERE offering_id=1'))[0][0].hidden,1);
 await actual.query('UPDATE subject_purchases SET access_expires_at=DATE_SUB(NOW(),INTERVAL 1 DAY) WHERE id=1');assert.equal((await http('/videos/courses/10/7',1)).status,404);assert.equal((await http('/videos/101',1)).status,404);
});


test('only current SuperAdmin opens editing on a published offering; public version stays intact',async()=>{
 await submit();await publish();const before=(await actual.query('SELECT * FROM videos ORDER BY id'))[0];
 for(const id of [1,3,7,8])assert.equal((await http('/operations/course-workflows/1/reopen',id,'POST',{reason:'Correct published lessons'})).status,403);
 assert.equal((await http('/operations/course-workflows/1/reopen',4,'POST',{reason:'Correct published lessons'})).status,200);
 assert.equal((await state()).state,'PUBLISHED');assert.equal((await draftContent()).workflow.state,'CHANGES_REQUESTED');assert.equal((await draftContent()).workflow.isEditDraft,true);
 assert.deepEqual((await actual.query('SELECT * FROM videos ORDER BY id'))[0],before);
 assert.equal((await http('/videos/101',1)).status,200);assert.equal((await http('/videos/102',1)).status,403);
 assert.equal((await http('/operations/course-workflows?state=CHANGES_REQUESTED',3)).body.rows.length,1);
 assert.equal((await http('/operations/course-workflows/1',3)).body.workflow.isEditDraft,true);
});

test('private metadata and ordering never alter public lessons before approval; exact purchases persist',async()=>{
 await openEditing();await actual.query('INSERT INTO subject_purchases(id,buyer_user_id,subject_id,scholar_id,created_at,access_expires_at,is_access_active) VALUES(1,1,10,7,NOW(),DATE_ADD(NOW(),INTERVAL 5 MONTH),1)');
 const purchase=(await actual.query('SELECT * FROM subject_purchases'))[0];
 assert.equal((await http('/videos/my/101?offeringId=1',7,'PATCH',{title:'Private corrected title',description:'Private description'})).status,200);
 assert.equal((await http('/videos/scholar/courses/10/order',7,'PUT',{videoIds:[102,101]})).status,200);
 const learner=(await http('/videos/courses/10/7',1)).body;assert.equal(learner.videos[0].title,'First');assert.equal(learner.videos[0].id,101);assert.equal(learner.hasPurchased,true);
 assert.equal((await draftContent()).videos[1].title,'Private corrected title');
 await submit();assert.equal((await draftContent()).editable,false);assert.equal((await http('/videos/my/101?offeringId=1',7,'PATCH',{title:'Bypass',description:''})).status,409);
 await publish();assert.equal((await state()).edit_draft,null);assert.equal((await draftContent()).editable,false);
 const published=(await http('/videos/courses/10/7',1)).body;assert.equal(published.videos[0].id,102);assert.equal(published.videos[1].title,'Private corrected title');
 assert.deepEqual((await actual.query('SELECT * FROM subject_purchases'))[0],purchase);
});

test('replacement uses existing secure upload and retains the original lesson ID until atomic approval',async()=>{
 await openEditing();const original=(await actual.query('SELECT * FROM videos WHERE id=101'))[0][0];
 assert.equal((await draftUpload(101)).status,201);const draft=await draftContent();assert.equal(draft.videos.length,2);assert.equal(draft.videos[0].id,101);
 assert.deepEqual((await actual.query('SELECT * FROM videos WHERE id=101'))[0][0],original);
 assert.equal((await http('/videos/offerings/1/draft-lessons/101/readiness',1)).status,403);
 assert.equal((await http('/videos/offerings/1/draft-lessons/101/readiness',8)).status,403);
 assert.equal((await http('/videos/offerings/1/draft-lessons/101/readiness',7)).status,200);
 assert.equal((await http('/videos/offerings/1/draft-lessons/101/readiness',3)).status,200);
 await submit();await publish();const after=(await actual.query('SELECT * FROM videos WHERE id=101'))[0][0];assert.equal(after.id,original.id);assert.equal(after.video_url,'https://vimeo.com/900999');assert.equal(after.created_at.getTime(),original.created_at.getTime());
 assert.equal((await http('/videos/offerings/1/draft-lessons/101/readiness',7)).status,404);
});

test('two missing lessons can be added and inserted at arbitrary positions in a twelve-lesson course',async()=>{
 for(let id=103;id<=110;id++)await actual.query("INSERT INTO videos(id,subject_id,scholar_user_id,sequence_index,approved,is_free,title,description,price,video_url) VALUES(?,10,7,?,0,0,'Existing lesson','',0,?)",[id,id-100,'https://vimeo.com/'+(900000+id)]);
 await submit();await service.transition(actor(3),1,'publish',{confirmation:'PUBLISH COURSE 1',count:10});await service.transition(actor(4),1,'reopen',{reason:'Insert the two missing lessons in sequence'});
 assert.equal((await draftUpload()).status,201);assert.equal((await draftUpload()).status,201);
 let d=await draftContent();assert.equal(d.videos.length,12);const ids=d.videos.map(v=>v.id),order=[ids[10],...ids.slice(0,4),ids[11],...ids.slice(4,10)];
 assert.equal((await http('/videos/scholar/courses/10/order',7,'PUT',{videoIds:order})).status,200);
 assert.equal((await draftUpload()).status,409);assert.equal((await draftUpload(101)).status,201,'replacement still works when all twelve slots are occupied');
 assert.equal((await actual.query('SELECT COUNT(*) n FROM videos WHERE retired_at IS NULL'))[0][0].n,10);
 await submit();await service.transition(actor(3),1,'publish',{confirmation:'PUBLISH COURSE 1',count:12});
 const rows=(await actual.query('SELECT * FROM videos WHERE retired_at IS NULL ORDER BY sequence_index'))[0];assert.equal(rows.length,12);assert.deepEqual(rows.map(v=>v.sequence_index),Array.from({length:12},(_,i)=>i+1));assert.equal(rows[1].id,101);
});

test('removal retains progress/history and published access until approval, then excludes retired lesson',async()=>{
 await openEditing();await actual.query('INSERT INTO video_progress(user_id,video_id,progress_seconds,watched) VALUES(1,102,45,1)');const progress=(await actual.query('SELECT * FROM video_progress'))[0];
 assert.equal((await http('/videos/draft/102?offeringId=1',7,'DELETE')).status,200);assert.equal((await actual.query('SELECT approved FROM videos WHERE id=102'))[0][0].approved,1);
 await submit();await service.transition(actor(3),1,'publish',{confirmation:'PUBLISH COURSE 1',count:1});
 const [[old]]=await actual.query('SELECT * FROM videos WHERE id=102');assert(old.retired_at);assert.equal(old.approved,0);assert.deepEqual((await actual.query('SELECT * FROM video_progress'))[0],progress);
 assert.equal((await http('/videos/102',1)).status,404);assert.equal((await http('/videos/courses/10/7',1)).body.videos.length,1);assert.equal((await draftContent()).videos.length,1);
});

test('draft ownership, duplicate order, missing lesson, review lock and upload reservation fail closed',async()=>{
 await openEditing();assert.equal((await http('/videos/my/101?offeringId=1',8,'PATCH',{title:'Attack',description:''})).status,403);
 assert.equal((await http('/videos/draft/101?offeringId=1',8,'DELETE')).status,403);
 assert.equal((await http('/videos/scholar/courses/10/order',7,'PUT',{videoIds:[101,101]})).status,409);
 assert.equal((await draftUpload(999999)).status,404);
 await require('../src/utils/courseContent').withCourseLock(pool,7,10,db=>service.reserve(db,7,10,100,101));
 assert.equal((await http('/videos/my/101?offeringId=1',7,'PATCH',{title:'During upload',description:''})).status,409);await deny(submit(),409);
});

test('failed draft publication rolls back all lesson changes and keeps the approved public version',async()=>{
 await openEditing();await http('/videos/my/101?offeringId=1',7,'PATCH',{title:'Private correction',description:''});await submit();failAudit=true;
 await assert.rejects(publish());assert.equal((await actual.query('SELECT title FROM videos WHERE id=101'))[0][0].title,'First');assert.equal((await draftContent()).workflow.state,'SUBMITTED_FOR_REVIEW');assert.equal((await http('/videos/101',1)).status,200);
});

test('draft processing and stale publication retain protections and use the existing request-changes cycle',async()=>{
 await openEditing();providerState='PROCESSING';await deny(submit(),409);assert.equal((await draftContent()).editable,true);providerState='READY';await submit();
 await service.transition(actor(3),1,'request-changes',{reason:'Please clarify the corrected lesson before publication'});assert.equal((await draftContent()).editable,true);assert.equal((await state()).state,'PUBLISHED');
 await submit();await publish();assert.equal((await draftContent()).workflow.isEditDraft,undefined);assert.equal((await http('/videos?subjectId=10',7,'POST',{})).status,409);
});

