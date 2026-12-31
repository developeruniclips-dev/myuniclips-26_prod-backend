'use strict';
// Reporting only. Reuses approved calendar/holding rules; never releases, reserves,
// proposes or submits a payout. UniClips imposes no minimum; provider limits remain.
const C=require('./calendar'),F=require('../../legal/financialPolicy');
function period(at){const today=C.lagosDate(at),[year,month,date]=today.split('-').map(Number),prefix=today.slice(0,8),last=new Date(Date.UTC(year,month,0)).getUTCDate();return {today,from:prefix+(date<=15?'01':'16'),through:prefix+String(date<=15?15:last)};}
function forecast({census:c,policy,at,securityHold,bankAvailable,disbursementEnabled,schedulingReason}){
 const unavailable=reason=>({amountMinor:null,date:null,reason});
 if(!policy||policy.frequency!=='twice-monthly')return unavailable('SCHEDULE_UNVERIFIED');
 if(c.reviewRequired||securityHold||c.financialHeldMinor>0)return unavailable('RESTRICTED');
 if(c.reservedMinor>0)return unavailable('PENDING_TRANSFER_REVIEW');
 if(!bankAvailable)return unavailable('BANK_REQUIRED');
 if(!disbursementEnabled)return unavailable('PAYOUTS_DISABLED');
 if(schedulingReason)return unavailable('SCHEDULE_UNVERIFIED');
 try{
  const date=C.cycleDate(at,policy,{next:true}),end=Date.parse(C.addDays(date,1)+'T00:00:00+01:00');let amount=0;
  for(const row of c.allocations){
   if(row.financialHold||row.manualRecoveryReleaseRequired)continue;
   if(C.scheduledDate(row.paidAt,policy).eligibleDate>date||F.holdBoundary(row.paidAt,'NG')>=end)continue;
   const n=row.earnedMinor-row.cancelledMinor-row.paidMinor-row.reservedMinor;
   if(!Number.isSafeInteger(n)||n<0)return unavailable('RECONCILIATION_REQUIRED');amount+=n;
  }
  if(!Number.isSafeInteger(amount)||policy.minimumMinor!==0)return unavailable('RECONCILIATION_REQUIRED');
  const providerMinimum=require('./providerLimits').minimumMinor;
  return {amountMinor:amount>=providerMinimum?amount:amount===0?0:null,date,reason:amount>0&&amount<providerMinimum?'PROVIDER_MINIMUM':amount===0?'NO_ELIGIBLE_EARNINGS':null,eligibleBalanceMinor:amount};
 }catch{return unavailable('CALENDAR_UNVERIFIED');}
}
module.exports={period,forecast};
