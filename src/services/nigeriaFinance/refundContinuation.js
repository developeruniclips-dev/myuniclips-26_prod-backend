'use strict';
const S=require('./common');
function install({api,provider,protection}){
 const {tx,now,one,audit,getCase,order}=api._internal;
 async function refundBanks(claims,q={}){await tx(d=>S.actor(d,claims,['Admin','SuperAdmin']));const r=await provider.refundBanks(q.page||1);return {banks:r.data,page:Number(q.page||1),nextPageMayExist:r.data.length===100};}
 async function prepareRefundRetry(claims,input){
  const original=await tx(async d=>{await S.actor(d,claims,['Admin','SuperAdmin']);const x=await one(d,"SELECT * FROM ng_finance_actions WHERE id=? AND kind='refund'",[S.uuid(input.actionId)]);if(!x||x.state!=='needs-attention'||!x.provider_id)S.fail('NEEDS_ATTENTION_REQUIRED');return x;});
  const banks=await provider.refundBanks(input.bankPage||1),bank=banks.data.find(b=>b.code===input.bankCode&&String(b.id)===String(input.bankId));if(!bank)S.fail('BANK_SELECTION_INVALID',400);
  const resolved=await provider.resolveRefundAccount(bank.code,input.accountNumber);if(resolved.data?.account_number!==input.accountNumber||typeof resolved.data?.account_name!=='string'||resolved.data.account_name.length<2||resolved.data.account_name.length>200)S.fail('BANK_RESOLUTION_MISMATCH');
  const id=S.uuid(input.requestKey),expires=new Date(now().getTime()+600000);
  return tx(async d=>{const a=await S.actor(d,claims,['Admin','SuperAdmin']),c=await getCase(d,original.case_id,true),o=await order(d,c.order_id);S.protect(o);if(a.id===o.buyer_id||a.id===o.scholar_id)S.fail('SELF_AUTHORIZATION',403);S.text(input.customerInstructionReference,200);S.text(input.reason);
   const old=await one(d,'SELECT * FROM ng_finance_actions WHERE kind=? AND provider_id=?',['refund-retry',original.provider_id]);if(old)S.fail('EXISTING_REFUND_CONTINUATION');
   const plan={parentId:original.id,providerId:original.provider_id,customerInstructionReference:input.customerInstructionReference,reason:input.reason,bankName:bank.name,accountLast4:input.accountNumber.slice(-4),resolvedName:require('../scholarBank/security').maskedName(resolved.data.account_name)};
   await d.query("INSERT INTO ng_finance_actions(id,case_id,kind,proposed_by,amount_minor,provider_id,input,created_at,updated_at) VALUES(?,?,'refund-retry',?,?,?,?,?,?)",[id,c.id,a.id,original.amount_minor,original.provider_id,JSON.stringify(plan),now(),now()]);await d.query('INSERT INTO ng_finance_sensitive(action_id,cipher,expires_at) VALUES(?,?,?)',[id,protection.encrypt({currency:'NGN',bank_id:String(bank.id),account_number:input.accountNumber},'refund:'+id),expires]);await audit(d,c,a,'refund_continuation_prepared',original.state,'proposed','Customer instructions and bank resolution retained for privileged review',{actionId:id,parentId:original.id,bankName:bank.name,accountLast4:plan.accountLast4,customerInstructionReference:plan.customerInstructionReference});return {actionId:id,resolvedAccountName:resolved.data.account_name,accountLast4:plan.accountLast4,bankName:bank.name,expiresAt:expires,disbursed:false};
  });
 }
 return {refundBanks,prepareRefundRetry};
}
module.exports={install};
