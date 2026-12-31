'use strict';
const S=require('./security');
const day=86400000;
function validDate(s){return typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s+'T00:00:00Z'))&&new Date(s+'T00:00:00Z').toISOString().slice(0,10)===s;}
const addDays=(s,n)=>new Date(Date.parse(s+'T00:00:00Z')+n*day).toISOString().slice(0,10);
function lagosDate(value){const d=new Date(value);if(!Number.isFinite(d.getTime()))S.fail('DATE_INVALID');return new Intl.DateTimeFormat('en-CA',{timeZone:'Africa/Lagos',year:'numeric',month:'2-digit',day:'2-digit'}).format(d);}
function calendar(raw){
 if(!raw||typeof raw.version!=='string'||!raw.version||!validDate(raw.coverageFrom)||!validDate(raw.coverageThrough)||raw.coverageFrom>raw.coverageThrough||!Array.isArray(raw.holidays)||raw.holidays.length>1000||typeof raw.approvalReference!=='string'||raw.approvalReference.length<8)S.fail('CALENDAR_UNVERIFIED',503);
 const holidays=new Set();for(const h of raw.holidays){if(!validDate(h.date)||h.date<raw.coverageFrom||h.date>raw.coverageThrough||typeof h.name!=='string'||!h.name||typeof h.source!=='string'||!/^https:\/\//.test(h.source)||holidays.has(h.date))S.fail('CALENDAR_UNVERIFIED',503);holidays.add(h.date);}
 const covered=date=>{if(!validDate(date)||date<raw.coverageFrom||date>raw.coverageThrough)S.fail('CALENDAR_COVERAGE_REQUIRED',503);};
 return {version:raw.version,digest:S.hash(raw),coverageThrough:raw.coverageThrough,
  workingDate(date){for(let i=0;i<370;i++){covered(date);const weekday=new Date(date+'T00:00:00Z').getUTCDay();if(weekday!==0&&weekday!==6&&!holidays.has(date))return date;date=addDays(date,1);}S.fail('CALENDAR_UNVERIFIED',503);},covered};
}
const fixedPolicy=p=>p?.scheduleMode==='fixed-calendar-days-v1';
const fixedActive=(p,at)=>fixedPolicy(p)&&lagosDate(at)>=p.scheduleEffectiveFrom;
function assertExecutionDay(at,p){if(!fixedActive(p,at)){const date=lagosDate(at);if(calendar(p.calendar).workingDate(date)!==date)S.fail('NOT_A_WORKING_DAY');}}
function scheduledDate(paidAt,policy){
 const sale=lagosDate(paidAt),[year,month,date]=sale.split('-').map(Number),cal=calendar(policy.calendar);
 const nominal=date<=15?`${year}-${String(month).padStart(2,'0')}-25`:new Date(Date.UTC(year,month,10)).toISOString().slice(0,10);
 const heldThrough=addDays(sale,policy.holdDays),effective=nominal>heldThrough?nominal:heldThrough;
 return {saleDate:sale,nominalDate:nominal,eligibleDate:fixedPolicy(policy)&&effective>=policy.scheduleEffectiveFrom?effective:cal.workingDate(effective),calendarDigest:cal.digest};
}
function cycleDate(asOf,policy,{next=false}={}){
 const today=lagosDate(asOf),[year,month]=today.split('-').map(Number),cal=calendar(policy.calendar),dates=[];
 if(fixedActive(policy,asOf)){for(let offset=-1;offset<=1;offset++)for(const d of [10,25]){const n=new Date(Date.UTC(year,month-1+offset,d)).toISOString().slice(0,10);dates.push(n>=policy.scheduleEffectiveFrom?n:cal.workingDate(n));}const eligible=dates.filter(d=>next?d>=today:d<=today).sort();return next?eligible[0]:eligible.at(-1);}
 for(let offset=-2;offset<=2;offset++)for(const d of [10,25]){const nominal=new Date(Date.UTC(year,month-1+offset,d)).toISOString().slice(0,10);if(nominal<policy.calendar.coverageFrom||nominal>policy.calendar.coverageThrough)continue;try{dates.push(cal.workingDate(nominal));}catch(e){if(e.code!=='NG_PAYOUT_CALENDAR_COVERAGE_REQUIRED')throw e;}}
 const eligible=dates.filter(d=>next?d>=today:d<=today).sort();if(!eligible.length)S.fail('CALENDAR_COVERAGE_REQUIRED',503);cal.covered(today);return next?eligible[0]:eligible.at(-1);
}
// Identify the nominal cycle of an immutable historical adjusted instruction.
function instructionCycle(date,p){if(!validDate(date))S.fail('DATE_INVALID');if(fixedActive(p,date+'T12:00:00Z'))return date;const [y,m]=date.split('-').map(Number),cal=calendar(p.calendar);for(let offset=-1;offset<=0;offset++)for(const d of [10,25]){const n=new Date(Date.UTC(y,m-1+offset,d)).toISOString().slice(0,10);try{if(cal.workingDate(n)===date)return n;}catch(e){if(e.code!=='NG_PAYOUT_CALENDAR_COVERAGE_REQUIRED')throw e;}}S.fail('CALENDAR_UNVERIFIED',503);}
module.exports={validDate,addDays,lagosDate,calendar,scheduledDate,cycleDate,fixedPolicy,fixedActive,assertExecutionDay,instructionCycle};
