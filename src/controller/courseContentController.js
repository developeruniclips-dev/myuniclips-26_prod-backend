const { pool } = require('../config/db');
const limits = require('../config/courseLimits');
const { ownedCourse, courseVideos, withCourseLock, reorder, validateMetadata, fail } = require('../utils/courseContent');
const respond = (res, error) => res.status(error.status || 500).json({ message: error.status ? error.message : 'Unable to update course content' });
const wf=require('../services/courseWorkflow');

async function getCourseContent(req, res) {
    try {
        const course = await ownedCourse(pool, req.user.id, req.params.subjectId);
        const videos = await courseVideos(pool, req.user.id, course.subject_id);
        const state=await wf.workflow(pool,course.id);
        const editable=wf.EDITABLE.has(state.state);
        res.json({ course, videos, limits, workflow:state, editable, orderLocked: !editable || !state.isEditDraft && videos.some(v => Number(v.approved) === 1) });
    } catch (error) { respond(res, error); }
}
async function reorderCourse(req, res) {
    try {
        await withCourseLock(pool, req.user.id, req.params.subjectId,
            db => reorder(db, req.user.id, req.params.subjectId, req.body.videoIds));
        res.json({ message: 'Lesson order saved' });
    } catch (error) { respond(res, error); }
}
async function editVideo(req, res) {
    try {
        const metadata = validateMetadata(req.body);
        if(req.query.offeringId!==undefined&&await editDraft(req,'edit',metadata))return res.json({message:'Draft lesson details saved'});
        const [[video]] = await pool.query('SELECT * FROM videos WHERE id = ? AND scholar_user_id = ?', [req.params.id, req.user.id]);
        if (!video || video.retired_at) fail(404, 'Video not found');
        await withCourseLock(pool, req.user.id, video.subject_id, async db => {
            const {offering}=await wf.editable(db, req.user.id, video.subject_id);
            await db.beginTransaction();
            try {
            const [result] = await db.query(`UPDATE videos SET title = ?, description = ?
                WHERE id = ? AND scholar_user_id = ? AND approved = 0`, [metadata.title, metadata.description, video.id, req.user.id]);
            if (!result.affectedRows) fail(409, 'Approved videos cannot be edited');
            await wf.touch(db,offering.id);
            await db.commit();
            } catch(error){await db.rollback();throw error;}
        });
        res.json({ message: 'Video details saved for admin review' });
    } catch (error) { respond(res, error); }
}
async function editDraft(req,action,metadata){
 const [[offering]]=await pool.query('SELECT id,subject_id,scholar_user_id FROM scholar_subjects WHERE id=?',[require('../utils/courseContent').positiveId(req.query.offeringId)]);
 if(!offering||Number(offering.scholar_user_id)!==Number(req.user.id))fail(403,'Course owner required');
 await withCourseLock(pool,req.user.id,offering.subject_id,async db=>{
  const {state}=await wf.editable(db,req.user.id,offering.subject_id),editing=require('../services/courseEditing'),draft=editing.draft(state);
  if(!draft)fail(409,'No course edit draft is open');await wf.noUploads(db,offering.id);
  const video=editing.lesson(draft,req.params.id);
  if(action==='edit')Object.assign(video,metadata);
  else draft.lessons=draft.lessons.filter(v=>String(v.id)!==String(video.id)).map((v,i)=>({...v,sequence_index:i+1}));
  await editing.save(db,offering.id,draft);
 });return true;
}
async function removeDraft(req,res){try{if(req.query.offeringId===undefined)return res.status(400).json({message:'Course edit draft required'});await editDraft(req,'remove');res.json({message:'Lesson removed from private draft'});}catch(e){respond(res,e);}}
async function draftReadiness(req,res){try{
 const [[offering]]=await pool.query('SELECT id,subject_id,scholar_user_id FROM scholar_subjects WHERE id=?',[require('../utils/courseContent').positiveId(req.params.offeringId)]);
 if(!offering)fail(404,'Course unavailable');
 const [roles]=await pool.query('SELECT r.name FROM user_roles ur JOIN roles r ON r.id=ur.role_id WHERE ur.user_id=?',[req.user.id]);
 const staff=roles.some(r=>['Admin','SuperAdmin'].includes(r.name));
 if(!staff&&(Number(offering.scholar_user_id)!==Number(req.user.id)||!roles.some(r=>r.name==='Scholar')))fail(403,'Review permission required');
 await ownedCourse(pool,offering.scholar_user_id,offering.subject_id);
 const state=await wf.workflow(pool,offering.id),draft=require('../services/courseEditing').draft(state);
 if(!draft)fail(404,'Course edit draft unavailable');const v=require('../services/courseEditing').lesson(draft,req.params.lessonId);
 const ready=await require('../services/videoReadiness').sharedVideoReadiness(require('../config/vimeo')).read(v.video_url,{fresh:true});
 res.set('Cache-Control','no-store');res.json({...ready,...(ready.state==='READY'&&ready.policyVerified===true?require('../services/contentAuthorization').playerMetadata(v.video_url):{})});
}catch(e){respond(res,e);}}
module.exports = { getCourseContent, reorderCourse, editVideo, removeDraft, draftReadiness };
