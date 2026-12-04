'use strict';
const test=require('node:test'),a=require('node:assert/strict'),http=require('node:http'),express=require('express');
const {createSharedPublicRead}=require('../src/utils/sharedPublicRead'),{sharedVideoReadiness,createVideoReadiness}=require('../src/services/videoReadiness'),{syntheticVimeo}=require('./fixtures/vimeoPolicy');
const wait=ms=>new Promise(r=>setTimeout(r,ms));
test('500 HTTP callers share a public in-flight read without caching its completed result',async()=>{
 const shared=createSharedPublicRead();let work=0;const app=express();app.get('/catalogue',async(req,res)=>{try{res.json(await shared.run('public',async()=>({revision:++work})));}catch(e){res.status(e.status||500).end();}});const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));const url='http://127.0.0.1:'+server.address().port+'/catalogue';
 try{const rows=await Promise.all(Array.from({length:500},()=>fetch(url).then(async r=>({status:r.status,...await r.json()}))));a(rows.every(r=>r.status===200));a(work<20,'bounded test should coalesce, not perform 500 DB reads');const prior=work;await fetch(url);a.equal(work,prior+1,'Completed public data must not be cached');a.equal(shared.status().waiting,0);}finally{server.closeAllConnections();await new Promise(r=>server.close(r));}
});
test('500 fresh playback checks coalesce; completed READY never authorizes a later read',async()=>{
 let publicAsset=false;const adapter=syntheticVimeo({state:()=>({public:publicAsset})}),readiness=sharedVideoReadiness(adapter),rows=await Promise.all(Array.from({length:500},()=>readiness.read('https://vimeo.com/900123',{fresh:true})));a(rows.every(r=>r.state==='READY'&&r.policyVerified===true));const calls=adapter.calls.length;a(calls<10);publicAsset=true;const denied=await readiness.read('https://vimeo.com/900123',{fresh:true});a.notEqual(denied.state,'READY');a(adapter.calls.length>calls);
});
test('shorter collection window preserves public key/waiter caps and provider read budget',async()=>{
 const shared=createSharedPublicRead({maxKeys:1,maxWaiters:2}),first=shared.run('one',()=>1),second=shared.run('one',()=>1);await a.rejects(shared.run('one',()=>1),e=>e.code==='READ_CAPACITY_UNAVAILABLE');await a.rejects(shared.run('two',()=>2),e=>e.code==='READ_CAPACITY_UNAVAILABLE');await Promise.all([first,second]);
 const adapter=syntheticVimeo(),limited=createVideoReadiness(adapter,{maxReads:1,batchMs:100});a.equal((await limited.read('https://vimeo.com/900124',{fresh:true})).state,'READY');const before=adapter.calls.length;a.equal((await limited.read('https://vimeo.com/900124',{fresh:true})).policyVerified,false);a.equal(adapter.calls.length,before);
});

test('shared fresh playback spaces repeated bursts per asset without reusing READY',async()=>{
 let publicAsset=false;const starts=[],adapter=syntheticVimeo({beforeRequest:o=>{if(o.path.startsWith('/me?'))starts.push(Date.now());},state:()=>({public:publicAsset})}),readiness=sharedVideoReadiness(adapter),ref='https://vimeo.com/900126';
 const first=await readiness.read(ref,{fresh:true});a.equal(first.state,'READY');publicAsset=true;
 const later=Promise.all(Array.from({length:50},()=>readiness.read(ref,{fresh:true})));
 await wait(150);a.equal(starts.length,1,'no extra provider verification during the spacing interval');
 // A different asset must not inherit another video's cooldown or authorization.
 publicAsset=false;const other=await readiness.read('https://vimeo.com/900127',{fresh:true});a.equal(other.state,'READY');publicAsset=true;
 const denied=await later;a(denied.every(r=>r.state!=='READY'&&r.policyVerified===false));
 a.equal(starts.length,3);a(starts[2]-starts[0]>=950,'repeat verification keeps the one-second spacing');
 a(denied.every(r=>r.code==='PROVIDER_POLICY_MISMATCH'));
});
