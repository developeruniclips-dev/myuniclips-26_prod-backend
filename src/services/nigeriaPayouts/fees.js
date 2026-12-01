'use strict';
const S=require('./security');
// Published Paystack Nigeria transfer bands and separate sender stamp duty,
// reviewed 29 November 2026. A signed operational validity date is mandatory.
function budget(principal,policy,at){
 S.minor(principal);if(policy.frequency!=='twice-monthly')return policy.feeReserveMinor;
 const C=require('./calendar'),date=C.lagosDate(at);
 if(!C.validDate(policy.feesVerifiedThrough)||date>policy.feesVerifiedThrough)S.fail('FEE_SCHEDULE_REVIEW_REQUIRED',503);
 const transferFee=principal<=500000?1000:principal<=5000000?2500:5000,levy=principal>=1000000?5000:0;
 return Math.max(S.minor(policy.feeReserveMinor,true),transferFee+levy);
}
module.exports={budget};
