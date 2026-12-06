'use strict';
const test=require('node:test'),a=require('node:assert/strict'),crypto=require('node:crypto');
const S=require('../src/services/nigeriaPayouts/security'),P=require('../src/services/nigeriaPayouts/provider'),F=require('./fixtures/paystackCommercial.cjs');
test('payout business policy has no defaults and absent policy cannot imply approval',()=>{
 a.equal(S.policy(null),null);for(const p of [{},{ownerApproved:true},{ownerApproved:true,frequency:'automatic'}, {ownerApproved:true,frequency:'manual',feeBearer:'scholar',holdDays:0,minimumMinor:0,feeReserveMinor:0,approvalReference:'synthetic-reference'}])a.throws(()=>S.policy(p),{code:'NG_PAYOUT_POLICY_UNAPPROVED'});
});
test('payout adapter scopes HTTPS requests, avoids redirects/retries and preserves exact server transfer identity',async()=>{
 const secret=['sk','live',crypto.randomBytes(24).toString('hex')].join('_'),calls=[];
 const provider=P.createProvider({secret,merchant:'100043',environment:'live',fetchImpl:async(url,o)=>{calls.push({url,...o});return {ok:true,text:async()=>JSON.stringify({status:true,data:url.endsWith('/balance')?[{currency:'NGN',balance:501000}]:{status:'pending'}})};}});
 a.equal(await provider.balance(),501000);const p={id:crypto.randomUUID(),amount_minor:50000,recipient_code:'RCP_synthetic',reference:'ucng_'+'a'.repeat(32)};await provider.submit(p);a.equal(calls.length,2);a.equal(calls[1].url,'https://api.paystack.co/transfer');a.equal(calls[1].redirect,'error');a.equal(JSON.parse(calls[1].body).amount,50000);a.equal(JSON.parse(calls[1].body).currency,'NGN');a.equal(JSON.parse(calls[1].body).source,'balance');a.equal(JSON.parse(calls[1].body).reference,p.reference);
});
test('adapter fails closed for malformed, oversized, unsafe and rejected funding/transfer replies',async()=>{
 const secret=['sk','live',crypto.randomBytes(24).toString('hex')].join('_');
 for(const raw of ['{}','{"status":true,"status":false}', 'x'.repeat(262145),JSON.stringify({status:true,data:[{currency:'NGN',balance:-1}]}),JSON.stringify({status:true,data:[{currency:'EUR',balance:100}]})]){
  const p=P.createProvider({secret,merchant:'100043',environment:'live',fetchImpl:async()=>({ok:true,text:async()=>raw})});await a.rejects(p.balance());
 }
 let calls=0;const p=P.createProvider({secret,merchant:'100043',environment:'live',fetchImpl:async()=>{calls++;throw Error('Synthetic timeout');}});await a.rejects(p.submit({amount_minor:5000}),{code:'NG_PAYOUT_PROVIDER_OUTCOME_UNCERTAIN'});a.equal(calls,1);
});
test('independent verification rejects wrong merchant, environment, recipient, currency and amount',()=>{
 const p={reference:'ucng_'+'b'.repeat(32),merchant:'100043',environment:'live',amount_minor:50000,recipient_code:'RCP_fixture'},r={reference:p.reference,integration:100043,domain:'live',amount:50000,currency:'NGN',source:'balance',recipient:{recipient_code:p.recipient_code,integration:100043,domain:'live',currency:'NGN',type:'nuban'},status:'success',transfer_code:'TRF_synthetic'};
 a.equal(P.transferMatches(r,p).state,'success');for(const c of [{amount:49999},{currency:'EUR'},{integration:1},{domain:'test'},{reference:'other'},{source:'card'},{recipient:{}},{status:'unexpected'}])a.throws(()=>P.transferMatches({...r,...c},p));
});
test('payout contract is signed as part of one cumulative release and cannot be enabled by an environment flag alone',()=>{
 const f=F.inputs({envPatch:{PAYSTACK_NG_PAYOUTS:'enabled'}});a.equal(f.config().payoutContract,null);
 a.throws(()=>F.inputs({patch:{payouts:{enabled:true,credentialDigest:'a'.repeat(64),policy:{ownerApproved:false}}}}).config());
 const g=F.inputs({patch:{payouts:{enabled:false,credentialDigest:'a'.repeat(64),policy:null}}});a.equal(g.config().payoutContract.enabled,false);a.equal(g.config().payoutContract.policy,null);
});
const C=require('../src/services/nigeriaPayouts/calendar');
const syntheticCalendar={version:'synthetic-2026-2029',approvalReference:'SYNTHETIC-CALENDAR-ONLY',coverageFrom:'2026-01-01',coverageThrough:'2029-12-31',holidays:[{date:'2026-12-25',name:'Synthetic holiday',source:'https://fmino.gov.ng/synthetic-test-only'},{date:'2026-12-28',name:'Synthetic substitute holiday',source:'https://fmino.gov.ng/synthetic-test-only'},{date:'2027-01-11',name:'Synthetic holiday',source:'https://fmino.gov.ng/synthetic-test-only'}]};
test('Lagos calendar dates, half-month cycles, ten days, holidays/weekends and year boundaries are exact',()=>{
 const p={holdDays:10,calendar:syntheticCalendar};
 a.equal(C.lagosDate('2026-11-15T23:30:00Z'),'2026-11-16');
 a.equal(C.scheduledDate('2026-11-15T10:00:00Z',p).eligibleDate,'2026-11-25');
 a.equal(C.scheduledDate('2026-11-16T10:00:00Z',p).eligibleDate,'2026-12-10');
 a.equal(C.scheduledDate('2026-12-01T10:00:00Z',p).eligibleDate,'2026-12-29');
 a.equal(C.scheduledDate('2026-12-31T10:00:00Z',p).eligibleDate,'2027-01-12');
 a.equal(C.addDays('2028-02-20',10),'2028-03-01');a.equal(C.addDays('2027-02-20',10),'2027-03-02');
 for(const sale of ['2026-01-31','2026-02-28','2028-02-29','2028-03-31']){const r=C.scheduledDate(sale+'T10:00:00Z',p);a.equal(r.nominalDate,C.addDays(sale,1).slice(0,7)+'-10');a(Date.parse(r.eligibleDate)-Date.parse(sale)>=10*86400000);}
 a.equal(C.cycleDate('2026-12-26T10:00:00Z',p,{next:true}),'2026-12-29');
});
test('uncovered, malformed or duplicate holiday dates never default to a working day',()=>{
 const p={holdDays:10,calendar:syntheticCalendar};a.throws(()=>C.scheduledDate('2029-12-31T10:00:00Z',p),{code:'NG_PAYOUT_CALENDAR_COVERAGE_REQUIRED'});
 a.throws(()=>C.calendar({...syntheticCalendar,holidays:[...syntheticCalendar.holidays,syntheticCalendar.holidays[0]]}));a.equal(C.validDate('2027-02-29'),false);a.equal(C.validDate('2028-02-29'),true);
});
test('transfer funding covers principal separately from published fee and sender levy bands',()=>{
 const {budget}=require('../src/services/nigeriaPayouts/fees'),p={frequency:'twice-monthly',feeReserveMinor:0,feesVerifiedThrough:'2026-12-31'};
 for(const [principal,expected]of [[300000,1000],[500000,1000],[500001,2500],[999999,2500],[1000000,7500],[1050000,7500],[5000001,10000]])a.equal(budget(principal,p,'2026-11-29T12:00:00Z'),expected);
 a.throws(()=>budget(300000,p,'2027-01-01T12:00:00Z'),{code:'NG_PAYOUT_FEE_SCHEDULE_REVIEW_REQUIRED'});
});
test('every half-month boundary across February, leap years and 31-day months retains the correct nominal cycle',()=>{
 const p={holdDays:10,calendar:syntheticCalendar};for(const year of [2026,2027,2028])for(let month=1;month<=12;month++){
  const prefix=`${year}-${String(month).padStart(2,'0')}-`,last=new Date(Date.UTC(year,month,0)).getUTCDate();
  for(const date of [1,15,16,last]){const r=C.scheduledDate(prefix+String(date).padStart(2,'0')+'T10:00:00Z',p),expected=date<=15?prefix+'25':new Date(Date.UTC(year,month,10)).toISOString().slice(0,10);a.equal(r.nominalDate,expected);a(r.eligibleDate>=C.addDays(r.saleDate,10));}
 }
});
