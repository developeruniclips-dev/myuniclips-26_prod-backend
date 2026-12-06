'use strict';
const S=require('./security'),{decode}=require('../paystackNigeria/transportJson');
function createProvider({secret,merchant,environment,fetchImpl=fetch}){
 if(environment!=='live'||!/^sk_live_[A-Za-z0-9]{16,128}$/.test(secret||'')||!/^\d{1,20}$/.test(merchant||''))S.fail('PROVIDER_CONFIGURATION',503);
 async function request(route,method='GET',body){
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),10000);
  try{
   const r=await fetchImpl('https://api.paystack.co'+route,{method,headers:{Authorization:'Bearer '+secret,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined,signal:controller.signal,redirect:'error'});
   const chunks=[];let size=0;const reader=r.body?.getReader();
   if(reader){try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>262144){await reader.cancel();throw Error();}chunks.push(Buffer.from(value));}}finally{reader.releaseLock();}}
   else{const b=Buffer.from(await r.text());if(b.length>262144)throw Error();chunks.push(b);}
   const bytes=Buffer.concat(chunks),v=decode(bytes);if(!r.ok||v.status!==true)throw Error();return {data:v.data,digest:S.hash(bytes.toString('utf8'))};
  }catch{S.fail(method==='POST'?'PROVIDER_OUTCOME_UNCERTAIN':'PROVIDER_READ_UNAVAILABLE',502);}finally{clearTimeout(timer);}
 }
 function recipient(d,snapshot){
  if(!d||d.recipient_code!==snapshot.recipient_code||d.domain!==environment||String(d.integration)!==merchant||d.currency!=='NGN'||d.type!=='nuban'||d.active!==true||d.is_deleted===true||String(d.details?.bank_code)!==snapshot.bank_code||!/^\d{10}$/.test(d.details?.account_number||'')||d.details.account_number.slice(-4)!==snapshot.account_last4)S.fail('RECIPIENT_MISMATCH');
  return d;
 }
 return {
  async balance(){const {data}=await request('/balance');if(!Array.isArray(data))S.fail('FUNDING_UNVERIFIED');const ng=data.filter(d=>d.currency==='NGN');if(ng.length!==1)S.fail('FUNDING_UNVERIFIED');return S.minor(ng[0].balance,true);},
  async recipient(snapshot){return recipient((await request('/transferrecipient/'+encodeURIComponent(snapshot.recipient_code))).data,snapshot);},
  async submit(p){require('./providerLimits').assertTransfer(Number(p.amount_minor));return request('/transfer','POST',{source:'balance',amount:S.minor(p.amount_minor),currency:'NGN',recipient:p.recipient_code,reference:p.reference,reason:'UniClips Scholar payout '+p.id});},
  async finalize(p,otp){if(!/^\d{6,10}$/.test(otp||''))S.fail('OTP_INVALID',400);return request('/transfer/finalize_transfer','POST',{transfer_code:p.transfer_code,otp});},
  async verify(reference){if(!/^ucng_[a-f0-9]{32}$/.test(reference))S.fail('REFERENCE_INVALID',400);return request('/transfer/verify/'+encodeURIComponent(reference));}
 };
}
function transferMatches(d,p){
 const r=d?.recipient;
 if(!d||d.reference!==p.reference||d.currency!=='NGN'||d.domain!==p.environment||String(d.integration)!==p.merchant||S.minor(d.amount)!==Number(p.amount_minor)||d.source!=='balance'||!r||r.recipient_code!==p.recipient_code||String(r.integration)!==p.merchant||r.domain!==p.environment||r.currency!=='NGN'||r.type!=='nuban'||typeof d.transfer_code!=='string'||!/^TRF_[A-Za-z0-9]{5,90}$/.test(d.transfer_code)||p.transfer_code&&p.transfer_code!==d.transfer_code)S.fail('TRANSFER_MISMATCH');
 if(!['pending','success','failed','reversed','otp','received','queued','processing','abandoned','rejected','blocked'].includes(d.status))S.fail('TRANSFER_STATE_UNVERIFIED');
 return {state:d.status==='success'?'success':d.status==='reversed'?'reversed':['failed','abandoned','rejected'].includes(d.status)?'failed':d.status==='otp'?'otp':'pending',code:d.transfer_code,fee:d.fee_charged==null?null:S.minor(d.fee_charged,true)};
}
module.exports={createProvider,transferMatches};
