'use strict';
const {Router}=require('express');
function createRouter({service,auth,origins,staffGuard}){
 const r=Router();r.use((req,res,next)=>{res.set({'Cache-Control':'no-store','Referrer-Policy':'no-referrer'});if(!['GET','HEAD'].includes(req.method)&&(!origins.includes(req.headers.origin)||!req.is('application/json')))return res.sendStatus(403);next();});r.use(auth);
 const handle=fn=>async(req,res)=>{try{const s=service();if(!s)return res.status(503).json({code:'NG_FINANCE_DISABLED',message:'Nigerian financial operations are unavailable.'});res.json(await fn(s,req));}catch(e){const known=/^(NG_FINANCE_|NG_PAYOUT_|BANK_)/.test(e.code||'');res.status(known?e.status||503:503).json({code:known?e.code:'NG_FINANCE_UNAVAILABLE',message:known?e.message:'Financial operation unavailable. Preserve the original reference and do not retry an uncertain request.'});}};
 r.post('/bank-change/request',handle((s,r)=>s.requestBankChange(r.user,r.body)));
 r.get('/bank-change/support/:id',handle((s,r)=>s.bankChangeStatus(r.user,r.params.id)));
 r.post('/bank-change/report',handle((s,r)=>s.contestBankChange(r.user,r.body)));
 r.use(staffGuard);
 r.get('/inbox',handle((s,r)=>s.inbox(r.user,r.query)));
 r.get('/exceptions',handle((s,r)=>s.exceptions(r.user,r.query)));
 r.get('/cases',handle((s,r)=>s.list(r.user,r.query)));
 r.post('/cases',handle((s,r)=>s.open(r.user,r.body)));
 r.get('/cases/:id',handle((s,r)=>s.detail(r.user,r.params.id,r.query)));
 r.post('/hold',handle((s,r)=>s.placeHold(r.user,r.body)));
 r.post('/review',handle((s,r)=>s.update(r.user,r.body)));
 r.get('/payments',handle((s,r)=>s.paymentSearch(r.user,r.query)));
 r.get('/report',handle((s,r)=>s.report(r.user,r.query)));
 r.get('/statements',handle((s,r)=>s.providerStatements(r.user,r.query)));
 r.post('/funding-readback',handle((s,r)=>s.fundingSnapshot(r.user)));
 r.post('/verify-payment',handle((s,r)=>s.verifyPayment(r.user,r.body)));
 r.get('/refund-banks',handle((s,r)=>s.refundBanks(r.user,r.query)));
 r.post('/refund-retry/prepare',handle((s,r)=>s.prepareRefundRetry(r.user,r.body)));
 r.post('/proposals',handle((s,r)=>s.proposeAction(r.user,r.body)));
 r.post('/import-provider-action',handle((s,r)=>s.importAction(r.user,r.body)));
 r.post('/reconcile-action',handle((s,r)=>s.reconcileAction(r.user,r.body)));
 r.post('/evidence',handle((s,r)=>s.recordEvidence(r.user,r.body)));
 r.post('/notification-retry',handle((s,r)=>s.retryNotification(r.user,r.body.input,r.body.proof)));
 r.post('/reauthenticate',handle((s,r)=>s.reauthenticate(r.user,r.body)));
 for(const [route,method]of [['cancel-proposal','cancelAction'],['restore-access','restoreEntitlement'],['execute','executeAction'],['resolve','resolveCase'],['evidence-confirm','confirmEvidence'],['bank-authorize','authorizeBankChange'],['hold-clear','clearHold'],['transfer-review','reviewTransfer']])r.post('/'+route,handle((s,r)=>s[method](r.user,r.body.input,r.body.proof)));
 return r;
}
function productionRouter(){return createRouter({service:()=>require('../services/paystackNigeria/runtime').financeRuntime(),auth:require('../middleware/auth').authMiddleware,origins:(process.env.ALLOWED_ORIGINS||process.env.FRONTEND_URL||'https://myuniclips.com').split(',').map(s=>s.trim()),staffGuard:require('../middleware/ipWhitelist').strictIPWhitelist});}
module.exports={createRouter,productionRouter};
