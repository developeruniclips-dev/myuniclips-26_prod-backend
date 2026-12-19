const {requireExplicitPage,pageInput,orderedPageInput,pageRows,catalogueReads}=require('../utils/readCapacity');
const { VideoModel } = require("../models/videos");
const vimeoClient = require("../config/vimeo");
const fs = require("fs");

const { pool } = require('../config/db');
const { annotateCourses } = require('../utils/generalCourses');
const { ownedCourse, courseVideos, withCourseLock, validateUpload, validateMetadata, fail } = require('../utils/courseContent');
const {createContentAuthorization,publicLesson}=require('../services/contentAuthorization');
const contentAccess=createContentAuthorization(pool);
const readiness=require('../services/videoReadiness').sharedVideoReadiness(vimeoClient);
const {INITIAL_PRIVACY,sharedVimeoPrivacy}=require('../services/vimeoPrivacy');
const privacy=sharedVimeoPrivacy(vimeoClient);
const workflow=require('../services/courseWorkflow');
const courseWorkflow=workflow.createCourseWorkflow(pool,readiness);
const submitCourse=async(req,res)=>{try{const offering=await ownedCourse(pool,req.user.id,req.params.subjectId);res.json(await courseWorkflow.transition(req.user,offering.id,'submit'));}catch(error){contentError(res,error);}};
const reviewReadiness=async(req,res)=>{try{
 const result=await contentAccess.playback(req.user,req.params.id);
 if(!result.ownerAccess&&!result.operationalAccess)return res.status(403).json({message:'Review permission required'});
 const state=await readiness.read(result.video.player_url,{fresh:true});
 res.json({...state,...(state.state==='READY'&&state.policyVerified===true?{player_url:result.video.player_url}:{})});
}catch(error){contentError(res,error);}};
const contentError=(res,error)=>{
  require('../utils/safeLogging').logError('Content request denied or unavailable',error);
  return res.status(error.status||503).json({message:error.status?error.message:'Content is temporarily unavailable',...(/^LESSON_(?:PROCESSING|PROCESSING_FAILED|SECURITY_CHECK_FAILED|SECURITY_VERIFICATION_UNAVAILABLE|READINESS_UNAVAILABLE)$/.test(error.code||'')&&Number.isSafeInteger(error.lessonId)?{code:error.code,lessonId:error.lessonId,readinessState:error.readinessState}:{})});
};
const getLearnerCourse=async(req,res)=>{
  try{const data=await contentAccess.course(req.user,req.params.subjectId,req.params.scholarId);data.videos=await require('../utils/publicAvatars').publicAvatars(pool,data.videos);res.json(data);}
  catch(error){contentError(res,error);}
};
const requireCurrentScholar=async(req,res,next)=>{try{await contentAccess.requireScholar(req.user);next();}catch(error){contentError(res,error);}};

const uploadVideo = async (req, res) => {
  if (req.uploadState) req.uploadState.processing = true;
  let providerCompleted = false;
  let receipt;
  let reservation;
  try {
    if (!req.file) return res.status(400).json({ message: 'No video file received' });
    const { title, description } = validateMetadata(req.body);
    const scholarId = req.user.id, subjectId = req.uploadSubjectId;
    if (req.body.subjectId !== undefined && Number(req.body.subjectId) !== subjectId) fail(400, 'Upload course does not match the authorized target');
    const sequence = await withCourseLock(pool, scholarId, subjectId, async db => {
      await db.beginTransaction();
      try{
       const [[country]]=await db.query('SELECT c.code FROM subjects s JOIN universities u ON u.id=s.university_id JOIN countries c ON c.id=u.country_id WHERE s.id=?',[subjectId]);
       await require('../legal/admission').createAdmission().reserveUpload(db,{userId:scholarId,operationId:req.body.operationId,acceptance:req.body.legalAcceptance,market:country?.code,target:String(subjectId)});
       reservation=await courseWorkflow.reserve(db,scholarId,subjectId,req.file.size,req.query.replaceVideoId);await db.commit();return reservation.sequence;}
      catch(error){await db.rollback();throw error;}
    });
    // The advisory lock and its connection have been released before provider I/O.
    receipt = await require('../utils/uploadRecovery').startReceipt(scholarId, subjectId);
    const uri = await new Promise((resolve, reject) => {
      vimeoClient.upload(req.file.path, { name: `UniClips upload ${reservation.id} course ${subjectId} lesson ${sequence}`, description: 'Lesson details are managed in UniClips.', privacy: { ...INITIAL_PRIVACY } },
        resolve, () => {}, () => reject(new Error('Vimeo upload failed')));
    });
    providerCompleted = true;
    if (typeof uri !== 'string' || !/^\/videos\/[0-9]+$/.test(uri)) throw new Error('Invalid provider response');
    await receipt.completed(uri);
    const vimeoId = uri.slice('/videos/'.length), videoUrl = `https://vimeo.com/${vimeoId}`;
    // No connection is held. Failed/ambiguous policy work retains the durable reservation.
    const verified=await privacy.configureNew(videoUrl);
    if(verified.policyVerified!==true)throw new Error('Video security verification unavailable');
    await withCourseLock(pool, scholarId, subjectId, async db => {
      const editContext=await workflow.editable(db, scholarId, subjectId);
      const videos = await courseVideos(db, scholarId, subjectId);
      require('../services/courseEditing').uploadPlan(editContext.state,videos,req.file.size,reservation.replaceId);
      const currentSequence = Math.max(0, ...videos.map(v => Number(v.sequence_index))) + 1;
      await db.beginTransaction();try{
      const draftSaved=await require('../services/courseEditing').recordUpload(db,{...editContext,scholarId,subjectId,title,description,videoUrl,replaceId:reservation.replaceId});
      if(!draftSaved)await db.query(`INSERT INTO videos (scholar_user_id, subject_id, title, description, video_url, price, is_free, sequence_index)
        VALUES (?, ?, ?, ?, ?, 0, 1, ?)`, [scholarId, subjectId, title, description, videoUrl, currentSequence]);
      await db.query("UPDATE legal_operations SET state='completed',associated_id=?,completed_at=UTC_TIMESTAMP(3) WHERE operation_id=? AND user_id=? AND state='admitted'",[videoUrl,req.body.operationId,scholarId]);
      await require('../legal/confirmations').acceptance(db,scholarId,'upload',req.body.operationId);
      await courseWorkflow.finish(db,reservation);await db.commit();
      }catch(error){await db.rollback();throw error;}
    });
    await receipt.recorded().catch(error => require('../utils/safeLogging').logError('Upload receipt cleanup failed', error));
    res.status(201).json({ message: 'Upload accepted. Playback readiness will be checked in course review.', uploadAccepted:true, videoUrl, vimeoId });
  } catch (error) {
    // A completed transfer with failed persistence needs owner reconciliation;
    // do not retry/delete remote media automatically after an ambiguous DB result.
    require('../utils/safeLogging').logError(providerCompleted ? 'Video persistence requires reconciliation' : 'Video upload failed', error);
    // An ambiguous transfer is never retried, deleted or automatically unlocked.
    await courseWorkflow.ambiguous(reservation).catch(()=>{});
    const status = providerCompleted ? 503 : error.status || 500;
    res.status(status).json({ message: providerCompleted ? 'Transfer completed but could not be recorded. Contact support before retrying.' : error.status ? error.message : 'Unable to upload video. Please contact support before retrying if the transfer completed.', ...(receipt ? { uploadReference: receipt.id } : {}) });
  } finally {
    if (req.uploadState) await req.uploadState.finish();
    else if (req.file?.path) await fs.promises.unlink(req.file.path).catch(() => {});
  }
};

// Get single video
const getVideo = async (req, res) => {
  try {
    const result=await contentAccess.playback(req.user,req.params.id,req.query.subjectId,req.query.scholarId);
    const progress=await require('../services/learningProgress').createProgress(pool).read(req.user.id,req.params.id);
    // No further database work in this handler; release its DB admission before SDK I/O.
    require('../middleware/learningTraffic').yieldAfterDatabase(req);
    const verified=await readiness.read(result.video.player_url,{fresh:true});
    if(verified.state!=='READY'||verified.policyVerified!==true)fail(503,'Playback is temporarily unavailable');
    res.json({...result.video,progress});
  } catch (err) {
    contentError(res,err);
  }
};

// List videos by subject
const listVideosBySubject = async (req, res) => {
  try {
    const result=await contentAccess.course(req.user,req.params.subjectId,req.query.scholarId);
    res.json(result.videos);
  } catch (err) {
    contentError(res,err);
  }
};

// Watch video
const watchVideo = getVideo;

// Get all videos
const publicCatalogueReads=require('../utils/sharedPublicRead').createSharedPublicRead();
const readCatalogue = async (req, res, learning=false) => {
  try {
    const page=orderedPageInput(req.query);
    const load=()=>catalogueReads.run(learning?req.user.id:null,async()=>{
    const [rows]=await VideoModel.getAllVideos(page,learning?req.user.id:undefined);
    const {items,pagination}=pageRows(rows,page);requireExplicitPage(req.query,pagination);
    const annotated=await annotateCourses(pool,items.map(v=>({...publicLesson(v),...(learning?{public_hidden:Number(v.public_hidden)===1}:{})})));
    const publicRows=await require('../utils/publicAvatars').publicAvatars(pool,annotated);
    return {videos:req.query?.category==='general'?publicRows.filter(v=>v.is_general_university_course):publicRows,pagination};
    });
    // Authenticated hidden/library projections are never shared across users.
    // Canonical key preserves explicit-pagination and category semantics.
    const key=JSON.stringify([page.limit,page.before,page.cursor?.t,page.cursor?.i,page.cursor?.a,req.query.limit!==undefined,req.query.category==='general']);
    res.status(200).json(learning?await load():await publicCatalogueReads.run(key,load));
  } catch (err) {
    contentError(res,err);
  }
};
const getAllVideos=(req,res)=>readCatalogue(req,res);
const getLearningVideos=(req,res)=>readCatalogue(req,res,true);

// Get scholar's own videos
const getScholarVideos = async (req, res) => {
  try {
    const scholarId = req.user.id;
    await contentAccess.requireScholar(req.user);
    await catalogueReads.run(scholarId,async()=>{
      const page=orderedPageInput(req.query),[rows]=await VideoModel.findByScholar(scholarId,page);
      const {items,pagination}=pageRows(rows,page);requireExplicitPage(req.query,pagination);res.status(200).json({videos:items,pagination});
    });
  } catch (err) {
    contentError(res,err);
  }
};

// Approve video with price (Admin only)
const approveVideo = async (req, res) => {
  try {
    const videoId = Number(req.params.id);
    const { price } = req.body;

    if (isNaN(videoId)) {
      return res.status(400).json({ message: "Invalid video ID" });
    }

    // Check if video exists
    const [rows] = await VideoModel.findById(videoId);
    if (rows.length === 0) {
      return res.status(404).json({ message: "Video not found" });
    }

    const video = rows[0];
    const finalPrice = await withCourseLock(pool, video.scholar_user_id, video.subject_id, async db => {
      const [[current]] = await db.query('SELECT * FROM videos WHERE id = ?', [videoId]);
      if (!current) fail(404, 'Video not found');
      const amount = Number(current.sequence_index) === 1 ? 0 : Number(price || 0);
      if (!Number.isFinite(amount) || amount < 0) fail(400, 'Invalid price');
      await db.query('UPDATE videos SET approved = 1, price = ?, is_free = ? WHERE id = ?', [amount, amount === 0 ? 1 : 0, videoId]);
      return amount;
    });

    res.status(200).json({
      message: "Video approved successfully",
      price: finalPrice
    });
  } catch (err) {
    require('../utils/safeLogging').logError("Error approving video:", err);
    res.status(err.status || 500).json({ message: err.status ? err.message : "Server error approving video" });
  }
};

// Delete/Reject video (Admin only)
const deleteVideo = async (req, res) => {
  try {
    const videoId = Number(req.params.id);

    if (isNaN(videoId)) {
      return res.status(400).json({ message: "Invalid video ID" });
    }

    // Check if video exists
    const [rows] = await VideoModel.findById(videoId);
    if (rows.length === 0) {
      return res.status(404).json({ message: "Video not found" });
    }

    await withCourseLock(pool, rows[0].scholar_user_id, rows[0].subject_id, async db => {
      await db.query('DELETE FROM videos WHERE id = ?', [videoId]);
    });

    res.status(200).json({ message: "Video deleted successfully" });
  } catch (err) {
    require('../utils/safeLogging').logError("Error deleting video:", err);
    res.status(err.status || 500).json({ message: err.status ? err.message : "Server error deleting video" });
  }
};

// Delete video by scholar (only their own)
const deleteVideoByScholar = async (req, res) => {
  try {
    const videoId = Number(req.params.id);
    const scholarId = req.user.id;

    if (isNaN(videoId)) {
      return res.status(400).json({ message: "Invalid video ID" });
    }

    // Check if video exists and belongs to this scholar
    const [rows] = await VideoModel.findById(videoId);
    if (rows.length === 0) {
      return res.status(404).json({ message: "Video not found" });
    }

    if(rows[0].retired_at)fail(404,'Video not found');
    if (rows[0].scholar_user_id !== scholarId) {
      return res.status(403).json({ message: "You can only delete your own videos" });
    }

    await withCourseLock(pool, scholarId, rows[0].subject_id, async db => {
      const {offering}=await workflow.editable(db, scholarId, rows[0].subject_id);
      await db.beginTransaction();try{
      const [result] = await db.query('DELETE FROM videos WHERE id = ? AND scholar_user_id = ? AND approved = 0', [videoId, scholarId]);
      if (!result.affectedRows) fail(409, 'Approved videos cannot be deleted by scholars');
      await workflow.touch(db,offering.id);await db.commit();
      }catch(error){await db.rollback();throw error;}
    });

    res.status(200).json({ message: "Video deleted successfully" });
  } catch (err) {
    require('../utils/safeLogging').logError("Error deleting video:", err);
    res.status(err.status || 500).json({ message: err.status ? err.message : "Server error deleting video" });
  }
};

// Get all videos for admin (including unapproved)
const getAllVideosAdmin = async (req, res) => {
  try {
    await catalogueReads.run(req.user.id,async()=>{
      const page=orderedPageInput(req.query,'review'),[rows]=await VideoModel.getAllVideosAdmin(page);
      const {items,pagination}=pageRows(rows,page);requireExplicitPage(req.query,pagination);res.status(200).json({videos:items,pagination});
    });
  } catch (err) {
    require('../utils/safeLogging').logError("Error fetching admin videos:", err);
    contentError(res,err);
  }
};

module.exports = {
  submitCourse,reviewReadiness,
  uploadVideo,
  getVideo,
  listVideosBySubject,
  watchVideo,
  getAllVideos,
  getLearningVideos,
  getAllVideosAdmin,
  getLearnerCourse,
  requireCurrentScholar,
  getScholarVideos,
  approveVideo,
  deleteVideo,
  deleteVideoByScholar
};
