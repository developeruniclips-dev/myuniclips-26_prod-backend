'use strict';
const S=require('./common');
function createRuntime({pool,config,env,payouts,payments,assertRead}){
 if(!config.operationsContract)return null;if(!payouts)S.fail('PAYOUT_RUNTIME_REQUIRED',503);
 const protection=require('../scholarBank/security').protection({encryptionKey:env.PAYSTACK_NG_BANK_ENCRYPTION_KEY,fingerprintKey:env.PAYSTACK_NG_BANK_FINGERPRINT_KEY,keyId:env.PAYSTACK_NG_BANK_KEY_ID}),bank=require('../scholarBank/runtime').createRuntime({pool,env});
 const service=require('./service').createService({pool,config,payouts,payments,provider:require('./provider').createProvider({config}),protection,calendar:config.payoutContract?.policy?.calendar,waitWorkingDays:config.operationsContract.bankChangeWorkingDays,assertRead,flushNotifications:()=>bank.flush(),
  async assertExecution(db){assertRead();config.assert('verification');if(!config.operationsContract.enabled||env.PAYSTACK_NG_FINANCIAL_OPERATIONS!=='enabled')S.fail('EXECUTION_DISABLED',503);const [r]=await db.query('SELECT release_digest,enabled FROM paystack_ng_commercial_controls WHERE id=1 FOR SHARE NOWAIT');if(r.length!==1||r[0].release_digest!==config.releaseDigest||Number(r[0].enabled)!==1)S.fail('EXECUTION_DISABLED',503);}
 });return service;
}
module.exports={createRuntime};
