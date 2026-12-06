'use strict';
const F=require('../../legal/financialPolicy');
const month=value=>new Intl.DateTimeFormat('en-CA',{timeZone:'Africa/Lagos',year:'numeric',month:'2-digit'}).format(new Date(value));
// Read-only projection of existing independently verified positions. No release/transfer or accounting write.
function presentation(rows,at=new Date()){
 const ng=rows.filter(r=>r.currency==='NGN'),courseRows=new Map();let total=0,monthly=0,yearly=0,period=0,holding=0,pending=0,unavailable=false;
 const window=require('./readOnlyForecast').period(at),today=window.today;
 for(const r of ng){
  const valid=r.verificationState==='verified'&&!r.lifecycleUnavailable&&['scholarMinor','cancelledLiabilityMinor','outstandingLiabilityMinor'].every(k=>Number.isSafeInteger(r[k])&&r[k]>=0)&&Number.isFinite(new Date(r.created_at).getTime());
  const key=Number(r.subject_id),c=courseRows.get(key)||{id:key,courseName:r.course_name,currency:'NGN',salesCount:0,revenue:0,scholarEarnings:0,monthlyEarnings:0};c.salesCount++;c.revenue+=Number(r.amount);
  if(!valid){unavailable=true;c.scholarEarnings=null;c.monthlyEarnings=null;c.reconciliationRequired=true;courseRows.set(key,c);continue;}
  const net=r.scholarMinor-r.cancelledLiabilityMinor;if(net<0||r.outstandingLiabilityMinor>net)throw Error('Earnings require reconciliation');
  const current=month(r.created_at)===month(at),immature=new Date(at).getTime()<F.holdBoundary(r.created_at,'NG');
  total+=net;if(current)monthly+=net;const date=require('./calendar').lagosDate(r.created_at);if(date.slice(0,4)===today.slice(0,4))yearly+=net;if(date>=window.from&&date<=window.through)period+=net;if(immature)holding+=r.outstandingLiabilityMinor;else pending+=r.outstandingLiabilityMinor;
  if(!c.reconciliationRequired){c.scholarEarnings+=net/100;if(current)c.monthlyEarnings+=net/100;}courseRows.set(key,c);
 }
 if(![total,monthly,yearly,period,holding,pending].every(Number.isSafeInteger))throw Error('Earnings require reconciliation');
 return {ngLedger:unavailable?null:{currency:'NGN',year:today.slice(0,4),periodFrom:window.from,periodThrough:window.through,thisYearMinor:yearly,currentPeriodMinor:period,carriedForwardMinor:null,carryReason:'THRESHOLD_HISTORY_NOT_RECORDED',totalEarningsMinor:total,thisMonthMinor:monthly,holdingAmountMinor:holding,pendingBalanceMinor:pending,pendingIsAvailable:false},ngSalesByCourse:[...courseRows.values()]};
}
module.exports={presentation};
