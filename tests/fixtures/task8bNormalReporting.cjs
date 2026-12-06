'use strict';
// Test/preview composition only. Never imported by production routes or execution.
// A complete synthetic universe supplies verified payment history, including zero
// transfers. Absence of production rows must never imply this completeness.
const F=require('../../src/legal/financialPolicy'),C=require('../../src/services/nigeriaPayouts/calendar');
function finnish({purchases,transfers,fullyVerifiedSyntheticCensus,calendar,at}){
 if(fullyVerifiedSyntheticCensus!==true)throw Error('SYNTHETIC_CENSUS_VERIFICATION_REQUIRED');
 const ids=new Set(),positions=new Map();
 for(const p of purchases){if(p.currency!=='EUR'||p.verificationState!=='verified'||!Number.isSafeInteger(p.scholarMinor)||p.scholarMinor<0||ids.has(Number(p.id))||!Number.isFinite(new Date(p.created_at).getTime()))throw Error('SYNTHETIC_EARNINGS_VERIFICATION_REQUIRED');ids.add(Number(p.id));positions.set(Number(p.id),{sale:p,paid:0,reserved:0});}
 const seen=new Set();for(const t of transfers){if(!t.verified||!positions.has(t.purchaseId)||!Number.isSafeInteger(t.amountMinor)||t.amountMinor<0||!t.reference||seen.has(t.reference)||!['completed','pending'].includes(t.state))throw Error('SYNTHETIC_PAYMENT_HISTORY_VERIFICATION_REQUIRED');seen.add(t.reference);const position=positions.get(t.purchaseId);if(t.state==='completed')position.paid+=t.amountMinor;else position.reserved+=t.amountMinor;}
 let unpaid=0;for(const p of positions.values()){if(p.paid+p.reserved>p.sale.scholarMinor)throw Error('SYNTHETIC_POSITION_CONFLICT');unpaid+=p.sale.scholarMinor-p.paid;}
 if(!Number.isSafeInteger(unpaid))throw Error('SYNTHETIC_POSITION_CONFLICT');
 const local=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Helsinki',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date(at)).filter(p=>p.type!=='literal').map(p=>[p.type,p.value]));
 const today=`${local.year}-${local.month}-${local.day}`,cal=C.calendar(calendar);let date;
 for(let offset=0;offset<24;offset++){const nominal=new Date(Date.UTC(Number(local.year),Number(local.month)-1+offset,10)).toISOString().slice(0,10),adjusted=cal.workingDate(nominal);if(adjusted>=today){date=adjusted;break;}}
 if(!date)throw Error('SYNTHETIC_CALENDAR_COVERAGE_REQUIRED');
 let estimate=0;for(const p of positions.values()){if(F.finnishSchedule(p.sale.created_at,calendar).bankingDate<=date)estimate+=p.sale.scholarMinor-p.paid-p.reserved;}
 return{unpaidEarningsMinor:unpaid,forecast:{amountMinor:estimate,date,reason:null},scenario:'verified-synthetic-payment-history'};
}
function nigerian({summary,policy,at}){
 // Execute flags stay false in the actual preview service. This pure calculation
 // demonstrates normal eligibility using its verified synthetic census only.
 if(summary.reviewRequired)throw Error('SYNTHETIC_LEDGER_REVIEW_REQUIRED');
 const forecast=require('../../src/services/nigeriaPayouts/readOnlyForecast').forecast({census:summary,policy,at,securityHold:summary.securityHold,bankAvailable:!!summary.destination,disbursementEnabled:true});
 return{...summary,forecast,scenario:'verified-synthetic-eligibility-no-execution'};
}
module.exports={finnish,nigerian};
