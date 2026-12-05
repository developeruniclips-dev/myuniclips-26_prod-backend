'use strict';
// Prepared release tool. Never run as part of qualification or application startup.
async function main(){const id=Number(process.argv[2]);if(!Number.isSafeInteger(id)||id<1||process.argv[3]!=='DELIVER REVIEWED CONFIRMATION')throw Error('Explicit reviewed confirmation ID required');
 const {pool}=require('../src/config/db');try{const c=require('../src/legal/confirmations');console.log(JSON.stringify(await c.deliverOne(pool,id,c.createSender())));}finally{await pool.end();}}
main().catch(()=>{console.error('LEGAL_CONFIRMATION_DELIVERY_REQUIRES_REVIEW');process.exitCode=1;});
