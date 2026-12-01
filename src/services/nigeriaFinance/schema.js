'use strict';
const statements=[
`CREATE TABLE ng_finance_cases (
 id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
 kind VARCHAR(30) NOT NULL, order_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
 payout_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL, scholar_id INT NULL,
 support_case_id INT NULL, state VARCHAR(30) NOT NULL DEFAULT 'open', severity VARCHAR(12) NOT NULL,
 assigned_to INT NULL, created_by INT NOT NULL, version INT NOT NULL DEFAULT 1,
 reason TEXT NOT NULL, created_at DATETIME(3) NOT NULL, updated_at DATETIME(3) NOT NULL,
 INDEX finance_queue(state,updated_at,id), INDEX finance_order(order_id), INDEX finance_scholar(scholar_id),
 FOREIGN KEY(created_by) REFERENCES users(id), FOREIGN KEY(assigned_to) REFERENCES users(id)
) ENGINE=InnoDB`,
`CREATE TABLE ng_finance_actions (
 id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
 case_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 kind VARCHAR(30) NOT NULL, state VARCHAR(30) NOT NULL DEFAULT 'proposed', version INT NOT NULL DEFAULT 1,
 proposed_by INT NOT NULL, authorized_by INT NULL, amount_minor BIGINT NULL,
 provider_id VARCHAR(40) NULL, input JSON NOT NULL, attempted_at DATETIME(3) NULL,
 evidence_digest CHAR(64) NULL, last_checked_at DATETIME(3) NULL, created_at DATETIME(3) NOT NULL, updated_at DATETIME(3) NOT NULL,
 UNIQUE KEY finance_provider(kind,provider_id), INDEX finance_action_case(case_id,id),
 FOREIGN KEY(case_id) REFERENCES ng_finance_cases(id), FOREIGN KEY(proposed_by) REFERENCES users(id)
) ENGINE=InnoDB`,
`CREATE TABLE ng_finance_events (
 id BIGINT AUTO_INCREMENT PRIMARY KEY, case_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 actor_id INT NULL, actor_roles VARCHAR(100) NOT NULL, action VARCHAR(80) NOT NULL,
 previous_state VARCHAR(30) NULL, resulting_state VARCHAR(30) NULL,
 reason TEXT NOT NULL, evidence_digest CHAR(64) NULL, details JSON NOT NULL, created_at DATETIME(3) NOT NULL,
 INDEX finance_audit(case_id,id), FOREIGN KEY(case_id) REFERENCES ng_finance_cases(id)
) ENGINE=InnoDB`,
`CREATE TABLE ng_finance_effects (
 source_kind VARCHAR(20) NOT NULL, source_id VARCHAR(40) NOT NULL,
 order_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 gross_minor BIGINT NOT NULL CHECK(gross_minor>0), scholar_minor BIGINT NOT NULL CHECK(scholar_minor>=0),
 evidence_digest CHAR(64) NOT NULL, created_at DATETIME(3) NOT NULL,
 PRIMARY KEY(source_kind,source_id), INDEX finance_effect_order(order_id),
 FOREIGN KEY(order_id) REFERENCES paystack_ng_orders(id)
) ENGINE=InnoDB`,
`CREATE TABLE ng_finance_evidence (
 id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
 case_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 kind VARCHAR(30) NOT NULL, document_digest CHAR(64) NOT NULL, document_reference VARCHAR(200) NOT NULL,
 entry_reference VARCHAR(120) NOT NULL, amount_minor BIGINT NOT NULL CHECK(amount_minor>=0),
 entry_date DATE NOT NULL, currency CHAR(3) NOT NULL DEFAULT 'NGN', recorded_by INT NOT NULL,
 confirmed_by INT NULL, state VARCHAR(20) NOT NULL DEFAULT 'proposed', version INT NOT NULL DEFAULT 1,
 created_at DATETIME(3) NOT NULL, UNIQUE KEY finance_statement_entry(document_digest,entry_reference), UNIQUE KEY finance_source_entry(kind,entry_reference),
 FOREIGN KEY(case_id) REFERENCES ng_finance_cases(id)
) ENGINE=InnoDB`,
`CREATE TABLE ng_finance_bank_changes (
 case_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
 scholar_id INT NOT NULL, original_destination CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 original_revision INT NOT NULL, state VARCHAR(30) NOT NULL DEFAULT 'requested',
 wait_working_days INT NOT NULL CHECK(wait_working_days>=2), calendar JSON NOT NULL,
 not_before DATETIME(3) NOT NULL, notification_id CHAR(36) NOT NULL, authorized_by INT NULL, authorized_at DATETIME(3) NULL,
 challenge_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
 created_at DATETIME(3) NOT NULL, updated_at DATETIME(3) NOT NULL,
 INDEX finance_change_scholar(scholar_id,state), FOREIGN KEY(case_id) REFERENCES ng_finance_cases(id)
) ENGINE=InnoDB`,
`CREATE TABLE ng_finance_sensitive (
 action_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
 cipher MEDIUMTEXT NULL, expires_at DATETIME(3) NOT NULL,
 FOREIGN KEY(action_id) REFERENCES ng_finance_actions(id)
) ENGINE=InnoDB`,
`CREATE TABLE ng_finance_inbox (
 digest CHAR(64) PRIMARY KEY, order_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL, event_type VARCHAR(60) NOT NULL, reference VARCHAR(100) NOT NULL,
 state VARCHAR(20) NOT NULL DEFAULT 'pending', lease_until DATETIME(3) NULL,
 attempts INT NOT NULL DEFAULT 0, created_at DATETIME(3) NOT NULL,
 INDEX finance_inbox(state,created_at)
) ENGINE=InnoDB`
];
const unique={ng_finance_cases:[['id']],ng_finance_actions:[['id'],['kind','provider_id']],ng_finance_events:[['id']],ng_finance_effects:[['source_kind','source_id']],ng_finance_evidence:[['id'],['document_digest','entry_reference'],['kind','entry_reference']],ng_finance_bank_changes:[['case_id']],ng_finance_sensitive:[['action_id']],ng_finance_inbox:[['digest']]};
function requireSchema(metadata){for(const [table,keys]of Object.entries(unique)){if(metadata.tables?.[table]?.engine!=='InnoDB'||keys.some(key=>!metadata.uniqueKeys?.[table]?.some(actual=>JSON.stringify(actual)===JSON.stringify(key))))throw Object.assign(Error('Nigerian finance schema required'),{code:'NG_FINANCE_SCHEMA_REQUIRED',status:503});}return metadata;}
module.exports={statements,requireSchema};
