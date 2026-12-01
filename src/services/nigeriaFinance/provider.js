'use strict';
const S=require('./common');
function createProvider({config,transport=require('../paystackNigeria/provider').createTransport()}){
 const call=async(method,path,body)=>{config.assert('verification');const r=await transport(method,path,config.authorizationHeader(),body);if(r.data?.status!==true)S.fail(method==='GET'?'PROVIDER_READ_UNAVAILABLE':'PROVIDER_OUTCOME_UNCERTAIN',502);return {data:r.data.data,digest:r.digest,meta:r.data.meta};};
 return {
  transaction:reference=>call('GET','/transaction/verify/'+encodeURIComponent(reference)),
  refund:(o,action)=>call('POST','/refund',{transaction:o.reference,amount:Number(action.amount_minor),currency:'NGN',reference:'ucngr_'+action.id,merchant_note:'UNICLIPS '+action.id}),
  fetchRefund:id=>call('GET','/refund/'+S.providerId(id)),
  retryRefund:(id,details)=>call('POST','/refund/retry_with_customer_details/'+S.providerId(id),{refund_account_details:details}),
  refundBanks:async(page=1)=>{const r=await call('GET','/bank?country=nigeria&currency=NGN&perPage=100&page='+S.paging({page}).page);if(!Array.isArray(r.data)||r.data.length>100)S.fail('BANK_PAGE_INVALID');return {...r,data:r.data.filter(b=>b.active===true&&b.currency==='NGN').map(b=>({id:S.providerId(b.id),code:String(b.code),name:b.name}))};},
  resolveRefundAccount:async(code,number)=>{if(!/^\d{3,16}$/.test(code)||!/^\d{10}$/.test(number))S.fail('BANK_INPUT_INVALID',400);return call('GET','/bank/resolve?account_number='+number+'&bank_code='+code);},
  findRefunds:async(o,page=1)=>call('GET','/refund?transaction='+S.providerId(o.providerTransactionId)+'&perPage=50&page='+S.paging({page,limit:50}).page),
  dispute:id=>call('GET','/dispute/'+S.providerId(id)),
  resolveDispute:(id,input)=>call('PUT','/dispute/'+S.providerId(id)+'/resolve',input),
  settlementTransactions:(id,page=1)=>call('GET','/settlement/'+S.providerId(id)+'/transactions?perPage=50&page='+S.paging({page,limit:50}).page),
  settlements:(q={})=>{S.dates(q);const p=S.paging(q),s=new URLSearchParams({perPage:String(p.limit),page:String(p.page),subaccount:'none'});if(q.from)s.set('from',q.from+'T00:00:00+01:00');if(q.through)s.set('to',q.through+'T23:59:59+01:00');return call('GET','/settlement?'+s);},
  balance:()=>call('GET','/balance')
 };
}
function scope(d,o,{transaction=true}={}){
 if(!d||d.domain!==o.environment||String(d.integration)!==o.merchant_account||d.currency!=='NGN')S.fail('PROVIDER_SCOPE');
 if(transaction&&String(typeof d.transaction==='object'?d.transaction?.id:d.transaction)!==String(o.provider_transaction_id))S.fail('PROVIDER_TRANSACTION_MISMATCH');
 return d;
}
module.exports={createProvider,scope};
