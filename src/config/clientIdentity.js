'use strict';
const net=require('node:net');
const verified=Symbol('verifiedClientIdentity');
const RENDER_SERVICE='srv-d5iiq1adbo4c73el0220';
function normalizeIP(value){
 if(typeof value!=='string'||value.length>45||value!==value.trim()||value.includes('%')||!net.isIP(value))return null;
 if(net.isIP(value)===4)return value;
 const canonical=new URL('http://['+value+']/').hostname.slice(1,-1);
 const mapped=/^::ffff:([a-f0-9]{1,4}):([a-f0-9]{1,4})$/.exec(canonical);
 if(mapped){const hi=parseInt(mapped[1],16),lo=parseInt(mapped[2],16);return [hi>>>8,hi&255,lo>>>8,lo&255].join('.');}
 return canonical;
}
// Staff guards use the same identity. No adapter never means raw-header fallback.
function clientIP(req){return req[verified]?.ip||normalizeIP(req.socket?.remoteAddress)||null;}
function createClientIdentity(env=process.env){
 const mode=env.CLIENT_IDENTITY_MODE||'socket';
 if(!['socket','render-cloudflare-v1'].includes(mode))throw Error('CLIENT_IDENTITY_MODE_INVALID');
 if(env.TRUSTED_PROXY_CIDRS)throw Error('CLIENT_IDENTITY_PROXY_TRUST_CONFLICT');
 if(mode==='render-cloudflare-v1'&&(env.RENDER!=='true'||env.RENDER_SERVICE_ID!==RENDER_SERVICE))throw Error('CLIENT_IDENTITY_RENDER_TARGET_INVALID');
 if(env.RENDER==='true'&&env.NODE_ENV==='production'&&mode!=='render-cloudflare-v1')throw Error('CLIENT_IDENTITY_RENDER_MODE_REQUIRED');
 // Configuration is NOT proof of provenance. Before enabling this mode, verify
 // Render's edge contract and a fresh zero-independent-private-caller census.
 // Resuming or creating a peer/job invalidates that operational trust boundary.
 return function identify(req,res,next){
  if(req.app.get('trust proxy')!==false)return res.status(503).json({code:'CLIENT_IDENTITY_CONFIGURATION_INVALID'});
  let ip;
  const health=['GET','HEAD'].includes(req.method)&&req.path==='/health';
  if(mode==='render-cloudflare-v1'&&!health){
   let count=0;for(let i=0;i<req.rawHeaders.length;i+=2)if(req.rawHeaders[i].toLowerCase()==='cf-connecting-ip')count++;
   ip=count===1?normalizeIP(req.headers['cf-connecting-ip']):null;
  }else ip=normalizeIP(req.socket?.remoteAddress);
  if(!ip)return res.status(400).json({code:'CLIENT_IDENTITY_UNAVAILABLE'});
  Object.defineProperty(req,verified,{value:Object.freeze({ip,mode:health?'health-socket':mode})});
  // Every existing network limiter sees one immutable IP. Scheme/host trust stays off.
  Object.defineProperty(req,'ip',{value:ip,enumerable:false,writable:false,configurable:false});
  delete req.headers['x-forwarded-for'];delete req.headers['x-real-ip'];
  return next();
 };
}
module.exports={normalizeIP,clientIP,createClientIdentity};
