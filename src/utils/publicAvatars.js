'use strict';
// Only a deliberate selection is public. Do not infer consent from historical/default avatar IDs.
async function publicAvatars(pool,rows){const ids=[...new Set(rows.map(r=>Number(r.scholar_user_id)).filter(n=>Number.isSafeInteger(n)&&n>0))];if(!ids.length)return rows;
 let selected;try{[selected]=await pool.query('SELECT id,avatar_id FROM users WHERE id IN (?) AND avatar_selected_at IS NOT NULL',[ids]);}catch(e){if(e.code!=='ER_BAD_FIELD_ERROR')throw e;selected=[];}
 const allowed=new Map(selected.filter(r=>/^avatar_(0[1-9]|10)$/.test(r.avatar_id)).map(r=>[Number(r.id),r.avatar_id]));return rows.map(r=>({...r,scholar_avatar_id:allowed.get(Number(r.scholar_user_id))||null}));
}
module.exports={publicAvatars};
