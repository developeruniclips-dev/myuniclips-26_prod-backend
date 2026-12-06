'use strict';
// Read-only recognized earnings. A calculated historical share is not evidence
// of recognition, and a Stripe transfer is not evidence of final bank settlement.
function presentation(sales,at=new Date()){
 const local=value=>new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Helsinki',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(value));
 const today=local(at),rows=sales.filter(s=>s.currency==='EUR');let total=0,year=0,month=0,unavailable=false;
 for(const r of rows){
  if(!['authoritative','release_verified'].includes(r.accounting_source)||r.reportingUnavailable||!Number.isSafeInteger(r.scholar_minor)||r.scholar_minor<0||!Number.isFinite(new Date(r.created_at).getTime())){unavailable=true;continue;}
  const date=local(r.created_at);total+=r.scholar_minor;if(date.slice(0,4)===today.slice(0,4))year+=r.scholar_minor;if(date.slice(0,7)===today.slice(0,7))month+=r.scholar_minor;
 }
 if(![total,year,month].every(Number.isSafeInteger))unavailable=true;
 return {currency:'EUR',year:today.slice(0,4),month:today.slice(0,7),totalEarningsMinor:unavailable?null:total,thisYearMinor:unavailable?null:year,thisMonthMinor:unavailable?null:month,unpaidEarningsMinor:null,recognitionReason:unavailable?'HISTORICAL_RECONCILIATION_REQUIRED':null,forecast:{amountMinor:null,date:null,reason:'SETTLEMENT_AND_CALENDAR_VERIFICATION_REQUIRED'}};
}
module.exports={presentation};
