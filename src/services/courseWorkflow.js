const crypto=require('node:crypto');
const {fail,positiveId,ownedCourse,courseVideos,withCourseLock,validateMetadata,validateUpload}=require('../utils/courseContent');
const {audit}=require('./operations/common');
const EDITABLE=new Set(['DRAFT','CHANGES_REQUESTED']);
async function roles(db,userId){return (await db.query('SELECT r.name FROM user_roles ur JOIN roles r ON r.id=ur.role_id WHERE ur.user_id=?',[positiveId(userId)]))[0].map(r=>r.name);}
async function workflow(db,offeringId){
 await db.query('INSERT IGNORE INTO course_workflows (offering_id) VALUES (?)',[offeringId]);
 const [[row]]=await db.query('SELECT * FROM course_workflows WHERE offering_id=?',[offeringId]);
 if(!row||!['DRAFT','CHANGES_REQUESTED','SUBMITTED_FOR_REVIEW','PUBLISHED'].includes(row.state))fail(503,'Course workflow is unavailable');return require('./courseEditing').effective(row);
}
async function editable(db,scholarId,subjectId){
 if(!(await roles(db,scholarId)).includes('Scholar'))fail(403,'Current Scholar permission required');
 const offering=await ownedCourse(db,scholarId,subjectId),state=await workflow(db,offering.id);
 if(!EDITABLE.has(state.state))fail(409,'This course is locked for review or publication');return {offering,state};
}
async function touch(db,offeringId){await db.query('UPDATE course_workflows SET revision=revision+1 WHERE offering_id=?',[offeringId]);}
async function noUploads(db,offeringId){const [[row]]=await db.query('SELECT COUNT(*) AS n FROM course_workflow_uploads WHERE offering_id=?',[offeringId]);if(Number(row.n))fail(409,'An upload is in progress or requires support reconciliation');}
const fingerprint=videos=>crypto.createHash('sha256').update(JSON.stringify(videos.map(v=>[v.id,v.subject_id,v.scholar_user_id,v.sequence_index,v.title,v.description,v.video_url,v.approved]))).digest('hex');
function validLessons(videos,subjectId,scholarId){
 if(!videos.length)fail(409,'Upload at least one lesson before submitting');
 validateUpload(videos.slice(0,-1),1);
 const positions=videos.map(v=>Number(v.sequence_index));
 if(positions.some(n=>!Number.isSafeInteger(n)||n<1)||new Set(positions).size!==videos.length)fail(409,'Arrange every lesson in a valid unique order');
 for(const v of videos){if(Number(v.subject_id)!==subjectId||Number(v.scholar_user_id)!==scholarId)fail(409,'Lesson relationship changed');validateMetadata(v);require('./contentAuthorization').playerMetadata(v.video_url);}
}
function lessonReadinessFailure(video,ready){
 const id=Number(video.id);
 const title=typeof video.title==='string'?Array.from(video.title.replace(/[\u0000-\u001f\u007f]/g,' ').trim()).slice(0,200).join(''):'';
 const label=title?'The lesson “'+title+'”':'A lesson';
 let code='LESSON_READINESS_UNAVAILABLE',message=label+' readiness could not be verified. Check its preview before submitting.';
 if(ready.state==='PROCESSING'){code='LESSON_PROCESSING';message=label+' is still being prepared for playback. This can take several minutes, or longer for large videos. Your draft is saved; return later and submit when preparation is complete. Do not upload it again.';}
 else if(ready.state==='FAILED'){code='LESSON_PROCESSING_FAILED';message=label+' could not be prepared for playback. Contact support before uploading again.';}
 else if(ready.code==='PROVIDER_POLICY_MISMATCH'||ready.state==='READY'){code='LESSON_SECURITY_CHECK_FAILED';message=label+' does not meet the required playback security settings. Ask an Admin to review it; submission remains blocked.';}
 else if(['PROVIDER_PERMISSION','PROVIDER_OWNER_MISMATCH','PROVIDER_OWNER_UNKNOWN','PROVIDER_DOMAIN_MISMATCH','PROVIDER_DOMAINS_UNKNOWN'].includes(ready.code)){code='LESSON_SECURITY_VERIFICATION_UNAVAILABLE';message=label+' playback security could not be verified. Ask an Admin to review it; submission remains blocked.';}
 return Object.assign(new Error(message),{status:409,code,lessonId:id,readinessState:['READY','PROCESSING','FAILED','UNKNOWN'].includes(ready.state)?ready.state:'UNKNOWN'});
}
function createCourseWorkflow(pool,readiness,{payments=require('./paystackNigeria/publicationEligibility').workflowPayments}={}){
 async function context(offeringId){const [[row]]=await pool.query('SELECT subject_id,scholar_user_id FROM scholar_subjects WHERE id=?',[positiveId(offeringId)]);if(!row)fail(404,'Course unavailable');return {subjectId:Number(row.subject_id),scholarId:Number(row.scholar_user_id)};}
 async function locked(ctx,work){return withCourseLock(pool,ctx.scholarId,ctx.subjectId,async db=>{
  let started=false,settingIsolation=false;
  try{
   if(payments.enabled()){settingIsolation=true;await db.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');}
   await db.beginTransaction();started=true;settingIsolation=false;
   const result=await work(db);await db.commit();started=false;return result;
  }catch(e){
   if(started){try{await db.rollback();}catch{db.destroy();}}
   else if(settingIsolation)db.destroy();
   throw e;
  }
 });}
 async function checkActor(db,actor,ctx,action){const current=await roles(db,actor.id);if(action==='submit'){if(Number(actor.id)!==ctx.scholarId||!current.includes('Scholar'))fail(403,'Course owner Scholar permission required');}else if(action==='reopen'){if(!current.includes('SuperAdmin'))fail(403,'SuperAdmin required');}else if(!current.some(r=>['Admin','SuperAdmin'].includes(r)))fail(403,'Current staff permission required');}
 async function transition(actor,offeringId,action,body={}){
  if(!['submit','publish','request-changes','reopen'].includes(action))fail(400,'Invalid course action');
  const ctx=await context(offeringId);let feedback=null;
  if(['request-changes','reopen'].includes(action)){feedback=typeof body.reason==='string'?body.reason.trim():'';if(feedback.length<8||feedback.length>2000)fail(400,'Provide meaningful feedback of 8–2000 characters');}
  const snapshot=await locked(ctx,async db=>{
   await checkActor(db,actor,ctx,action);const offering=await ownedCourse(db,ctx.scholarId,ctx.subjectId);
   if(Number(offering.id)!==Number(offeringId))fail(409,'Course relationship changed');
   const state=await workflow(db,offering.id);
   const allowed=action==='submit'?EDITABLE.has(state.state):action==='reopen'?['PUBLISHED','SUBMITTED_FOR_REVIEW'].includes(state.state):state.state==='SUBMITTED_FOR_REVIEW'||action==='publish'&&state.state==='PUBLISHED'&&payments.enabled();
   if(!allowed)fail(409,'Course state changed; reload before acting');
   await noUploads(db,offering.id);const videos=await courseVideos(db,ctx.scholarId,ctx.subjectId);
   if(['submit','publish'].includes(action))validLessons(videos,ctx.subjectId,ctx.scholarId);
   return {state,offering,videos,proof:fingerprint(videos)};
  });
  // No database connection/lock is retained during bounded provider metadata reads.
  if(['submit','publish'].includes(action))for(const v of snapshot.videos){const ready=await readiness.read(v.video_url,{fresh:true});if(ready.state!=='READY'||ready.policyVerified!==true)throw lessonReadinessFailure(v,ready);}
  return locked(ctx,async db=>{
   await checkActor(db,actor,ctx,action);const offering=await ownedCourse(db,ctx.scholarId,ctx.subjectId),state=await workflow(db,offering.id);
   await noUploads(db,offering.id);const videos=await courseVideos(db,ctx.scholarId,ctx.subjectId);
   if(Number(offering.id)!==Number(offeringId)||state.state!==snapshot.state.state||Number(state.revision)!==Number(snapshot.state.revision)||fingerprint(videos)!==snapshot.proof)fail(409,'Course changed during review; reload and retry');
   const next=action==='submit'?'SUBMITTED_FOR_REVIEW':action==='publish'?'PUBLISHED':'CHANGES_REQUESTED';
   const editing=require('./courseEditing'),draft=editing.draft(state);
   if(action==='reopen'&&state.state==='PUBLISHED'){
    await editing.save(db,offering.id,editing.create(videos,feedback,actor.id));
    await audit(db,actor,'COURSE_OPEN_EDITING','course_workflow',offering.id,{previous:'PUBLISHED',next:'CHANGES_REQUESTED',lessonCount:videos.length,reason:feedback,publishedRevisionPreserved:true});
    return {success:true,state:'CHANGES_REQUESTED',isEditDraft:true};
   }
   if(draft&&action!=='publish'){
    draft.state=next;draft.feedback=feedback;
    if(action==='submit')draft.submittedAt=new Date().toISOString();
    await editing.save(db,offering.id,draft);
    await audit(db,actor,`COURSE_${action.toUpperCase().replaceAll('-','_')}`,'course_workflow',offering.id,{previous:state.state,next,lessonCount:videos.length,publishedRevisionPreserved:true,...(feedback?{reason:feedback}:{})});
    return {success:true,state:next,isEditDraft:true};
   }
   if(action==='publish'){
    validLessons(videos,ctx.subjectId,ctx.scholarId);if(body.confirmation!==`PUBLISH COURSE ${offeringId}`||Number(body.count)!==videos.length)fail(400,'Confirm the exact course and complete lesson count');
    if(state.state==='PUBLISHED'){
     if(videos.some(v=>Number(v.approved)!==1))fail(409,'Published lesson approval changed; escalate for review');
     const paymentEligibility=await payments.provision(db,{...ctx,offeringId:Number(offering.id),actor});
     return {success:true,state:'PUBLISHED',replay:true,paymentEligibility};
    }
    if(draft)await editing.publish(db,offering,ctx,draft);
    else await db.query('UPDATE videos SET approved=1 WHERE subject_id=? AND scholar_user_id=? AND retired_at IS NULL',[ctx.subjectId,ctx.scholarId]);
   }
   await db.query(`UPDATE course_workflows SET state=?,revision=revision+1,feedback=?,
    submitted_by=IF(?='SUBMITTED_FOR_REVIEW',?,submitted_by),submitted_at=IF(?='SUBMITTED_FOR_REVIEW',NOW(),submitted_at),
    reviewed_by=IF(?='SUBMITTED_FOR_REVIEW',reviewed_by,?),reviewed_at=IF(?='SUBMITTED_FOR_REVIEW',reviewed_at,NOW()) WHERE offering_id=?`,[next,feedback,next,actor.id,next,next,actor.id,next,offering.id]);
   const paymentEligibility=action==='publish'?await payments.provision(db,{...ctx,offeringId:Number(offering.id),actor}):undefined;
   await audit(db,actor,`COURSE_${action.toUpperCase().replaceAll('-','_')}`,'course_workflow',offering.id,{previous:state.state,next,lessonCount:videos.length,...(feedback?{reason:feedback}:{})});
   return {success:true,state:next,...(paymentEligibility?{paymentEligibility}:{})};
  });
 }
 async function reserve(db,scholarId,subjectId,size,replaceId){const {offering,state}=await editable(db,scholarId,subjectId);const videos=await courseVideos(db,scholarId,subjectId);await noUploads(db,offering.id);require('./courseEditing').uploadPlan(state,videos,size,replaceId);const id=crypto.randomUUID();await db.query("INSERT INTO course_workflow_uploads (id,offering_id,state) VALUES (?,?,'UPLOADING')",[id,offering.id]);await touch(db,offering.id);return {id,offeringId:offering.id,...(replaceId!==undefined?{replaceId:String(replaceId)}:{}),sequence:Math.max(0,...videos.map(v=>Number(v.sequence_index)))+1};}
 async function finish(db,reservation){await db.query('DELETE FROM course_workflow_uploads WHERE id=?',[reservation.id]);await touch(db,reservation.offeringId);}
 async function ambiguous(reservation){if(reservation)await pool.query("UPDATE course_workflow_uploads SET state='RECONCILIATION_REQUIRED' WHERE id=?",[reservation.id]);}
 async function list(actor,query={}){
  if(!(await roles(pool,actor.id)).some(r=>['Admin','SuperAdmin'].includes(r)))fail(403,'Staff required');
  const args=[],filter=query.state&&query.state!=='ALL'?query.state:null;
  if(filter&&!['DRAFT','SUBMITTED_FOR_REVIEW','CHANGES_REQUESTED','PUBLISHED'].includes(filter))fail(400,'Invalid course status');
  if(filter)args.push(filter);
  return require('./operations/data').paginate(pool,`ss.id,ss.subject_id,ss.scholar_user_id,s.name AS course,u.fname,u.lname,COALESCE(JSON_UNQUOTE(JSON_EXTRACT(cw.edit_draft,'$.state')),cw.state,'DRAFT') AS state,COALESCE(JSON_UNQUOTE(JSON_EXTRACT(cw.edit_draft,'$.feedback')),cw.feedback) AS feedback,cw.submitted_at,cw.reviewed_at,COALESCE(cv.hidden,0) AS public_hidden,COALESCE(cv.revision,0) AS visibility_revision,
   COALESCE(JSON_LENGTH(JSON_EXTRACT(cw.edit_draft,'$.lessons')),(SELECT COUNT(*) FROM videos v WHERE v.subject_id=ss.subject_id AND v.scholar_user_id=ss.scholar_user_id AND v.retired_at IS NULL)) AS lesson_count`,
   `FROM scholar_subjects ss JOIN subjects s ON s.id=ss.subject_id JOIN users u ON u.id=ss.scholar_user_id LEFT JOIN course_workflows cw ON cw.offering_id=ss.id LEFT JOIN course_visibility cv ON cv.offering_id=ss.id
   WHERE EXISTS (SELECT 1 FROM videos v WHERE v.subject_id=ss.subject_id AND v.scholar_user_id=ss.scholar_user_id)${filter?" AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(cw.edit_draft,'$.state')),cw.state,'DRAFT')=?":''}`,args,query,"COALESCE(JSON_UNQUOTE(JSON_EXTRACT(cw.edit_draft,'$.state')),cw.state,'DRAFT')='SUBMITTED_FOR_REVIEW' DESC,ss.id DESC");
 }
 return {transition,reserve,finish,ambiguous,list};
}
module.exports={createCourseWorkflow,workflow,editable,touch,noUploads,validLessons,EDITABLE};
