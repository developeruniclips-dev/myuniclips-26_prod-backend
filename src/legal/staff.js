'use strict';
const {fail}=require('./service');
async function authenticate(req,{proposal=false}={}){return require('../middleware/authAdmission').sharedAuthAdmission.run(()=>require('../services/authLifecycle').lockedSession(req.user,async(db,actor)=>{
 const lifecycle=require('../services/authLifecycle'),roles=await lifecycle.rolesFor(db,actor.id);
 if(!roles.includes('SuperAdmin')&&!(proposal&&roles.includes('Admin')))fail('LEGAL_STAFF_REQUIRED',403);
 const proof=await require('../utils/passwordHasher').verifyPassword(req.body.password,actor.password),security=require('../utils/authSecurity'),factor=security.factorState(actor.two_factor_backup_codes);
 if(!proof.valid||(!proposal&&Number(actor.two_factor_enabled)!==1)||(Number(actor.two_factor_enabled)===1&&!security.consumeFactor(actor,factor,{token:req.body.token,backupCode:req.body.backupCode},Date.now()))){await lifecycle.failedAttempt(db,actor);return{denied:true};}
 await db.query('UPDATE users SET two_factor_backup_codes=? WHERE id=?',[JSON.stringify(factor),actor.id]);return{id:Number(actor.id),roles};
 })).then(actor=>{if(actor.denied)fail('LEGAL_FRESH_FACTOR_REQUIRED',401);return actor;});}
module.exports={authenticate};
