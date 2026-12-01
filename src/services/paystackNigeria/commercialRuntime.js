'use strict';
const L=require('./liveConfiguration'),C=require('./commercialConfiguration'),S=require('./commercialSchema');
function writerPolicy({pool,config}){
 return {async assertSafe(db){
  config.assert();
  const [rows]=await (db||pool).query({sql:'SELECT id,release_digest,enabled,revision FROM paystack_ng_commercial_controls WHERE id=1'+(db?' FOR SHARE NOWAIT':''),timeout:5000});
  const r=rows[0];
  if(rows.length!==1||r.release_digest!==config.releaseDigest||Number(r.enabled)!==1||
   !/^[1-9]\d*$/.test(String(r.revision)))L.deny('PAYSTACK_COMMERCIAL_DISABLED');
  return {mode:'legacy_verified',releaseDigest:config.releaseDigest,revision:String(r.revision)};
 }};
}
function historicalResolver(config){return async(db,purchases,scope)=>{
 const H=require('../coursePayments/historicalResolver'),{rows}=await H.auditedFacts(db,scope);
 // Every offering needs a verified baseline, provisioned by the publication workflow.
 if(rows.some(r=>r.environment!=='live'||r.provider==='paystack'&&(r.merchant_account!==config.merchantAccount||r.entity!==config.entity)))
  L.deny('PAYSTACK_COMMERCIAL_HISTORY_REVIEW_REQUIRED');
 return H.resolveHistoricalSales(db,purchases,scope);
};}
function createControl({env,pool,now=Date.now,sourceDigest=require('../../sandbox/isolation').sourceDigest,
 collectMetadata=require('./liveReadiness').metadata,wrapPool=require('./liveReadiness').guardedPool,
 createService=require('./checkoutService').createCheckoutService}={}){
 const db=C.settings(env);
 const publicKey=L.ownerKey(env.PAYSTACK_NG_AUTHORITY_PUBLIC_KEY_PEM,env.PAYSTACK_NG_AUTHORITY_PUBLIC_KEY_SHA256);
 const identity=Object.freeze({service:env.RENDER_SERVICE_ID,source:sourceDigest()});
 let authorization;try{
  const raw=env.PAYSTACK_NG_COMMERCIAL_RELEASE;
  if(typeof raw!=='string'||Buffer.byteLength(raw)>65536)throw Error();
  authorization=JSON.parse(raw);
 }catch{L.deny('PAYSTACK_COMMERCIAL_RELEASE_REQUIRED');}
 const config=require('./transportConfig').commercialConfiguration({env,secret:env.PAYSTACK_NG_SECRET_KEY,
  webhookSecret:env.PAYSTACK_NG_WEBHOOK_SECRET,publicKey,authorization,identity,now});
 if(config.schemaDigest!==S.schemaDigest())L.deny('PAYSTACK_COMMERCIAL_SCHEMA_REQUIRED');
 const guarded=wrapPool({pool,env,settings:C.settings});let service,publication,payouts,finance,initialized=false;
 const writer=writerPolicy({pool:guarded,config}),guard=db=>writer.assertSafe(db);
 return {async initialize(){
  if(initialized)L.deny('PAYSTACK_COMMERCIAL_CONFIGURATION_REQUIRED');
  const metadata=S.requireSchema(await collectMetadata(guarded));
  if(config.payoutContract)require('../nigeriaPayouts/schema').requireSchema(metadata);
  if(config.operationsContract)require('../nigeriaFinance/schema').requireSchema(metadata);
  if(L.hash(JSON.stringify(metadata))!==config.metadataDigest)L.deny('PAYSTACK_COMMERCIAL_SCHEMA_REQUIRED');
  // An off switch must not prevent safe startup or an operator's read-only diagnosis.
  // Every actual payment action checks it; startup performs no writes/provider calls.
  const store=require('./store').createMysqlStore({pool:guarded,schemaMetadata:metadata,commercialEligibility:true,
   resolveHistoricalSales:historicalResolver(config),transactionGuard:guard});
  const transportStore=require('./transportStore').createTransportStore({pool:guarded,config,transactionGuard:guard});
  service=createService({config,pool:guarded,ledgerStore:store,writerPolicy:writer,transportStore});
  publication=require('./publicationEligibility').createPublicationEligibility({config,metadata,store,
   assertConnection:c=>{if(typeof guarded.assertConnection!=='function')L.deny('PAYSTACK_ELIGIBILITY_CONFIGURATION_REQUIRED');return guarded.assertConnection(c);}});
  payouts=require('../nigeriaPayouts/runtime').createRuntime({pool:guarded,config,env,assertRead:()=>{
   if(!initialized)L.deny('PAYSTACK_COMMERCIAL_NOT_READY');
  }});
  finance=require('../nigeriaFinance/runtime').createRuntime({pool:guarded,config,env,payouts,payments:service,assertRead:()=>{config.assertProvisioning();if(!initialized)L.deny('PAYSTACK_COMMERCIAL_NOT_READY');}});
  initialized=true;
 },runtime(){if(!service)L.deny('PAYSTACK_COMMERCIAL_NOT_READY');return service;},
 publication(){if(!publication)L.deny('PAYSTACK_COMMERCIAL_NOT_READY');return publication;},
 payouts(){if(!initialized)L.deny('PAYSTACK_COMMERCIAL_NOT_READY');return payouts;},
 finance(){if(!initialized)L.deny('PAYSTACK_COMMERCIAL_NOT_READY');return finance;},
 identity,releaseDigest:config.releaseDigest,database:db};
}
module.exports={createControl,writerPolicy,historicalResolver};
