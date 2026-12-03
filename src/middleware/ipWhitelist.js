'use strict';
const {normalizeIP,clientIP}=require('../config/clientIdentity');
function getWhitelistedIPs(){
 const raw=process.env.ADMIN_WHITELISTED_IPS||'';
 if(!raw.trim())return [];
 const values=raw.split(',').map(s=>normalizeIP(s.trim()));
 // Malformed configuration fails closed, instead of accepting only a subset.
 return values.length>256||values.some(v=>!v)?[]:[...new Set(values)];
}
function isPrivateIP(ip){
 const value=normalizeIP(ip)||'';
 return /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(value)||value==='::1'||/^(f[cd]|fe[89ab])/i.test(value);
}
function enforce(req,res,next){
 if(process.env.ADMIN_IP_WHITELIST_ENABLED!=='true')return next();
 const allowed=getWhitelistedIPs();
 if(!allowed.length)return res.status(403).json({message:'Access denied. No authorized IPs configured.',code:'NO_WHITELIST_CONFIGURED'});
 // No implicit private bypass, empty-list fail-open, XFF or X-Real-IP reader.
 const ip=clientIP(req);
 if(ip&&allowed.includes(ip))return next();
 return res.status(403).json({message:'Access denied. Your IP address is not authorized.',code:'IP_NOT_WHITELISTED'});
}
module.exports={adminIPWhitelist:enforce,strictIPWhitelist:enforce,getClientIP:clientIP,isPrivateIP,getWhitelistedIPs};
