'use strict';
const S=require('./security');
function createRuntime({pool,config,env,assertRead}){
 const contract=config.payoutContract;
 if(!contract)return null;
 if(env.PAYSTACK_NG_BANK_DETAILS!=='enabled'||env.PAYSTACK_NG_BANK_MERCHANT!==config.merchantAccount||env.PAYSTACK_NG_BANK_MODE!=='live'||S.hash(env.PAYSTACK_NG_BANK_API_SECRET||'')!==contract.credentialDigest)S.fail('BANK_PROVIDER_CONTEXT',503);
 const original={secret:env.PAYSTACK_NG_BANK_API_SECRET,merchant:env.PAYSTACK_NG_BANK_MERCHANT,mode:env.PAYSTACK_NG_BANK_MODE};
 const read=()=>{config.assertProvisioning();assertRead();if(env.PAYSTACK_NG_BANK_API_SECRET!==original.secret||env.PAYSTACK_NG_BANK_MERCHANT!==original.merchant||env.PAYSTACK_NG_BANK_MODE!==original.mode)S.fail('CONFIGURATION_CHANGED',503);};
 const provider=require('./provider').createProvider({secret:original.secret,merchant:original.merchant,environment:original.mode});
 const protection=require('../scholarBank/security').protection({encryptionKey:env.PAYSTACK_NG_BANK_ENCRYPTION_KEY,fingerprintKey:env.PAYSTACK_NG_BANK_FINGERPRINT_KEY,keyId:env.PAYSTACK_NG_BANK_KEY_ID});
 const bank=require('../scholarBank/runtime').createRuntime({pool,env});
 const service=require('./service').createService({pool,config,policy:contract.policy,provider,protection,assertRead:read,flushNotifications:()=>bank.flush(),
  async assertExecution(db){read();if(!contract.enabled||env.PAYSTACK_NG_PAYOUTS!=='enabled')S.fail('DISABLED',503);
   const [r]=await db.query('SELECT release_digest,enabled FROM paystack_ng_commercial_controls WHERE id=1 FOR SHARE NOWAIT');
   if(r.length!==1||r[0].release_digest!==config.releaseDigest||Number(r[0].enabled)!==1||env.PAYSTACK_NG_COMMERCIAL_ENABLED!=='enabled')S.fail('DISABLED',503);
  }});
 return service;
}
module.exports={createRuntime};
