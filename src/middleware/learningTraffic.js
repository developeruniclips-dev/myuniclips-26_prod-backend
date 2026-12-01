'use strict';
const {performance}=require('node:perf_hooks');
const {ipKeyGenerator}=require('express-rate-limit');
const ticket=Symbol('learningRequest');
function learningPath(req){const p=req.path.replace(/\/+$/,'');return req.method==='POST'&&/^\/library\/(save-progress|progress-session|mark-watched)$/.test(p)?'write':req.method==='GET'&&(/^\/library\/(video-progress|progress|learning-progress|my-library|check)$/.test(p)||p==='/purchases/subject/check'||p==='/course-payments/offering'||/^\/videos\/(watch\/\d+|courses\/\d+\/\d+|learning-catalogue)$/.test(p))?'read':null;}
function createLearningTraffic({clock=()=>performance.now(),maxActive=6,maxQueue=1000,waitMs=10000,budgeted=true}={}){
 const buckets=new Map(),queue=[];let active=0,peak=0;
 function take(key,rate,burst){const now=clock();let b=buckets.get(key);if(!b){if(buckets.size>=20000){for(const [k,v]of buckets)if(now-v.at>900000)buckets.delete(k);if(buckets.size>=20000)return false;}b={tokens:burst,at:now};buckets.set(key,b);}b.tokens=Math.min(burst,b.tokens+(now-b.at)*rate/1000);b.at=now;if(b.tokens<1)return false;b.tokens--;return true;}
 function limited(res,code,status=429){res.set('Retry-After','2');return res.status(status).json({code,message:'Learning requests are busy. Please retry shortly.'});}
 function pump(){while(active<maxActive&&queue.length){const item=queue.shift();clearTimeout(item.timer);if(item.res.destroyed)continue;item.admit();}}
 function ingress(req,res,next,identity,kind){
  const ip=ipKeyGenerator(req.ip);
  // Individual misuse is rejected before consuming the campus's allowance.
  if(budgeted&&!take('account:'+identity+':'+kind,kind==='write'?0.5:3,kind==='write'?12:30))return limited(res,'LEARNING_ACCOUNT_LIMIT');
  if(budgeted&&!take('network:'+ip+':'+kind,kind==='write'?60:100,kind==='write'?1200:2000))return limited(res,'LEARNING_NETWORK_LIMIT');
  req.learningTraffic=true;
  const admit=()=>{active++;peak=Math.max(peak,active);let holds=1,ended=false,released=false;const release=()=>{if(!released&&ended&&!holds){released=true;active--;pump();}};req[ticket]={yield(){if(!released){released=true;active--;pump();}},hold(){holds++;return()=>{holds--;release();};}};
   res.once('finish',()=>{ended=true;release();});res.once('close',()=>{ended=true;release();});try{next();}finally{holds--;release();}};
  if(active<maxActive)return admit();
  if(queue.length>=maxQueue)return limited(res,'LEARNING_QUEUE_FULL',503);
  const item={admit,res};item.timer=setTimeout(()=>{const i=queue.indexOf(item);if(i>=0)queue.splice(i,1);if(!res.destroyed)limited(res,'LEARNING_QUEUE_TIMEOUT',503);},waitMs);queue.push(item);
  res.once('close',()=>{const i=queue.indexOf(item);if(i>=0){queue.splice(i,1);clearTimeout(item.timer);}});
 }
 return {ingress,preflight(req,res){if(take('ingress:'+ipKeyGenerator(req.ip),250,2500))return true;limited(res,'LEARNING_INGRESS_LIMIT');return false;},status:()=>({active,queued:queue.length,peak,buckets:buckets.size})};
}
function wrap(fn){return function(req,res,next){const t=req[ticket];if(!t)return fn(req,res,next);const done=t.hold();try{return Promise.resolve(fn(req,res,next)).then(done,e=>{done();next(e);});}catch(e){done();next(e);}};}
module.exports={learningPath,createLearningTraffic,wrap,yieldAfterDatabase:req=>req[ticket]?.yield()};
