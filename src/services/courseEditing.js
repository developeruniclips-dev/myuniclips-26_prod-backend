'use strict';
// Published media stays in videos until the complete private revision is approved.
// Drafts use the existing course states, lock, revision counter and audit trail.
const {randomUUID}=require('node:crypto');
const {fail,validateMetadata,validateUpload}=require('../utils/courseContent');
function draft(row){
 if(!row?.edit_draft)return null;
 const value=typeof row.edit_draft==='string'?JSON.parse(row.edit_draft):row.edit_draft;
 if(!value||!['CHANGES_REQUESTED','SUBMITTED_FOR_REVIEW'].includes(value.state)||!Array.isArray(value.lessons)||value.lessons.length>12)fail(503,'Course edit draft requires support review');
 return value;
}
function effective(row){const d=draft(row);return d?{...row,state:d.state,feedback:d.feedback,isEditDraft:true,publishedState:row.state}:row;}
function create(videos,reason,actorId){return {state:'CHANGES_REQUESTED',feedback:reason,openedBy:actorId,openedAt:new Date().toISOString(),lessons:videos.map(v=>({...v,approved:0,originalId:Number(v.id)}))};}
async function save(db,offeringId,value){await db.query('UPDATE course_workflows SET edit_draft=?,revision=revision+1 WHERE offering_id=?',[JSON.stringify(value),offeringId]);}
function lesson(value,id){const found=value.lessons.find(v=>String(v.id)===String(id));if(!found)fail(404,'Draft lesson not found');return found;}
function uploadPlan(state,videos,size,replaceId){
 const d=draft(state);
 if(replaceId!==undefined){if(!d)fail(409,'Replacement requires an opened course edit draft');lesson(d,replaceId);validateUpload([],size);return {replaceId:String(replaceId)};}
 validateUpload(videos,size);return {};
}
async function recordUpload(db,{offering,state,scholarId,subjectId,title,description,videoUrl,replaceId}){
 const d=draft(state);if(!d)return false;
 if(replaceId!==undefined){const v=lesson(d,replaceId);Object.assign(v,{title,description,video_url:videoUrl,approved:0});}
 else {validateUpload(d.lessons,1);d.lessons.push({id:'draft-'+randomUUID(),originalId:null,subject_id:subjectId,scholar_user_id:scholarId,title,description,video_url:videoUrl,price:0,is_free:0,approved:0,sequence_index:d.lessons.length+1});}
 await save(db,offering.id,d);return true;
}
async function publish(db,offering,ctx,value){
 const [originals]=await db.query('SELECT * FROM videos WHERE subject_id=? AND scholar_user_id=? AND retired_at IS NULL ORDER BY sequence_index,id',[ctx.subjectId,ctx.scholarId]);
 const originalsById=new Map(originals.map(v=>[Number(v.id),v]));const seen=new Set();
 for(const v of value.lessons){validateMetadata(v);if(v.originalId!==null){if(!originalsById.has(Number(v.originalId))||seen.has(Number(v.originalId)))fail(409,'Published lessons changed; contact support');seen.add(Number(v.originalId));}}
 // Keep removed lesson IDs and their progress/history references; never delete Vimeo assets.
 for(const old of originals)if(!seen.has(Number(old.id)))await db.query('UPDATE videos SET approved=0,retired_at=UTC_TIMESTAMP() WHERE id=? AND subject_id=? AND scholar_user_id=?',[old.id,ctx.subjectId,ctx.scholarId]);
 for(const v of value.lessons){
  if(v.originalId!==null)await db.query('UPDATE videos SET title=?,description=?,video_url=?,sequence_index=?,approved=1 WHERE id=? AND subject_id=? AND scholar_user_id=? AND retired_at IS NULL',[v.title,v.description,v.video_url,v.sequence_index,v.originalId,ctx.subjectId,ctx.scholarId]);
  else await db.query('INSERT INTO videos(scholar_user_id,subject_id,title,description,video_url,price,is_free,sequence_index,approved) VALUES(?,?,?,?,?,0,0,?,1)',[ctx.scholarId,ctx.subjectId,v.title,v.description,v.video_url,v.sequence_index]);
 }
 await db.query('UPDATE course_workflows SET edit_draft=NULL WHERE offering_id=?',[offering.id]);
}
module.exports={draft,effective,create,save,lesson,uploadPlan,recordUpload,publish};
