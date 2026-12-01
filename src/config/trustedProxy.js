'use strict';
const net=require('node:net');
// No hop-count trust. Deployment must explicitly review its ingress addresses.
function trustedProxy(env=process.env){const raw=env.TRUSTED_PROXY_CIDRS;if(!raw)return false;const values=raw.split(',').map(s=>s.trim());if(values.length>32||values.some(s=>{const [ip,bits,...rest]=s.split('/');return rest.length||!net.isIP(ip)||(bits!==undefined&&(!/^\d+$/.test(bits)||Number(bits)>(net.isIP(ip)===4?32:128)||Number(bits)===0));}))throw Error('TRUSTED_PROXY_CIDRS_INVALID');return values;}
module.exports={trustedProxy};
