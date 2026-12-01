'use strict';
const {createSecretKey}=require('node:crypto'),jwt=require('jsonwebtoken');
// Avoid reparsing a symmetric key as PEM on every campus request. Rotation
// invalidates both this key and request-local verification reuse immediately.
let previous,key;const requests=new WeakMap();
function verify(token){const secret=process.env.JWT_SECRET;if(!secret)throw Error('Access verification unavailable');if(secret!==previous){
 // Preserve jsonwebtoken's original asymmetric-versus-HMAC key validation
 // before caching the symmetric KeyObject. Invalid configuration cannot turn
 // a public PEM into an accepted shared secret through this optimization.
 const claims=jwt.verify(token,secret,{algorithms:['HS256']});key=createSecretKey(Buffer.from(secret));previous=secret;return claims;
 }return jwt.verify(token,key,{algorithms:['HS256']});}
function remember(req,token,claims){requests.set(req,{token,claims,secret:process.env.JWT_SECRET});}
function forRequest(req,token){const saved=requests.get(req);if(saved&&saved.token===token&&saved.secret===process.env.JWT_SECRET&&Number(saved.claims.exp)>Math.floor(Date.now()/1000))return saved.claims;return verify(token);}
module.exports={verify,remember,forRequest};
