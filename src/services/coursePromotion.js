'use strict';
const {positiveId,fail}=require('../utils/courseContent');
const {publicVisibilitySql}=require('./courseVisibility');
const {readBounded}=require('../utils/readCapacity');
async function promotionCourses(db,scholarId,subjectId){
 const owner=positiveId(scholarId),subject=subjectId===undefined?null:positiveId(subjectId);
 const [rows]=await readBounded(db,`SELECT ss.subject_id AS subjectId,ss.scholar_user_id AS scholarId,
 s.name AS title,uni.name AS university,uni.short_name AS abbreviation,
 CONCAT_WS(' ',u.fname,u.lname) AS scholarName,
 (SELECT first.approved=1 FROM videos first WHERE first.subject_id=ss.subject_id AND first.scholar_user_id=ss.scholar_user_id AND first.retired_at IS NULL ORDER BY first.sequence_index,first.id LIMIT 1) AS firstLessonFree
 FROM scholar_subjects ss JOIN subjects s ON s.id=ss.subject_id
 JOIN universities uni ON uni.id=s.university_id
 JOIN users u ON u.id=ss.scholar_user_id
 JOIN scholar_profile sp ON sp.user_id=ss.scholar_user_id AND sp.approved=1
 JOIN course_workflows cw ON cw.offering_id=ss.id AND cw.state='PUBLISHED'
 WHERE ss.scholar_user_id=? AND ss.approved=1 AND ${publicVisibilitySql('ss')}
 AND NOT EXISTS (SELECT 1 FROM scholar_subjects other WHERE other.scholar_user_id=ss.scholar_user_id AND other.subject_id=ss.subject_id AND other.id<>ss.id)
 AND EXISTS (SELECT 1 FROM user_roles ur JOIN roles r ON r.id=ur.role_id WHERE ur.user_id=ss.scholar_user_id AND r.name='Scholar')
 AND EXISTS (SELECT 1 FROM videos v WHERE v.subject_id=ss.subject_id AND v.scholar_user_id=ss.scholar_user_id AND v.approved=1 AND v.retired_at IS NULL)
 AND (SELECT COUNT(*) FROM videos v WHERE v.subject_id=ss.subject_id AND v.scholar_user_id=ss.scholar_user_id AND v.retired_at IS NULL)<=200
 AND NOT EXISTS (SELECT 1 FROM videos v WHERE v.subject_id=ss.subject_id AND v.scholar_user_id=ss.scholar_user_id AND v.retired_at IS NULL AND (v.sequence_index IS NULL OR v.sequence_index<1 OR (cw.legacy_published<>1 AND v.approved<>1)))
 AND NOT EXISTS (SELECT 1 FROM videos a JOIN videos b ON b.subject_id=a.subject_id AND b.scholar_user_id=a.scholar_user_id AND b.sequence_index=a.sequence_index AND b.id<>a.id AND b.retired_at IS NULL WHERE a.subject_id=ss.subject_id AND a.scholar_user_id=ss.scholar_user_id AND a.retired_at IS NULL)
 ${subject===null?'':'AND ss.subject_id=?'} ORDER BY ss.id`,subject===null?[owner]:[owner,subject]);
 const counts=new Map();for(const r of rows)counts.set(Number(r.subjectId),(counts.get(Number(r.subjectId))||0)+1);
 const result=rows.filter(r=>counts.get(Number(r.subjectId))===1).map(r=>({...r,firstLessonFree:Number(r.firstLessonFree)===1,coursePath:`/course/${r.subjectId}/${r.scholarId}`}));
 if(subject!==null&&result.length!==1)fail(404,'Promotional cards are available only for your approved, published and publicly visible courses.');
 return result;
}
module.exports={promotionCourses};
