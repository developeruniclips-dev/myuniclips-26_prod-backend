'use strict';
// Owner-approved, allocation-specific reconciliation. This is not a general hold
// override. Refund/dispute/security/reserve checks remain outside this predicate.
const evidence=Object.freeze({settlementId:12451802,receiptSha256:'7f4fba73528e55ca5e7d80420f63d3340a599f1914c29809d9cd338407b41d6e',review:'NOVEMBER-BANK-RECONCILIATION-20261231'});
const original='e3953de6-9b40-4dee-a61f-c8292682f016';
const protectedSource=r=>(r.order_id||r.financialOrderId||r.source_key)===original||Number(r.purchase_id??r.id)===2&&Number(r.subject_id)===3841&&Number(r.scholar_id)===50;
// Called only after the existing order/transaction/allocation/audit proof checks.
function matchesVerifiedReceipt(r){return r?.order_id===original&&Number(r.purchase_id)===2&&Number(r.subject_id)===3841&&Number(r.scholar_id)===50&&String(r.merchant_account)==='2082610'&&r.environment==='live'&&r.entity==='UNICLIPS_NIGERIA_LIMITED'&&r.currency==='NGN'&&Number(r.gross_minor)===150000&&Number(r.scholar_minor)===105000&&String(r.provider_transaction_id)==='6751484983'&&r.reference==='psng-'+original;}
function status(r,verifiedReconciliation=false){const originalSource=protectedSource(r),reconciled=originalSource&&verifiedReconciliation===true;return {protected:originalSource&&!reconciled,manualReleaseRequired:reconciled};}
module.exports={evidence,protectedSource,matchesVerifiedReceipt,status};
