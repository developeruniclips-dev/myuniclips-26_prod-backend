'use strict';
const {hash,deny}=require('./liveConfiguration');
// Additive migration only. Never executed by startup; no existing rows are changed.
const statements=[`CREATE TABLE paystack_ng_commercial_controls (
 id TINYINT NOT NULL PRIMARY KEY CHECK(id=1),
 release_digest CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 enabled TINYINT NOT NULL DEFAULT 0 CHECK(enabled IN (0,1)),
 revision BIGINT NOT NULL DEFAULT 1 CHECK(revision>0),
 updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin`,...require('../nigeriaPayouts/schema').statements,...require('../nigeriaFinance/schema').statements];
const schemaDigest=()=>hash(JSON.stringify([...require('./liveSchema').statements,...statements]));
function requireSchema(m){
 require('./liveSchema').requireLiveSchema(m);
 const t='paystack_ng_commercial_controls',cols=m.columns||{};
 if(m.tables?.[t]?.engine!=='InnoDB'||!(m.uniqueKeys?.[t]||[]).some(k=>JSON.stringify(k)==='["id"]')||
   cols[t+'.id']?.type!=='tinyint'||cols[t+'.id']?.nullable!==false||
   cols[t+'.release_digest']?.type!=='char'||cols[t+'.release_digest']?.length!==64||cols[t+'.release_digest']?.nullable!==false||
   cols[t+'.enabled']?.type!=='tinyint'||cols[t+'.enabled']?.nullable!==false||
   cols[t+'.revision']?.type!=='bigint'||cols[t+'.revision']?.nullable!==false||
   cols[t+'.release_digest']?.collation!=='ascii_bin'||
   cols[t+'.updated_at']?.type!=='datetime'||cols[t+'.updated_at']?.nullable!==false)
   deny('PAYSTACK_COMMERCIAL_SCHEMA_REQUIRED');
 const checks=(m.checks||[]).filter(c=>c.table===t&&c.enforced==='YES').map(c=>
  typeof c.clause==='string'&&c.clause.length<256?c.clause.replace(/[()`\s]/g,'').toLowerCase():'');
 for(const exact of ['id=1','enabledin0,1','revision>0'])
  if(!checks.includes(exact))deny('PAYSTACK_COMMERCIAL_SCHEMA_REQUIRED');
 return m;
}
module.exports={statements,schemaDigest,requireSchema};
