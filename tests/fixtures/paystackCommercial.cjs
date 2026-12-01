'use strict';
const crypto=require('node:crypto'),L=require('../../src/services/paystackNigeria/liveConfiguration');
const C=require('../../src/services/paystackNigeria/commercialConfiguration'),S=require('../../src/services/paystackNigeria/commercialSchema');
function metadata(){
 const m=require('./paystackNigeriaMetadata.cjs').metadata(false),live=require('../../src/services/paystackNigeria/liveSchema');
 for(const [table,keys]of Object.entries(live.unique)){m.tables[table]={engine:'InnoDB'};m.uniqueKeys[table]=structuredClone(keys);}
 m.checks=live.environmentTables.map(table=>({table,clause:"environment='live'",enforced:'YES'}));
 const t='paystack_ng_commercial_controls';m.tables[t]={engine:'InnoDB'};m.uniqueKeys[t]=[['id']];
 for(const [name,type,length]of [['id','tinyint'],['release_digest','char',64],['enabled','tinyint'],['revision','bigint'],['updated_at','datetime']])
  m.columns[t+'.'+name]={type,nullable:false,length};
 m.columns[t+'.release_digest'].collation='ascii_bin';
 for(const clause of ['id=1','enabled IN (0,1)','revision>0'])m.checks.push({table:t,clause,enforced:'YES'});
 return m;
}
function inputs({patch={},envPatch={},meta=metadata(),keys=crypto.generateKeyPairSync('ed25519')}={}){
 const f={time:Date.now(),keys,meta},secret=['sk','live',crypto.randomBytes(24).toString('hex')].join('_'),
 webhookSecret='whsec_'+crypto.randomBytes(24).toString('hex'),identity={service:'srv-commercialfixture',source:'a'.repeat(64)};
 const env={NODE_ENV:'production',PAYSTACK_NG_MODE:'live',PAYSTACK_NG_APPROVAL_MODE:C.MODE,PAYMENT_ARCHITECTURE:'legacy_verified',
  PAYSTACK_NG_COMMERCIAL_ENABLED:'enabled',PAYSTACK_NG_TEST_CHECKOUT:'disabled',PAYSTACK_NG_LIVE_CHECKOUT:'enabled',PAYSTACK_NG_VERIFICATION:'enabled',PAYSTACK_NG_WEBHOOKS:'enabled',
  PAYSTACK_NG_SECRET_KEY:secret,PAYSTACK_NG_WEBHOOK_SECRET:webhookSecret,DB_HOST:'fixture.example.invalid',DB_PORT:'25060',DB_NAME:'commercial_fixture',DB_USER:'fixture_app',
  DB_SSL:'true',DB_SSL_CA:'inert-ca',FRONTEND_URL:'https://ui.example.invalid',ALLOWED_ORIGINS:'https://ui.example.invalid',RENDER_SERVICE_ID:identity.service,
  PAYSTACK_NG_AUTHORITY_PUBLIC_KEY_PEM:keys.publicKey.export({format:'pem',type:'spki'}),
  PAYSTACK_NG_AUTHORITY_PUBLIC_KEY_SHA256:L.hash(keys.publicKey.export({format:'der',type:'spki'})),...envPatch};
 const body={kind:'paystack-ng-commercial-release-v1',version:1,approvalMode:C.MODE,ownerAuthorized:true,
  authorityFingerprint:env.PAYSTACK_NG_AUTHORITY_PUBLIC_KEY_SHA256,evidenceDigest:'e'.repeat(64),releaseId:crypto.randomUUID(),
  issuedAt:f.time,...identity,environment:'live',entity:'UNICLIPS_NIGERIA_LIMITED',merchantAccount:'100043',
  credentialDigest:L.hash(secret),webhookCredentialDigest:L.hash(webhookSecret),webhookScheme:'timestamped-v1',callbackOrigin:env.FRONTEND_URL,
  schemaDigest:S.schemaDigest(),metadataDigest:L.hash(JSON.stringify(meta)),database:{host:env.DB_HOST,port:Number(env.DB_PORT),name:env.DB_NAME,user:env.DB_USER},
  feesAbsorbed:true,noAutomaticSplits:true,commercialTermsReviewed:true,payoutHoldAccepted:true,
  controls:{LIVE_CHECKOUT:true,VERIFICATION:true,WEBHOOKS:true},...patch};
 const sign=body=>{const payload=JSON.stringify(body);return {payload,signature:crypto.sign(null,Buffer.from(payload),keys.privateKey).toString('base64')};};
 const authorization=sign(body);env.PAYSTACK_NG_COMMERCIAL_RELEASE=JSON.stringify(authorization);
 return Object.assign(f,{body,env,identity,authorization,sign,secret,webhookSecret,now:()=>f.time,
  config:()=>require('../../src/services/paystackNigeria/transportConfig').commercialConfiguration({env,secret,webhookSecret,publicKey:keys.publicKey,authorization,identity,now:()=>f.time})});
}
module.exports={inputs,metadata};
