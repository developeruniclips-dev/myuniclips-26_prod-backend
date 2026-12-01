'use strict';
const crypto=require('node:crypto'),L=require('./liveConfiguration');
const MODE='public-commercial-v1',ROLLOUT='public-commercial-v1';
const controls={liveCheckout:'LIVE_CHECKOUT',verification:'VERIFICATION',webhooks:'WEBHOOKS'};
function settings(env){
 // Reuse the pilot's strict production DB/TLS/origin isolation, not its scope/expiry.
 if(env.PAYSTACK_NG_APPROVAL_MODE!==MODE)L.deny('PAYSTACK_COMMERCIAL_CONFIGURATION_REQUIRED');
 const db=L.settings({...env,PAYSTACK_NG_APPROVAL_MODE:L.MODE});
 if(!['enabled','disabled'].includes(env.PAYSTACK_NG_COMMERCIAL_ENABLED||''))L.deny('PAYSTACK_COMMERCIAL_SWITCH_REQUIRED');
 return db;
}
function validate({env={},secret='',webhookSecret='',publicKey,authorization,identity,now=Date.now}={}){
 const db=settings(env),a=L.signed(authorization,publicKey,32768),clock=now();
 const dormant=a.dormantOnly===true;
 // A signed dormant release is not an approval of public commercial terms.
 // No environment switch, database row or process restart can promote it.
 const dormantEnvironment=()=>env.PAYSTACK_NG_COMMERCIAL_ENABLED==='disabled'&&
  ['LIVE_CHECKOUT','VERIFICATION','WEBHOOKS','PAYOUTS','FINANCIAL_OPERATIONS','BANK_DETAILS'].every(k=>env['PAYSTACK_NG_'+k]==='disabled');
 const fingerprint=publicKey?.asymmetricKeyType==='ed25519'?L.hash(publicKey.export({format:'der',type:'spki'})):null;
 if(!fingerprint||!/^sk_live_[A-Za-z0-9]{16,128}$/.test(secret)||!/^whsec_[A-Za-z0-9_-]{16,200}$/.test(webhookSecret)||
   a.kind!=='paystack-ng-commercial-release-v1'||a.version!==1||a.approvalMode!==MODE||a.ownerAuthorized!==true||
   a.authorityFingerprint!==fingerprint||!/^[a-f0-9]{64}$/.test(a.evidenceDigest||'')||
   !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(a.releaseId||'')||
   !Number.isSafeInteger(clock)||!Number.isSafeInteger(a.issuedAt)||a.issuedAt<=0||a.issuedAt>clock||
   Object.hasOwn(a,'pilot')||Object.hasOwn(a,'expiresAt')||Object.hasOwn(a,'writer')||
   !identity||!/^srv-[a-z0-9]+$/.test(identity.service||'')||!/^[a-f0-9]{64}$/.test(identity.source||'')||
   a.service!==identity.service||a.source!==identity.source||
   a.environment!=='live'||a.entity!=='UNICLIPS_NIGERIA_LIMITED'||!(/^[1-9]\d{0,19}$/.test(a.merchantAccount||''))||
   a.credentialDigest!==L.hash(secret)||a.webhookCredentialDigest!==L.hash(webhookSecret)||a.webhookScheme!=='timestamped-v1'||
   a.callbackOrigin!==db.origin||a.feesAbsorbed!==true||a.noAutomaticSplits!==true||
   (Object.hasOwn(a,'dormantOnly')&&typeof a.dormantOnly!=='boolean')||
   (dormant?(a.commercialTermsReviewed!==false||!dormantEnvironment()||
    Object.values(controls).some(k=>a.controls?.[k]!==false)||a.payouts!=null||a.operations!=null):a.commercialTermsReviewed!==true)||a.payoutHoldAccepted!==true||
   !['schemaDigest','metadataDigest'].every(k=>/^[a-f0-9]{64}$/.test(a[k]||''))||
   JSON.stringify(a.database)!==JSON.stringify({host:db.host,port:db.port,name:db.name,user:db.user})||
   Object.values(controls).some(k=>typeof a.controls?.[k]!=='boolean'))L.deny('PAYSTACK_COMMERCIAL_RELEASE_REQUIRED');
 const active=k=>env['PAYSTACK_NG_'+controls[k]]==='enabled'&&a.controls[controls[k]]===true;
 for(const k of Object.keys(controls))if(env['PAYSTACK_NG_'+controls[k]]==='enabled'&&!a.controls[controls[k]])L.deny('PAYSTACK_COMMERCIAL_RELEASE_REQUIRED');
 if(active('liveCheckout')&&(!active('verification')||!active('webhooks')))L.deny('PAYSTACK_COMMERCIAL_SETTLEMENT_REQUIRED');
 const releaseDigest=L.hash(JSON.stringify(authorization)),initial=JSON.stringify({
  mode:env.PAYSTACK_NG_MODE,approval:env.PAYSTACK_NG_APPROVAL_MODE,architecture:env.PAYMENT_ARCHITECTURE,
  secret,webhookSecret,origin:env.FRONTEND_URL,db
 });
 function assertContext(){
  if(dormant&&!dormantEnvironment())L.deny('PAYSTACK_COMMERCIAL_DORMANT');
  const current=settings(env);
  if(JSON.stringify({mode:env.PAYSTACK_NG_MODE,approval:env.PAYSTACK_NG_APPROVAL_MODE,architecture:env.PAYMENT_ARCHITECTURE,
   secret:env.PAYSTACK_NG_SECRET_KEY,webhookSecret:env.PAYSTACK_NG_WEBHOOK_SECRET,origin:env.FRONTEND_URL,db:current})!==initial)
   L.deny('PAYSTACK_COMMERCIAL_CONFIGURATION_CHANGED');
 }
 const payoutContract=a.payouts==null?null:Object.freeze({...a.payouts,policy:a.payouts.policy==null?null:require('../nigeriaPayouts/security').policy(a.payouts.policy)});
 if(payoutContract&&(typeof payoutContract.enabled!=='boolean'||!/^([a-f0-9]{64})$/.test(payoutContract.credentialDigest||'')))L.deny('PAYSTACK_COMMERCIAL_RELEASE_REQUIRED');
 const operationsContract=a.operations==null?null:Object.freeze({...a.operations});
 if(operationsContract&&(typeof operationsContract.enabled!=='boolean'||!Number.isInteger(operationsContract.bankChangeWorkingDays)||operationsContract.bankChangeWorkingDays<2||operationsContract.bankChangeWorkingDays>60||!payoutContract))L.deny('PAYSTACK_COMMERCIAL_RELEASE_REQUIRED');
 const config={operationsContract,dormantOnly:dormant,enabled:true,environment:'live',entity:a.entity,merchantAccount:a.merchantAccount,payoutContract,
  credentialDigest:a.credentialDigest,callbackOrigin:db.origin,webhookScheme:'timestamped-v1',
  schemaDigest:a.schemaDigest,metadataDigest:a.metadataDigest,releaseDigest,rollout:ROLLOUT,
  database:Object.freeze({...a.database}),testCheckout:false,
  liveCheckout:active('liveCheckout'),verification:active('verification'),webhooks:active('webhooks'),
  assertProvisioning(){assertContext();if(dormant)L.deny('PAYSTACK_COMMERCIAL_DORMANT');},
  assert(control){
   assertContext();
   if(dormant)L.deny('PAYSTACK_COMMERCIAL_DORMANT');
   if(env.PAYSTACK_NG_COMMERCIAL_ENABLED!=='enabled')L.deny('PAYSTACK_COMMERCIAL_DISABLED');
   if(control&&!active(control))L.deny('PAYSTACK_CONTROL_DISABLED');
  },
  assertScope(subjectId,scholarId,buyerId){
   for(const v of [subjectId,scholarId,...(buyerId===undefined?[]:[buyerId])])
    if(!Number.isSafeInteger(Number(v))||Number(v)<1)L.deny('PAYSTACK_ORDER_CONTEXT');
  },
  authorizationHeader(){this.assert('verification');return 'Bearer '+secret;},
  signingSecret(){this.assert('webhooks');return webhookSecret;}
 };
 return Object.freeze(config);
}
module.exports={MODE,ROLLOUT,settings,validate};
