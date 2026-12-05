'use strict';
// Prospective policy kernel. Historical allocations are never rewritten by this module.
const VERSION='task6-holding-protection-v1';
const fail=code=>{throw Object.assign(Error(code),{code,status:409});};
function amount(n){if(!Number.isSafeInteger(n)||n<0)fail('INVALID_MINOR_AMOUNT');return n;}
function parts(at,zone){const d=new Date(at);if(!Number.isFinite(d.getTime()))fail('INVALID_POLICY_TIME');return Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).formatToParts(d).filter(x=>x.type!=='literal').map(x=>[x.type,Number(x.value)]));}
function wallTime(p,zone){const wanted=Date.UTC(p.year,p.month-1,p.day,p.hour,p.minute,p.second);let candidate=wanted;for(let i=0;i<5;i++){const actual=parts(candidate,zone),delta=wanted-Date.UTC(actual.year,actual.month-1,actual.day,actual.hour,actual.minute,actual.second);if(!delta)return candidate;candidate+=delta;}fail('AMBIGUOUS_HOLDING_BOUNDARY_REVIEW');}
function holdBoundary(paidAt,market){if(!['FI','NG'].includes(market))fail('POLICY_MARKET_REQUIRED');const zone=market==='FI'?'Europe/Helsinki':'Africa/Lagos',p=parts(paidAt,zone),date=new Date(Date.UTC(p.year,p.month-1,p.day+10));return wallTime({...p,year:date.getUTCFullYear(),month:date.getUTCMonth()+1,day:date.getUTCDate()},zone)+new Date(paidAt).getUTCMilliseconds();}
function scholarShare(gross,saleOrdinal){amount(gross);if(!Number.isSafeInteger(saleOrdinal)||saleOrdinal<1)fail('SALE_ORDINAL_REQUIRED');return Number(BigInt(gross)*BigInt(saleOrdinal<=100?70:50)/100n);}
function refundEffect({policyVersion,paidAt,approvedAt,market,grossMinor,scholarMinor,priorGrossMinor=0,priorPreHoldGrossMinor=priorGrossMinor,priorScholarAdjustmentMinor=0,refundMinor,legitimate=true}){
 if(policyVersion!==VERSION)fail('HISTORICAL_POLICY_REVIEW_REQUIRED');
 [grossMinor,scholarMinor,priorGrossMinor,priorPreHoldGrossMinor,priorScholarAdjustmentMinor,refundMinor].forEach(amount);
 if(!grossMinor||scholarMinor>grossMinor||priorGrossMinor+refundMinor>grossMinor||priorScholarAdjustmentMinor>scholarMinor||!legitimate)fail('FINANCIAL_REVIEW_REQUIRED');
 if(!Number.isFinite(new Date(approvedAt).getTime())||new Date(approvedAt)<new Date(paidAt))fail('REFUND_APPROVAL_TIME_REQUIRED');
 const protectedEarnings=new Date(approvedAt).getTime()>=holdBoundary(paidAt,market);
 // Round using cumulative gross for deterministic partial refunds. Only the pre-hold gross cohort is supplied by the ledger.
 const cumulative=Number(BigInt(scholarMinor)*BigInt(priorPreHoldGrossMinor+refundMinor)/BigInt(grossMinor));
 const adjusted=protectedEarnings?0:Math.max(0,cumulative-priorScholarAdjustmentMinor);
 return{scholarAdjustmentMinor:adjusted,platformResponsibilityMinor:refundMinor-adjusted,protectedEarnings,approvalAt:new Date(approvedAt).toISOString(),policyVersion:VERSION};
}
function finnishSchedule(paidAt,calendar){
 const eligible=holdBoundary(paidAt,'FI'),local=parts(eligible,'Europe/Helsinki');
 // Reuse the qualified calendar verifier; holidays must be explicitly sourced and approved.
 const cal=require('../services/nigeriaPayouts/calendar').calendar(calendar);
 for(let offset=0;offset<24;offset++){
  const d=new Date(Date.UTC(local.year,local.month-1+offset,10)),nominal=d.toISOString().slice(0,10),working=cal.workingDate(nominal),[year,month,day]=working.split('-').map(Number);
  const start=wallTime({year,month,day,hour:0,minute:0,second:0},'Europe/Helsinki');
  // A day's approved batch may run once the holding boundary has passed; never promise a midnight transfer.
  const end=wallTime({...parts(start,'Europe/Helsinki'),day:day+1,hour:0,minute:0,second:0},'Europe/Helsinki');
  if(end>eligible)return{nominalDate:nominal,bankingDate:working,notBefore:new Date(Math.max(start,eligible)).toISOString(),timezone:'Europe/Helsinki',minimumMinor:0,calendarDigest:cal.digest};
 }fail('FINNISH_CALENDAR_COVERAGE_REQUIRED');
}
module.exports={VERSION,holdBoundary,scholarShare,refundEffect,finnishSchedule};
