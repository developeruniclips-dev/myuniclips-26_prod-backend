'use strict';
const test=require('node:test'),a=require('node:assert/strict'),crypto=require('node:crypto'),B=require('./fixtures/paystackRedeliveryMysql.cjs'),F=require('./fixtures/paystackCommercial.cjs'),R=require('../src/services/paystackNigeria/commercialRuntime'),S=require('../src/services/paystackNigeria/commercialSchema');let db;
test.before(async()=>{db=await B.database();for(const sql of S.statements)await db.pool.query(sql);});test.after(async()=>{if(db)await db.close();});
test('real MySQL dormant composition refuses money and NG eligibility even if the database control is enabled',async()=>{
 const meta=await require('../src/services/paystackNigeria/liveReadiness').metadata(db.pool),f=F.inputs({meta,patch:{dormantOnly:true,commercialTermsReviewed:false,controls:{LIVE_CHECKOUT:false,VERIFICATION:false,WEBHOOKS:false},payouts:null,operations:null},envPatch:{PAYSTACK_NG_COMMERCIAL_ENABLED:'disabled',...Object.fromEntries(['LIVE_CHECKOUT','VERIFICATION','WEBHOOKS','PAYOUTS','FINANCIAL_OPERATIONS','BANK_DETAILS'].map(k=>['PAYSTACK_NG_'+k,'disabled']))}});
 const digest=require('../src/services/paystackNigeria/liveConfiguration').hash(JSON.stringify(f.authorization));await db.pool.query('INSERT INTO paystack_ng_commercial_controls(id,release_digest,enabled) VALUES(1,?,1)',[digest]);
 const tables=['paystack_ng_orders','paystack_ng_transactions','paystack_ng_events','subject_purchases','paystack_ng_allocations','course_sale_proofs'];const snapshot=async()=>{const v=[];for(const t of tables)v.push([t,(await db.pool.query('SELECT COUNT(*) AS n FROM '+t))[0][0].n]);return JSON.stringify(v);};const before=await snapshot();let providerCalls=0;const fetch=global.fetch;global.fetch=async()=>{providerCalls++;throw Error('No external provider');};
 try{for(let i=0;i<2;i++){const c=R.createControl({env:f.env,pool:db.pool,sourceDigest:()=>f.identity.source,wrapPool:()=>db.pool});await c.initialize();a.equal(c.payouts(),null);a.equal(c.finance(),null);const api=c.runtime();
 await a.rejects(api.checkout({subjectId:20,scholarId:50,buyerId:14,idempotencyKey:crypto.randomUUID()}),{code:'PAYSTACK_COMMERCIAL_DORMANT'});
 await a.rejects(api.verify(crypto.randomUUID(),14),{code:'PAYSTACK_COMMERCIAL_DORMANT'});await a.rejects(api.quote(20,50,14),{code:'PAYSTACK_COMMERCIAL_DORMANT'});
 await a.rejects(api.webhook(Buffer.from('{"event":"charge.success","data":{"id":1}}'),{}));
 }
 a.equal(await snapshot(),before);a.equal(providerCalls,0);
 }finally{global.fetch=fetch;}
});
