'use strict';
const test=require('node:test'),a=require('node:assert/strict'),crypto=require('node:crypto'),F=require('./fixtures/paystackCommercial.cjs'),R=require('../src/services/paystackNigeria/commercialRuntime');
const envOff={PAYSTACK_NG_COMMERCIAL_ENABLED:'disabled',...Object.fromEntries(['LIVE_CHECKOUT','VERIFICATION','WEBHOOKS','PAYOUTS','FINANCIAL_OPERATIONS','BANK_DETAILS'].map(k=>['PAYSTACK_NG_'+k,'disabled']))};
const patch={dormantOnly:true,commercialTermsReviewed:false,controls:{LIVE_CHECKOUT:false,VERIFICATION:false,WEBHOOKS:false},payouts:null,operations:null};
const dormant=(p={},e={})=>F.inputs({patch:{...patch,...p},envPatch:{...envOff,...e}});
test('explicit signed dormant release truthfully accepts unreviewed terms but admits no commercial action',async()=>{
 const f=dormant(),c=f.config();a.equal(c.dormantOnly,true);a.equal(c.payoutContract,null);a.equal(c.operationsContract,null);
 for(const action of ['liveCheckout','verification','webhooks',undefined])a.throws(()=>c.assert(action),{code:'PAYSTACK_COMMERCIAL_DORMANT'});
 a.throws(()=>c.assertProvisioning(),{code:'PAYSTACK_COMMERCIAL_DORMANT'});a.throws(()=>c.authorizationHeader());a.throws(()=>c.signingSecret());
 let queries=0;await a.rejects(R.writerPolicy({config:c,pool:{query(){queries++;throw Error();}}}).assertSafe(),{code:'PAYSTACK_COMMERCIAL_DORMANT'});a.equal(queries,0);
});
test('unreviewed terms require signed boolean dormant marker and every execution control disabled',()=>{
 for(const p of [{dormantOnly:undefined},{dormantOnly:false},{dormantOnly:'true'},{commercialTermsReviewed:true},{commercialTermsReviewed:undefined},{payouts:{enabled:false}},{operations:{enabled:false}},...['LIVE_CHECKOUT','VERIFICATION','WEBHOOKS'].map(k=>({controls:{...patch.controls,[k]:true}}))])a.throws(()=>dormant(p).config());
 for(const k of Object.keys(envOff))a.throws(()=>dormant({}, {[k]:'enabled'}).config());
 a.throws(()=>F.inputs({patch:{commercialTermsReviewed:false}}).config());
});
test('environment changes or database enablement cannot promote an installed dormant signature',async()=>{
 for(const k of Object.keys(envOff)){const f=dormant(),c=f.config();f.env[k]='enabled';a.throws(()=>c.assert('verification'));a.throws(()=>c.assertProvisioning());a.throws(()=>f.config());}
 const f=dormant(),c=f.config();let queried=false;await a.rejects(R.writerPolicy({config:c,pool:{query(){queried=true;return [[{enabled:1,release_digest:c.releaseDigest,revision:1}]];}}}).assertSafe());a.equal(queried,false);
 const changed=JSON.parse(f.authorization.payload);delete changed.dormantOnly;changed.commercialTermsReviewed=true;f.authorization.payload=JSON.stringify(changed);a.throws(()=>f.config());
 const reviewed=F.inputs({keys:f.keys}),newConfig=reviewed.config();newConfig.assert('verification');a.notEqual(newConfig.releaseDigest,c.releaseDigest);
});
test('dormant startup and restart remain read-only with no payout/finance runtime or pilot installer',async()=>{
 const f=dormant();let statements=0;
 for(let i=0;i<2;i++){const c=R.createControl({env:f.env,pool:{},sourceDigest:()=>f.identity.source,collectMetadata:async()=>f.meta,wrapPool:()=>({getConnection:async()=>{statements++;throw Error();}}),createService:()=>({enabled:true})});await c.initialize();a.equal(c.payouts(),null);a.equal(c.finance(),null);a.equal(c.install,undefined);a.equal(c.challenge,undefined);}
 a.equal(statements,0);
 for(const p of [{source:'b'.repeat(64)},{database:{host:'other'}},{authorityFingerprint:'b'.repeat(64)}])a.throws(()=>dormant(p).config());
 const schema=dormant({schemaDigest:'b'.repeat(64)});a.throws(()=>R.createControl({env:schema.env,pool:{},sourceDigest:()=>schema.identity.source}));
 const metadata=dormant({metadataDigest:'b'.repeat(64)});await a.rejects(R.createControl({env:metadata.env,pool:{},sourceDigest:()=>metadata.identity.source,collectMetadata:async()=>metadata.meta,wrapPool:()=>({})}).initialize());
});
test('Finnish publication bypasses NG provisioning while dormant NG activation refuses before any write',async()=>{
 const f=dormant(),c=f.config(),create=require('../src/services/paystackNigeria/publicationEligibility').createPublicationEligibility;
 for(const country of ['FI','NG']){const sql=[];const db={query:async query=>{const s=typeof query==='string'?query:query.sql;sql.push(s);if(s.includes('FROM subjects WHERE'))return [[{id:20}]];if(s.includes('JOIN countries'))return [[{code:country}]];a.fail('No financial write or census permitted');}};
  const p=create({config:c,metadata:f.meta,store:{},assertConnection:()=>{}});
  if(country==='FI')a.deepEqual(await p.provision(db,{subjectId:20,scholarId:50}),{provider:'stripe',provisioned:false});else await a.rejects(p.provision(db,{subjectId:20,scholarId:50}),{code:'PAYSTACK_COMMERCIAL_DORMANT'});
  a.equal(sql.length,2);a(sql.every(s=>s.startsWith('SELECT')));
 }
});
test('signed dormant controls retain owner authorization, source/DB/credential bindings and reject signature tampering',()=>{
 for(const p of [{ownerAuthorized:false},{environment:'test'},{entity:'FI'},{credentialDigest:'0'.repeat(64)},{webhookCredentialDigest:'0'.repeat(64)},{payoutHoldAccepted:false}])a.throws(()=>dormant(p).config());
 const f=dormant();f.authorization.signature=crypto.randomBytes(64).toString('base64');a.throws(()=>f.config());
});
test('bank registration disabled at startup cannot be enabled lazily by changing environment flags',async()=>{
 const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),express=require('express');let created=0;
 const env={PAYSTACK_NG_BANK_DETAILS:'disabled',ALLOWED_ORIGINS:'https://ui.example.invalid'},mod={exports:{}};
 const load=name=>name==='express'?express:name==='../middleware/auth'?{authMiddleware:(req,res,next)=>next()}:name==='../middleware/ipWhitelist'?{adminIPWhitelist:(req,res,next)=>next()}:name==='../services/scholarBank/runtime'?{createRuntime(){created++;throw Error('Must not construct a provider');}}:name==='../config/db'?{pool:{}}:a.fail('Unexpected dependency');
 vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../src/routes/scholarBankRoutes.js'),'utf8'),{module:mod,exports:mod.exports,require:load,process:{env},setImmediate(){a.fail('No startup bank work while disabled');},setInterval(){a.fail('No bank maintenance while disabled');}});
 const app=express();app.use(express.json());app.use('/bank',mod.exports.productionRouter());const server=await new Promise(ok=>{const s=app.listen(0,'127.0.0.1',()=>ok(s));});
 try{env.PAYSTACK_NG_BANK_DETAILS='enabled';const res=await fetch('http://127.0.0.1:'+server.address().port+'/bank/resolve',{method:'POST',headers:{origin:env.ALLOWED_ORIGINS,'content-type':'application/json'},body:'{}'});a.equal(res.status,503);a.equal((await res.json()).code,'BANK_FEATURE_UNAVAILABLE');a.equal(created,0);}finally{await new Promise(ok=>server.close(ok));}
});
