'use strict';
// One current writer per learner/lesson. A stale tab cannot move the resume point.
const crypto=require('node:crypto');
const statements=[`ALTER TABLE video_progress
 ADD COLUMN revision BIGINT UNSIGNED NOT NULL DEFAULT 0,
 ADD COLUMN writer_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
 ADD COLUMN writer_epoch BIGINT UNSIGNED NOT NULL DEFAULT 0,
 ADD COLUMN writer_sequence BIGINT UNSIGNED NOT NULL DEFAULT 0,
 ADD COLUMN payload_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL`];
const fail=(status,code)=>{throw Object.assign(new Error(code),{status,code});};
const integer=(n,min=0)=>Number.isSafeInteger(n)&&n>=min;
const uuid=s=>typeof s==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(s);
function view(r={}){return {progressSeconds:Number(r.progress_seconds||0),watched:!!r.watched,revision:Number(r.revision||0),writerId:r.writer_id||null,writerEpoch:Number(r.writer_epoch||0),sequence:Number(r.writer_sequence||0)};}
function createProgress(pool){
 async function read(userId,videoId){const [[r]]=await pool.query('SELECT * FROM video_progress WHERE user_id=? AND video_id=?',[userId,videoId]);return view(r);}
 async function claim(userId,b){
  if(!uuid(b.writerId)||!integer(b.baseRevision))fail(400,'PROGRESS_SESSION_INVALID');
  const c=await pool.getConnection();try{await c.beginTransaction();
   await c.query('INSERT IGNORE INTO video_progress(user_id,video_id) VALUES(?,?)',[userId,b.videoId]);
   const [[r]]=await c.query('SELECT * FROM video_progress WHERE user_id=? AND video_id=? FOR UPDATE',[userId,b.videoId]);
   if(r.writer_id!==b.writerId){if(Number(r.revision)!==b.baseRevision)fail(409,'PROGRESS_CHANGED');
    await c.query('UPDATE video_progress SET writer_id=?,writer_epoch=writer_epoch+1,writer_sequence=0,payload_hash=NULL,revision=revision+1 WHERE user_id=? AND video_id=?',[b.writerId,userId,b.videoId]);}
   const [[result]]=await c.query('SELECT * FROM video_progress WHERE user_id=? AND video_id=?',[userId,b.videoId]);await c.commit();return view(result);
  }catch(e){await c.rollback();throw e;}finally{c.release();}
 }
 async function save(userId,b){
  if(!uuid(b.writerId)||!integer(b.writerEpoch,1)||!integer(b.sequence,1)||!integer(b.progressSeconds)||b.progressSeconds>86400||typeof b.ended!=='boolean')fail(400,'PROGRESS_UPDATE_REQUIRED');
  if(b.ended&&(!integer(b.durationSeconds,1)||b.durationSeconds>86400||b.progressSeconds<b.durationSeconds-2||b.progressSeconds>b.durationSeconds+2))fail(400,'PROGRESS_END_INVALID');
  const hash=crypto.createHash('sha256').update(JSON.stringify([b.progressSeconds,b.ended,b.durationSeconds||null])).digest('hex');
  const [u]=await pool.query(`UPDATE video_progress SET progress_seconds=?,watched=IF(?,TRUE,watched),watched_at=CURRENT_TIMESTAMP,writer_sequence=?,payload_hash=?,revision=revision+1 WHERE user_id=? AND video_id=? AND writer_id=? AND writer_epoch=? AND writer_sequence<?`,[b.progressSeconds,b.ended,b.sequence,hash,userId,b.videoId,b.writerId,b.writerEpoch,b.sequence]);
  const [[r]]=await pool.query('SELECT * FROM video_progress WHERE user_id=? AND video_id=?',[userId,b.videoId]);
  if(!r||r.writer_id!==b.writerId||Number(r.writer_epoch)!==b.writerEpoch)fail(409,'PROGRESS_WRITER_CHANGED');
  if(!u.affectedRows&&Number(r.writer_sequence)===b.sequence&&r.payload_hash!==hash)fail(409,'PROGRESS_SEQUENCE_REUSED');
  return {...view(r),success:true,stale:Number(r.writer_sequence)>b.sequence};
 }
 return {read,claim,save};
}
const indexes=['CREATE INDEX idx_video_course_sequence ON videos(subject_id,scholar_user_id,sequence_index,id)'];
module.exports={createProgress,statements,indexes,view};
