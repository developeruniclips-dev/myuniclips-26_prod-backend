'use strict';
// Shares only an in-flight public read. No completed result or authorization
// is cached. Bounded callers/keys prevent replacing DB pressure with memory.
function createSharedPublicRead({delayMs=1000,maxKeys=64,maxWaiters=1000}={}){
 const pending=new Map();let waiting=0;
 const busy=()=>Object.assign(new Error('Read service is busy. Please try again later.'),{status:503,code:'READ_CAPACITY_UNAVAILABLE'});
 return {async run(key,work){
  if(waiting>=maxWaiters)throw busy();let entry=pending.get(key);
  if(!entry){if(pending.size>=maxKeys)throw busy();entry={};entry.promise=new Promise((resolve,reject)=>{setTimeout(async()=>{try{resolve(await work());}catch(e){reject(e);}finally{pending.delete(key);}},delayMs);});pending.set(key,entry);}
  waiting++;try{return await entry.promise;}finally{waiting--;}
 },status:()=>({keys:pending.size,waiting})};
}
module.exports={createSharedPublicRead};
