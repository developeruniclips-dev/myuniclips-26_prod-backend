'use strict';
exports.paystackWebhook=async(req,res)=>{
 try{
  // Routing examines bounded JSON only. The selected handler authenticates the original raw bytes before any write.
  const envelope=require('../services/paystackNigeria/transportJson').decode(req.body);
  if(typeof envelope?.event==='string'&&/^(refund\.|charge\.dispute\.)/.test(envelope.event)&&require('../services/paystackNigeria/runtime').financeRuntime()){
   await require('../services/paystackNigeria/runtime').financeRuntime().webhook(req.body,req.headers);
  }else if(typeof envelope?.event==='string'&&envelope.event.startsWith('transfer.')){
   const payouts=require('../services/paystackNigeria/runtime').payoutRuntime();if(!payouts)return res.status(503).json({code:'NG_PAYOUT_DISABLED'});await payouts.webhook(req.body,req.headers);
  }else{const runtime=require('../services/paystackNigeria/runtime').paymentRuntime();if(!runtime.enabled)return res.status(503).json({code:'PAYSTACK_DISABLED'});await runtime.webhook(req.body,req.headers);}
  return res.sendStatus(200);
 }
 catch(e){return res.status([400,401].includes(e.status)?e.status:503).json({code:[400,401].includes(e.status)?e.code:'PAYSTACK_WEBHOOK_UNAVAILABLE'});}
};
