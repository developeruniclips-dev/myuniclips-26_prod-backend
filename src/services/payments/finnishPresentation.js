'use strict';
// Read-only recognized earnings. A calculated historical share is not evidence
// of recognition, and a Stripe transfer is not evidence of final bank settlement.
function presentation(sales,at=new Date()){
 const local=value=>new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Helsinki',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(value));
 const today=local(at),rows=sales.filter(s=>s.currency==='EUR').sort((a,b)=>new Date(a.created_at)-new Date(b.created_at)||Number(a.id)-Number(b.id));
 const metrics={total:{value:0,unknown:false,calculated:false},year:{value:0,unknown:false,calculated:false},month:{value:0,unknown:false,calculated:false}},ordinals=new Map();
 for(const r of rows){
  const key=Number(r.subject_id),ordinal=(ordinals.get(key)||0)+1;ordinals.set(key,ordinal);
  const validDate=Number.isFinite(new Date(r.created_at).getTime()),date=validDate?local(r.created_at):null;
  const scopes=['total',...(!date||date.slice(0,4)===today.slice(0,4)?['year']:[]),...(!date||date.slice(0,7)===today.slice(0,7)?['month']:[])];
  let amount=null,calculated=false;
  if(!r.reportingUnavailable&&['authoritative','release_verified','audited_verified'].includes(r.accounting_source)&&Number.isSafeInteger(r.scholar_minor)&&r.scholar_minor>=0)amount=r.scholar_minor;
  else if(!r.reportingUnavailable&&r.accounting_source==='legacy_calculated'&&r.amount!=null&&r.amount!==''&&Number.isFinite(Number(r.amount))&&Number(r.amount)>=0){
   const gross=Math.round(Number(r.amount)*100);if(Number.isSafeInteger(gross)){amount=gross*(ordinal<=100?0.7:0.5);calculated=true;}
  }
  for(const scope of scopes){const m=metrics[scope];if(amount===null||!date)m.unknown=true;else{m.value+=amount;m.calculated||=calculated;}}
 }
 const value=scope=>{const m=metrics[scope],n=Math.round(m.value);return m.unknown||!Number.isSafeInteger(n)?null:n;};
 const basis=Object.fromEntries(Object.entries(metrics).map(([k,m])=>[k,value(k)===null?'unavailable':m.calculated?'calculated':'verified']));
 return {currency:'EUR',year:today.slice(0,4),month:today.slice(0,7),totalEarningsMinor:value('total'),thisYearMinor:value('year'),thisMonthMinor:value('month'),earningsBasis:basis,unpaidEarningsMinor:null,recognitionReason:Object.values(basis).includes('unavailable')?'HISTORICAL_RECONCILIATION_REQUIRED':Object.values(basis).includes('calculated')?'CALCULATED_HISTORICAL_EARNINGS':null,forecast:{amountMinor:null,date:null,reason:'SETTLEMENT_AND_CALENDAR_VERIFICATION_REQUIRED'}};
}
module.exports={presentation};
