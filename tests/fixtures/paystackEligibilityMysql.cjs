'use strict';
// Task-owned loopback MySQL and synthetic provider/identity only. No dotenv.
const a=require('node:assert/strict'),crypto=require('node:crypto'),B=require('./paystackRedeliveryMysql.cjs');
const R=require('../../src/services/paystackNigeria/commercialRuntime'),F=require('./paystackCommercial.cjs');
const H=require('../../src/services/coursePayments/historicalResolver'),{response}=require('./paystackTransport.cjs');
async function database(){
 a.equal(process.env.PAYSTACK_ELIGIBILITY_ISOLATED_TEST,'1');const db=await B.database(),pool=db.pool;
 await pool.query('ALTER TABLE scholar_profile ADD id INT NOT NULL AUTO_INCREMENT UNIQUE');
 await pool.query('ALTER TABLE course_workflows ADD revision INT NOT NULL DEFAULT 0,ADD feedback TEXT NULL,ADD legacy_published TINYINT NOT NULL DEFAULT 0,ADD submitted_by INT NULL,ADD submitted_at DATETIME NULL,ADD reviewed_by INT NULL,ADD reviewed_at DATETIME NULL');
 await pool.query('ALTER TABLE videos ADD sequence_index INT NOT NULL DEFAULT 1,ADD description TEXT NULL,ADD video_url TEXT NULL,ADD is_free TINYINT DEFAULT 0,ADD price DECIMAL(10,2) DEFAULT 0,ADD created_at DATETIME DEFAULT CURRENT_TIMESTAMP');
 await pool.query('ALTER TABLE course_workflows ADD edit_draft JSON NULL');
 await pool.query('ALTER TABLE videos ADD retired_at DATETIME NULL');
 await pool.query("CREATE TABLE course_workflow_uploads(id CHAR(36) PRIMARY KEY,offering_id INT NOT NULL,state VARCHAR(40) NOT NULL,FOREIGN KEY(offering_id) REFERENCES course_workflows(offering_id))");
 await pool.query('CREATE TABLE admin_activity_log(id INT AUTO_INCREMENT PRIMARY KEY,user_id INT,action VARCHAR(100),target_type VARCHAR(50),target_id INT,details JSON,created_at DATETIME DEFAULT CURRENT_TIMESTAMP)');
 // Optional older-writer tables are present to exercise coexistence/census paths.
 await pool.query('CREATE TABLE payment_orders(id CHAR(36) PRIMARY KEY,subject_id INT NOT NULL,scholar_id INT NOT NULL,state VARCHAR(40) NULL,purchase_id INT NULL) ENGINE=InnoDB');
 await pool.query('CREATE TABLE payment_sale_counters(subject_id INT NOT NULL,scholar_id INT NOT NULL,legacy_baseline INT NOT NULL,successful_sales INT NOT NULL,PRIMARY KEY(subject_id,scholar_id)) ENGINE=InnoDB');
 for(const sql of require('../../src/services/paystackNigeria/commercialSchema').statements)await pool.query(sql);
 await pool.query("INSERT INTO users(id,fname,lname,email) VALUES(3,'Synthetic','Admin','admin@example.invalid'),(4,'Synthetic','Owner','owner@example.invalid'),(51,'Synthetic','Scholar','scholar51@example.invalid'),(60,'Synthetic','Finn','finn@example.invalid')");
 await pool.query('INSERT INTO user_roles VALUES(3,3),(4,4),(51,2),(60,2)');
 await pool.query("INSERT INTO countries VALUES(1,'Synthetic Finland','FI')");await pool.query("INSERT INTO universities VALUES(1,'Fixture FI University','FFI',1)");
 await pool.query("INSERT INTO scholar_profile(user_id,university,degree,approved) VALUES(51,'Fixture NG University (FNG)','Engineering',1),(60,'Fixture FI University (FFI)','Engineering',1)");
 let seq=8000,providerSequence=0;
 async function scope({scholarId=50,country='NG',approved=1,subjectId=++seq}={}){
  await pool.query("INSERT INTO subjects VALUES(?,'Synthetic commercial course',?,'Engineering',6)",[subjectId,country==='NG'?2:1]);
  const [r]=await pool.query("INSERT INTO scholar_subjects(subject_id,scholar_user_id,degree,approved) VALUES(?,?,'Engineering',?)",[subjectId,scholarId,approved]);
  const offeringId=Number(r.insertId);await pool.query("INSERT INTO course_workflows(offering_id,state) VALUES(?,'DRAFT')",[offeringId]);
  for(const i of [1,2])await pool.query("INSERT INTO videos(subject_id,scholar_user_id,approved,title,description,sequence_index,video_url,is_free) VALUES(?,?,0,?,'Synthetic lesson',?,?,?)",[subjectId,scholarId,'Lesson '+i,i,'https://vimeo.com/'+(subjectId*10+i),i===1?1:0]);
  return {subjectId,scholarId,offeringId};
 }
 async function history(sc,count=99,{verified=true,environment='live'}={}){
  const facts=[];for(let i=1;i<=count;i++){
   const buyer=100000+sc.subjectId*100+i;await pool.query("INSERT INTO users(id,fname,lname,email) VALUES(?,'Synthetic','Historical',?)",[buyer,buyer+'@example.invalid']);
   const ref='historical-'+sc.subjectId+'-'+i,[r]=await pool.query("INSERT INTO subject_purchases(buyer_user_id,subject_id,scholar_id,amount,currency,transaction_id,created_at,access_expires_at,is_access_active) VALUES(?,?,?,6,'EUR',?,UTC_TIMESTAMP(),DATE_ADD(UTC_TIMESTAMP(),INTERVAL 5 MONTH),1)",[buyer,sc.subjectId,sc.scholarId,ref]);
   const rate=i<=100?70:50;facts.push({purchase_id:Number(r.insertId),subject_id:sc.subjectId,scholar_id:sc.scholarId,sale_ordinal:i,provider:'stripe',entity:'UNICLIPS_OY',merchant_account:'fixture-stripe',environment,provider_reference:ref,provider_transaction_id:ref,currency:'EUR',gross_minor:600,scholar_rate:rate,scholar_minor:600*rate/100,source_kind:'audited_opening',source_key:ref,evidence_digest:'e'.repeat(64)});
  }
  if(verified){const keys=crypto.generateKeyPairSync('ed25519'),payload=JSON.stringify({subjectId:sc.subjectId,scholarId:sc.scholarId,reviewVersion:1,reviewId:crypto.randomUUID(),sourceRevision:'synthetic-preexisting-reviewed-history',writerMode:'legacy_verified',facts});
   await H.createAuditImporter({pool,publicKey:keys.publicKey,verifyProvenance:async()=>true})({payload,signature:crypto.sign(null,Buffer.from(payload),keys.privateKey).toString('base64')});}
  return facts;
 }
 async function composition({off=false,controlsOff=false,merchantAccount='100043'}={}){
  const meta=await require('../../src/services/paystackNigeria/liveReadiness').metadata(pool),f=F.inputs({meta,patch:{merchantAccount},envPatch:{...(off?{PAYSTACK_NG_COMMERCIAL_ENABLED:'disabled'}:{}),...(controlsOff?{PAYSTACK_NG_LIVE_CHECKOUT:'disabled',PAYSTACK_NG_VERIFICATION:'disabled',PAYSTACK_NG_WEBHOOKS:'disabled'}:{})}});
  await pool.query('INSERT INTO paystack_ng_commercial_controls(id,release_digest,enabled) VALUES(1,?,?) ON DUPLICATE KEY UPDATE release_digest=VALUES(release_digest),enabled=VALUES(enabled),revision=revision+1',[require('../../src/services/paystackNigeria/transportConfig').digest(JSON.stringify(f.authorization)),off?0:1]);
  const calls=[],records=new Map(),fault={match:null,after:false,commitLost:false,pause:null};let connectionsChecked=0,releaseReady,waitReady=false;
  const queryText=sql=>typeof sql==='string'?sql:sql.sql;
  const workflowPool={query:pool.query.bind(pool),async getConnection(){const c=await pool.getConnection();let changed=false;return new Proxy(c,{get(t,k){
   if(k==='query')return async(sql,args)=>{const text=queryText(sql);if(fault.disconnectMatch&&text.includes(fault.disconnectMatch)){fault.disconnectMatch=null;t.destroy();throw Error('SYNTHETIC_CONNECTION_LOST');}if(fault.pause&&text.includes(fault.pause.match)){const p=fault.pause;fault.pause=null;p.started();await p.wait;}
    const hit=fault.match&&text.includes(fault.match)&&(!fault.action||args?.[1]===fault.action);if(hit&&!fault.after){fault.match=null;throw Error('SYNTHETIC_INTERRUPTION');}const result=await t.query(sql,args);if(text.includes('INSERT INTO paystack_ng_offerings'))changed=true;if(hit){fault.match=null;throw Error('SYNTHETIC_INTERRUPTION');}return result;};
   if(k==='commit')return async()=>{await t.commit();if(fault.commitLost&&changed){fault.commitLost=false;throw Error('SYNTHETIC_LOST_COMMIT_ACK');}};
   const v=t[k];return typeof v==='function'?v.bind(t):v;
  }});}};
  const transport=async(method,url,auth,body)=>{
   a.equal(auth,'Bearer '+f.secret);calls.push({method,url});
   if(method==='POST'){
    a.equal(body.amount,'150000');a.equal(body.currency,'NGN');const [[r]]=await pool.query('SELECT id FROM paystack_ng_orders WHERE reference=?',[body.reference]);
    const s=require('../../src/services/paystackNigeria/store').createMysqlStore({pool,legalContracts:{bind:async()=>{}},legalConfirmations:{purchase:async()=>{}},schemaMetadata:meta,resolveHistoricalSales:R.historicalResolver(f.config())});
    const o=await s.readOrder(r.id);records.set(o.reference,{o,email:body.email,id:String(9007199254740993n+BigInt(++providerSequence))});
    return {data:{status:true,data:{reference:o.reference,authorization_url:'https://checkout.paystack.com/fixture',access_code:'synthetic'}},digest:'a'.repeat(64)};
   }
   const r=records.get(decodeURIComponent(url.slice(url.lastIndexOf('/')+1)));a(r);return {data:response(r.o,r.email,{domain:'live',integration:Number(merchantAccount),id:r.id}),digest:'b'.repeat(64)};
  };
  const make=async()=>{const ctrl=R.createControl({env:f.env,pool,sourceDigest:()=>f.identity.source,
   wrapPool:()=>({query:pool.query.bind(pool),getConnection:pool.getConnection.bind(pool),async assertConnection(c){const [[r]]=await c.query('SELECT DATABASE() AS db');a(/^uniclips_redelivery_test_[a-f0-9]{12}$/.test(r.db));connectionsChecked++;}}),
   createService:o=>require('../../src/services/paystackNigeria/checkoutService').createCheckoutService({...o,transport,ledgerStore:require('../../src/services/paystackNigeria/store').createMysqlStore({pool:o.pool,schemaMetadata:meta,commercialEligibility:true,resolveHistoricalSales:R.historicalResolver(f.config()),transactionGuard:db=>o.writerPolicy.assertSafe(db),legalContracts:{bind:async()=>{}},legalConfirmations:{purchase:async()=>{}}})})});await ctrl.initialize();return ctrl;};
  const ctrl=await make(),payments=ctrl.publication(),readiness={async read(){if(waitReady){waitReady=false;await new Promise(r=>releaseReady=r);}return {state:'READY',policyVerified:true};}};
  const workflow=require('../../src/services/courseWorkflow').createCourseWorkflow(workflowPool,readiness,{payments});
  const actor=id=>({id,roles:[]}),submit=sc=>workflow.transition(actor(sc.scholarId),sc.offeringId,'submit');
  const publish=(sc,actorId=3,extra={})=>workflow.transition(actor(actorId),sc.offeringId,'publish',{confirmation:'PUBLISH COURSE '+sc.offeringId,count:2,...extra});
  const buy=async(sc,buyer=14)=>{const api=ctrl.runtime(),o=await api.checkout({buyerId:buyer,subjectId:sc.subjectId,scholarId:sc.scholarId,idempotencyKey:crypto.randomUUID()});await api.verify(o.orderId,buyer);return o;};
  return {f,ctrl,workflow,make,submit,publish,buy,calls,fault,connectionsChecked:()=>connectionsChecked,
   blockReadiness(){waitReady=true;},releaseReadiness:()=>releaseReady?.(),readinessBlocked:()=>!!releaseReady};
 }
 async function snapshot(sc){const out={};for(const table of ['subject_purchases','paystack_ng_offerings','course_sale_audits','course_sale_proofs','paystack_ng_orders','paystack_ng_allocations','paystack_ng_sale_counters']){
  const [rows]=await pool.query('SELECT * FROM '+table+' WHERE subject_id=? AND scholar_id=?',[sc.subjectId,sc.scholarId]);out[table]=rows.map(r=>JSON.stringify(r)).sort();}
  return out;}
 return {...db,scope,history,composition,snapshot};
}
module.exports={database};
