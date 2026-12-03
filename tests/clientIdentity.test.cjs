'use strict';
const test=require('node:test'),a=require('node:assert/strict'),http=require('node:http'),express=require('express'),crypto=require('node:crypto'),{performance}=require('node:perf_hooks');
const {createClientIdentity,normalizeIP,clientIP}=require('../src/config/clientIdentity');
const {adminIPWhitelist,strictIPWhitelist}=require('../src/middleware/ipWhitelist');
const config={CLIENT_IDENTITY_MODE:'render-cloudflare-v1',RENDER:'true',RENDER_SERVICE_ID:'srv-d5iiq1adbo4c73el0220',NODE_ENV:'production'};
async function listen(t,app){const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));t.after(()=>server.close());return server.address().port;}
function request(port,{path='/api/probe',method='GET',headers={},body}={}){return new Promise((ok,no)=>{const req=http.request({hostname:'127.0.0.1',port,path,method,headers},res=>{let text='';res.on('data',v=>text+=v);res.on('end',()=>ok({status:res.statusCode,text}));});req.on('error',no);req.end(body);});}
function appFor(env=config){const app=express();app.set('trust proxy',false);app.use(createClientIdentity(env));return app;}

test('bounded IP parsing canonicalizes mapped IPv4 and IPv6 and rejects ambiguous input',()=>{
 for(const [input,output] of [['203.0.113.1','203.0.113.1'],['::ffff:203.0.113.1','203.0.113.1'],['::ffff:cb00:7101','203.0.113.1'],['2001:0DB8:0:0:0:0:0:1','2001:db8::1']])a.equal(normalizeIP(input),output);
 for(const input of [undefined,[],['1.1.1.1'],'',' 1.1.1.1','1.1.1.1 ','1.1.1.1,2.2.2.2','1.1.1.1:80','fe80::1%eth0','010.0.0.1','x'.repeat(10000)])a.equal(normalizeIP(input),null);
});
test('startup refuses unknown modes, conflicting proxy trust and the wrong Render service',()=>{
 for(const env of [{CLIENT_IDENTITY_MODE:'true'},{...config,TRUSTED_PROXY_CIDRS:'127.0.0.1/32'},{...config,RENDER_SERVICE_ID:'srv-other'},{...config,RENDER:'false'},{RENDER:'true',NODE_ENV:'production'}])a.throws(()=>createClientIdentity(env));
 a.equal(typeof createClientIdentity({}),'function');
});
test('actual HTTP uses only canonical CF identity without trusting scheme, host, XFF or X-Real-IP',async t=>{
 const app=appFor();app.get('/api/probe',(q,s)=>s.json({ip:q.ip,guardIP:clientIP(q),protocol:q.protocol,hostname:q.hostname,xff:q.headers['x-forwarded-for'],real:q.headers['x-real-ip']}));const port=await listen(t,app);
 const r=await request(port,{headers:{'CF-Connecting-IP':'::ffff:203.0.113.8','X-Forwarded-For':'127.0.0.1','X-Real-IP':'127.0.0.1','X-Forwarded-Proto':'https','X-Forwarded-Host':'forged.invalid'}});a.equal(r.status,200);a.deepEqual(JSON.parse(r.text),{ip:'203.0.113.8',guardIP:'203.0.113.8',protocol:'http',hostname:'127.0.0.1'});
});
test('missing, malformed, duplicate and list-valued public identities refuse all protected methods',async t=>{
 const app=appFor();app.all('/api/probe',(q,s)=>s.sendStatus(200));app.all('/health',(q,s)=>s.sendStatus(200));const port=await listen(t,app);
 for(const value of [undefined,'invalid','203.0.113.1, 203.0.113.2','fe80::1%eth0','x'.repeat(1000)]){const headers={'X-Forwarded-For':'203.0.113.1','X-Real-IP':'203.0.113.1'};if(value!==undefined)headers['CF-Connecting-IP']=value;a.equal((await request(port,{headers})).status,400);}
 a.equal((await request(port,{headers:['CF-Connecting-IP','203.0.113.1','cf-connecting-ip','203.0.113.1']})).status,400);
 a.equal((await request(port,{path:'/health'})).status,200);a.equal((await request(port,{path:'/health',method:'HEAD'})).status,200);a.equal((await request(port,{path:'/health',method:'POST'})).status,400);a.equal((await request(port,{path:'/health/other'})).status,400);
});
test('socket mode ignores all caller identity headers and never enables Express trust',async t=>{
 const app=appFor({});app.get('/api/probe',(q,s)=>s.json({ip:q.ip,guardIP:clientIP(q)}));const port=await listen(t,app);const r=await request(port,{headers:{'CF-Connecting-IP':'203.0.113.1','X-Forwarded-For':'203.0.113.2'}});a.deepEqual(JSON.parse(r.text),{ip:'127.0.0.1',guardIP:'127.0.0.1'});app.set('trust proxy',true);a.equal((await request(port)).status,503);
});
test('both staff guards deny empty configuration, raw-header spoofing and implicit private bypass',async t=>{
 const old={enabled:process.env.ADMIN_IP_WHITELIST_ENABLED,list:process.env.ADMIN_WHITELISTED_IPS};t.after(()=>{for(const [k,v] of [['ADMIN_IP_WHITELIST_ENABLED',old.enabled],['ADMIN_WHITELISTED_IPS',old.list]])if(v===undefined)delete process.env[k];else process.env[k]=v;});
 const app=appFor();app.get('/api/normal',adminIPWhitelist,(q,s)=>s.sendStatus(200));app.get('/api/strict',strictIPWhitelist,(q,s)=>s.sendStatus(200));const port=await listen(t,app);process.env.ADMIN_IP_WHITELIST_ENABLED='true';
 for(const path of ['/api/normal','/api/strict']){
  process.env.ADMIN_WHITELISTED_IPS='';a.equal((await request(port,{path,headers:{'CF-Connecting-IP':'127.0.0.1'}})).status,403);
  process.env.ADMIN_WHITELISTED_IPS='203.0.113.1';for(const ip of ['203.0.113.2','10.1.1.1','::1'])a.equal((await request(port,{path,headers:{'CF-Connecting-IP':ip,'X-Forwarded-For':'203.0.113.1','X-Real-IP':'203.0.113.1'}})).status,403);
  a.equal((await request(port,{path,headers:{'CF-Connecting-IP':'::ffff:203.0.113.1'}})).status,200);
  process.env.ADMIN_WHITELISTED_IPS='203.0.113.1,broken';a.equal((await request(port,{path,headers:{'CF-Connecting-IP':'203.0.113.1'}})).status,403);
  process.env.ADMIN_IP_WHITELIST_ENABLED='false';a.equal((await request(port,{path,headers:{'CF-Connecting-IP':'203.0.113.2'}})).status,200);process.env.ADMIN_IP_WHITELIST_ENABLED='true';
 }
});
test('provider raw bytes and signature headers survive identity handling; no generic webhook exemption',async t=>{
 const app=appFor();app.post(['/api/paystack/webhook','/webhook','/api/purchases/webhook'],express.raw({type:'application/json'}),(q,s)=>s.json({hash:crypto.createHash('sha256').update(q.body).digest('hex'),signature:q.headers['x-paystack-signature']}));const port=await listen(t,app),body='{ "event": "synthetic", "spacing":  1 }';
 for(const path of ['/api/paystack/webhook','/webhook','/api/purchases/webhook']){const headers={'CF-Connecting-IP':'203.0.113.1','Content-Type':'application/json','x-paystack-signature':'inert-test-signature'};const r=await request(port,{method:'POST',path,headers,body});a.equal(r.status,200);a.equal(JSON.parse(r.text).hash,crypto.createHash('sha256').update(body).digest('hex'));a.equal(JSON.parse(r.text).signature,'inert-test-signature');a.equal((await request(port,{method:'POST',path,headers:{'Content-Type':'application/json'},body})).status,400);}
});
test('500 HTTP shared-IP learning accounts retain isolation and unrelated writes; one abuser stays limited',async t=>{
 Reflect.set(process.env,'JWT_SECRET',crypto.randomBytes(32).toString('hex'));const jwt=require('jsonwebtoken'),{createApiRateLimiter}=require('../src/middleware/apiRateLimiter'),{wrap}=require('../src/middleware/learningTraffic');
 const app=appFor();app.use('/api',createApiRateLimiter());app.post('/api/library/save-progress',wrap((q,s)=>s.json({ok:true})));app.post('/api/library/add',(q,s)=>s.json({ok:true}));const port=await listen(t,app),tokens=Array.from({length:501},(_,i)=>jwt.sign({id:i+1,purpose:'access',session:'a'.repeat(64)},process.env.JWT_SECRET,{expiresIn:'1h'}));
 const send=(i,path='/api/library/save-progress',ip='203.0.113.1')=>request(port,{method:'POST',path,headers:{'CF-Connecting-IP':ip,Authorization:'Bearer '+tokens[i],'X-Forwarded-For':crypto.randomUUID()}});
 const latencies=[];for(let start=0;start<500;start+=25){const result=await Promise.all(Array.from({length:25},async(_,j)=>{const now=performance.now(),r=await send(start+j);latencies.push(performance.now()-now);return r.status;}));a(result.every(status=>status===200));}
 for(let i=0;i<11;i++)a.equal((await send(0)).status,200);a.equal((await send(0)).status,429);a.equal((await send(500)).status,200);a.equal((await send(0,'/api/library/add')).status,200);
 for(let i=0;i<10;i++)a.equal((await send(500,'/api/library/add','203.0.113.'+(i+2))).status,200);
 latencies.sort((x,y)=>x-y);const p95=latencies[Math.floor(latencies.length*.95)],p99=latencies[Math.floor(latencies.length*.99)];a(p95<1500,'Predeclared targeted HTTP p95 <1500ms');a(p99<2500,'Predeclared targeted HTTP p99 <2500ms');t.diagnostic(JSON.stringify({scope:'500-account bounded admission regression, NOT sustained/production qualification',legitimateProgress:500,legitimate429:0,expectedAbuse429:1,p95Ms:p95,p99Ms:p99}));
});
test('identity middleware bounded overhead remains below the frozen 0.1ms/request local CPU budget',()=>{
 const mw=createClientIdentity(config),start=performance.now(),n=20000;for(let i=0;i<n;i++)mw({app:{get:()=>false},method:'POST',path:'/api/library/save-progress',rawHeaders:['CF-Connecting-IP','203.0.113.1'],headers:{'cf-connecting-ip':'203.0.113.1'}},{},()=>{});const average=(performance.now()-start)/n;a(average<.1,'Mean identity CPU budget <0.1ms');
});
test('production composition applies security headers before identity refusals and identity before all routes',async t=>{
 const fs=require('node:fs'),path=require('node:path'),source=fs.readFileSync(path.join(__dirname,'../src/index.js'),'utf8');
 a(source.indexOf('app.use(helmet(')<source.indexOf("app.use(require('./config/clientIdentity')"));a(source.indexOf("app.use(require('./config/clientIdentity')")<source.indexOf('app.post('));
 const app=express();app.set('trust proxy',false);app.use(require('helmet')());app.use(createClientIdentity(config));app.get('/api/probe',(q,s)=>s.sendStatus(200));const port=await listen(t,app);
 const r=await new Promise((ok,no)=>{const req=http.get({hostname:'127.0.0.1',port,path:'/api/probe'},res=>{res.resume();res.on('end',()=>ok({status:res.statusCode,headers:res.headers}));});req.on('error',no);});a.equal(r.status,400);a.equal(r.headers['x-content-type-options'],'nosniff');a(r.headers['content-security-policy']);
});
