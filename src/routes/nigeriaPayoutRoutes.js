'use strict';
const {Router}=require('express');
function createRouter({service,auth,origins,staffGuard}){
 const r=Router();
 r.use((req,res,next)=>{res.set({'Cache-Control':'no-store','Referrer-Policy':'no-referrer'});if(!['GET','HEAD'].includes(req.method)&&(!origins.includes(req.headers.origin)||!req.is('application/json')))return res.sendStatus(403);next();});r.use(auth);
 const handle=fn=>async(req,res)=>{try{const s=service();if(!s)return res.status(503).json({code:'NG_PAYOUT_DISABLED',message:'Nigerian payouts are not enabled. Earnings remain recorded.'});res.json(await fn(s,req));}catch(e){const known=e.code?.startsWith('NG_PAYOUT_');res.status(known?e.status||503:503).json({code:known?e.code:'NG_PAYOUT_UNAVAILABLE',message:known?e.message:'Nigerian payout information is unavailable. Do not resubmit an uncertain transfer.'});}};
 r.get('/summary',handle((s,r)=>s.summary(r.user)));
 r.get('/history',handle((s,r)=>s.history(r.user,r.query.before)));
 r.post('/security-report',handle((s,r)=>s.reportSecurity(r.user,r.body)));
 r.use(staffGuard);
 r.get('/staff',handle((s,r)=>s.list(r.user)));
 r.get('/staff/:id',handle((s,r)=>s.summary(r.user,r.params.id)));
 r.post('/reauthenticate',handle((s,r)=>s.reauthenticate(r.user,r.body)));
 r.post('/propose',handle((s,r)=>s.propose(r.user,r.body)));
 for(const [action,method]of [['release','release'],['authorize','authorize'],['execute','execute'],['cancel','cancel'],['bank-receipt','bankReceipt']])r.post('/'+action,handle((s,r)=>s[method](r.user,r.body.input,r.body.proof)));
 r.post('/finalize',handle((s,r)=>s.execute(r.user,r.body.input,r.body.proof,{otp:r.body.otp})));
 r.post('/verify',handle((s,r)=>s.verify(r.user,r.body.payoutId)));
 return r;
}
function productionRouter(){return createRouter({service:()=>require('../services/paystackNigeria/runtime').payoutRuntime(),auth:require('../middleware/auth').authMiddleware,origins:(process.env.ALLOWED_ORIGINS||process.env.FRONTEND_URL||'https://myuniclips.com').split(',').map(s=>s.trim()),staffGuard:require('../middleware/ipWhitelist').strictIPWhitelist});}
module.exports={createRouter,productionRouter};
