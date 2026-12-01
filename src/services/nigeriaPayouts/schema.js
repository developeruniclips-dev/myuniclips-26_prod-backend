'use strict';
// Additive, explicitly reviewed migration only. Never executed by startup.
const statements=[
 `CREATE TABLE ng_payout_policies (
 policy_digest CHAR(64) PRIMARY KEY, policy JSON NOT NULL, release_digest CHAR(64) NOT NULL,
 approval_reference VARCHAR(200) NOT NULL, first_used_at DATETIME(3) NOT NULL
 ) ENGINE=InnoDB`,
 `CREATE TABLE ng_payout_accounts (
 scholar_id INT PRIMARY KEY, merchant VARCHAR(32) NOT NULL, environment VARCHAR(8) NOT NULL,
 revision BIGINT NOT NULL DEFAULT 1, security_hold TINYINT NOT NULL DEFAULT 0 CHECK(security_hold IN (0,1)), hold_reason VARCHAR(100) NULL,
 FOREIGN KEY(scholar_id) REFERENCES users(id)
 ) ENGINE=InnoDB`,
 `CREATE TABLE ng_payout_releases (
 id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
 order_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 scholar_id INT NOT NULL, amount_minor BIGINT NOT NULL CHECK(amount_minor>0),
 policy_digest CHAR(64) NOT NULL, actor_id INT NULL, note VARCHAR(1000) NOT NULL,
 created_at DATETIME(3) NOT NULL, FOREIGN KEY(order_id) REFERENCES paystack_ng_allocations(order_id),
 FOREIGN KEY(scholar_id) REFERENCES users(id), FOREIGN KEY(actor_id) REFERENCES users(id),
 INDEX release_scholar(scholar_id,order_id)
 ) ENGINE=InnoDB`,
 `CREATE TABLE ng_payout_batches (
 id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
 cycle_date DATE NOT NULL, policy_digest CHAR(64) NOT NULL, calendar_digest CHAR(64) NOT NULL,
 created_at DATETIME(3) NOT NULL, UNIQUE KEY payout_cycle(cycle_date,policy_digest)
 ) ENGINE=InnoDB`,
 `CREATE TABLE ng_payouts (
 id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
 request_key CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
 reference VARCHAR(50) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
 scholar_id INT NOT NULL, merchant VARCHAR(32) NOT NULL, environment VARCHAR(8) NOT NULL,
 entity VARCHAR(40) NOT NULL CHECK(entity='UNICLIPS_NIGERIA_LIMITED'),
 provider VARCHAR(16) NOT NULL CHECK(provider='paystack'), currency CHAR(3) NOT NULL CHECK(currency='NGN'),
 destination_id CHAR(36) NOT NULL, destination_revision INT UNSIGNED NOT NULL,
 recipient_code VARCHAR(100) NOT NULL, destination_fingerprint CHAR(64) NOT NULL,
 bank_name VARCHAR(120) NOT NULL, account_last4 CHAR(4) NOT NULL,
 amount_minor BIGINT NOT NULL CHECK(amount_minor>0), fee_budget_minor BIGINT NOT NULL CHECK(fee_budget_minor>=0),
 policy_digest CHAR(64) NOT NULL, release_digest CHAR(64) NOT NULL,
 state VARCHAR(24) NOT NULL CHECK(state IN ('proposed','reserved','uncertain','otp','pending','success','failed','reversed','cancelled','review')),
 batch_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL, scheduled_date DATE NULL,
 policy_snapshot JSON NOT NULL, proposed_by INT NULL, authorized_by INT NULL, attempted_at DATETIME(3) NULL,
 transfer_code VARCHAR(100) NULL, actual_fee_minor BIGINT NULL CHECK(actual_fee_minor>=0),
 bank_receipt_state VARCHAR(16) NOT NULL DEFAULT 'unconfirmed' CHECK(bank_receipt_state IN ('unconfirmed','confirmed','contested')),
 version BIGINT NOT NULL DEFAULT 1, created_at DATETIME(3) NOT NULL, updated_at DATETIME(3) NOT NULL,
 FOREIGN KEY(scholar_id) REFERENCES users(id), FOREIGN KEY(proposed_by) REFERENCES users(id),
 FOREIGN KEY(authorized_by) REFERENCES users(id), FOREIGN KEY(batch_id) REFERENCES ng_payout_batches(id),
 UNIQUE KEY payout_batch_scholar(batch_id,scholar_id), INDEX payout_pending(state,updated_at), INDEX payout_owner(scholar_id,created_at)
 ) ENGINE=InnoDB`,
 `CREATE TABLE ng_payout_items (
 payout_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 order_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 amount_minor BIGINT NOT NULL CHECK(amount_minor>0), PRIMARY KEY(payout_id,order_id),
 FOREIGN KEY(payout_id) REFERENCES ng_payouts(id), FOREIGN KEY(order_id) REFERENCES paystack_ng_allocations(order_id),
 INDEX payout_allocation(order_id)
 ) ENGINE=InnoDB`,
 `CREATE TABLE ng_payout_events (
 id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY, payout_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
 scholar_id INT NOT NULL, actor_id INT NULL, action VARCHAR(64) NOT NULL,
 evidence_digest CHAR(64) NULL, details JSON NOT NULL, created_at DATETIME(3) NOT NULL,
 FOREIGN KEY(payout_id) REFERENCES ng_payouts(id), FOREIGN KEY(scholar_id) REFERENCES users(id),
 FOREIGN KEY(actor_id) REFERENCES users(id), INDEX payout_event_owner(scholar_id,id)
 ) ENGINE=InnoDB`,
 `CREATE TABLE ng_payout_proofs (
 token_hash CHAR(64) PRIMARY KEY, actor_id INT NOT NULL, session_hash CHAR(64) NOT NULL,
 email_hash CHAR(64) NOT NULL, action_digest CHAR(64) NOT NULL,
 expires_at DATETIME(3) NOT NULL, used_at DATETIME(3) NULL, FOREIGN KEY(actor_id) REFERENCES users(id)
 ) ENGINE=InnoDB`,
 `CREATE TABLE ng_payout_webhooks (
 digest CHAR(64) PRIMARY KEY, reference VARCHAR(50) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 event_type VARCHAR(32) NOT NULL, state VARCHAR(16) NOT NULL DEFAULT 'pending',
 attempts INT NOT NULL DEFAULT 0, lease_until DATETIME(3) NULL, created_at DATETIME(3) NOT NULL,
 INDEX payout_hook_pending(state,lease_until)
 ) ENGINE=InnoDB`
];
function requireSchema(m){
 const keys={ng_payout_policies:[['policy_digest']],ng_payout_accounts:[['scholar_id']],ng_payout_releases:[['id']],ng_payout_batches:[['id'],['cycle_date','policy_digest']],ng_payouts:[['id'],['request_key'],['reference'],['batch_id','scholar_id']],ng_payout_items:[['payout_id','order_id']],ng_payout_events:[['id']],ng_payout_proofs:[['token_hash']],ng_payout_webhooks:[['digest']],ng_bank_profiles:[['scholar_id']],ng_bank_destinations:[['id'],['merchant','environment','recipient_code']]};
 for(const [t,unique]of Object.entries(keys))if(m.tables?.[t]?.engine!=='InnoDB'||unique.some(k=>!(m.uniqueKeys?.[t]||[]).some(found=>JSON.stringify(found)===JSON.stringify(k))))require('./security').fail('SCHEMA_REQUIRED',503);
 for(const sql of statements){const table=/CREATE TABLE (\w+)/.exec(sql)[1];for(const line of sql.split('\n'))for(const match of line.matchAll(/(?:^|, )([a-z_]+) (?:CHAR|VARCHAR|INT|BIGINT|TINYINT|DATETIME|JSON)/g))if(!m.columns?.[table+'.'+match[1]])require('./security').fail('SCHEMA_REQUIRED',503);}
 if(!m.columns?.['ng_payout_accounts.revision'])require('./security').fail('SCHEMA_REQUIRED',503);return m;
}
module.exports={statements,requireSchema};
