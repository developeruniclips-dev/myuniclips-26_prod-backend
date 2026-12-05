-- Task 6 additive proposal. Execute only through a separately approved release.
-- No startup migration or default publication/acceptance is created.
CREATE TABLE legal_confirmations (
 id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
 source_key VARCHAR(160) NOT NULL UNIQUE, user_id INT NULL,
 recipient VARCHAR(254) NOT NULL, content_text MEDIUMTEXT NOT NULL,
 content_hash CHAR(64) NOT NULL, state VARCHAR(24) NOT NULL DEFAULT 'pending',
 created_at DATETIME(3) NOT NULL, attempted_at DATETIME(3) NULL,
 delivered_at DATETIME(3) NULL, provider_reference VARCHAR(200) NULL
) ENGINE=InnoDB;
CREATE TABLE privacy_dispositions (
 id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
 user_id INT NOT NULL, actor_id INT NOT NULL, support_case_id BIGINT UNSIGNED NOT NULL,
 action VARCHAR(40) NOT NULL, decision_reference VARCHAR(200) NOT NULL,
 details JSON NOT NULL, recorded_at DATETIME(3) NOT NULL
) ENGINE=InnoDB;
CREATE TABLE task6_fi_refunds (
 id CHAR(36) NOT NULL PRIMARY KEY, purchase_id INT NOT NULL,
 support_case_id BIGINT UNSIGNED NOT NULL, amount_minor BIGINT UNSIGNED NOT NULL,
 proposed_by INT NOT NULL, approved_by INT NULL, proposal_hash CHAR(64) NOT NULL,
 reason VARCHAR(1000) NOT NULL, state VARCHAR(24) NOT NULL,
 provider_id VARCHAR(100) NULL, created_at DATETIME(3) NOT NULL,
 attempted_at DATETIME(3) NULL, evidence_hash CHAR(64) NULL, reconciled_at DATETIME(3) NULL,
 KEY fi_purchase(purchase_id), UNIQUE KEY fi_refund_provider(provider_id)
) ENGINE=InnoDB;
CREATE TABLE legal_withdrawals (
 request_id CHAR(36) NOT NULL PRIMARY KEY, payload_hash CHAR(64) NOT NULL,
 customer_name VARCHAR(200) NOT NULL, contact_email VARCHAR(254) NOT NULL,
 contract_reference VARCHAR(100) NOT NULL, statement TEXT NOT NULL,
 received_at DATETIME(3) NOT NULL, support_case_id BIGINT UNSIGNED NULL,
 confirmation_state VARCHAR(24) NOT NULL DEFAULT 'pending',
 confirmation_attempted_at DATETIME(3) NULL, confirmed_at DATETIME(3) NULL
) ENGINE=InnoDB;
CREATE TABLE legal_registration_assertions (
 user_id INT NOT NULL PRIMARY KEY, eligible_16_plus BOOLEAN NOT NULL,
 recorded_at DATETIME(3) NOT NULL
) ENGINE=InnoDB;
CREATE TABLE financial_policy_publications (
 version VARCHAR(64) NOT NULL PRIMARY KEY, effective_at DATETIME(3) NOT NULL,
 snapshot JSON NOT NULL, approval_reference VARCHAR(200) NOT NULL
) ENGINE=InnoDB;
CREATE TABLE task6_order_contracts (
 provider VARCHAR(16) NOT NULL, order_id VARCHAR(100) NOT NULL,
 policy_version VARCHAR(64) NOT NULL, snapshot JSON NOT NULL,
 legal_acceptance_id BIGINT UNSIGNED NOT NULL,
 created_at DATETIME(3) NOT NULL,
 PRIMARY KEY(provider,order_id)
) ENGINE=InnoDB;
CREATE TABLE task6_refund_approvals (
 provider VARCHAR(16) NOT NULL, action_id VARCHAR(100) NOT NULL,
 order_id VARCHAR(100) NOT NULL, approved_at DATETIME(3) NOT NULL,
 approved_by INT NOT NULL, amount_minor BIGINT UNSIGNED NOT NULL,
 legitimate BOOLEAN NOT NULL, approval_reference VARCHAR(200) NOT NULL,
 PRIMARY KEY(provider,action_id)
) ENGINE=InnoDB;
CREATE TABLE task6_refund_effects (
 provider VARCHAR(16) NOT NULL, source_id VARCHAR(100) NOT NULL,
 order_id VARCHAR(100) NOT NULL, action_id VARCHAR(100) NOT NULL,
 gross_minor BIGINT UNSIGNED NOT NULL, scholar_minor BIGINT UNSIGNED NOT NULL,
 protected_earnings BOOLEAN NOT NULL, recorded_at DATETIME(3) NOT NULL,
 PRIMARY KEY(provider,source_id)
) ENGINE=InnoDB;
ALTER TABLE users ADD COLUMN closed_at DATETIME(3) NULL;
CREATE TABLE privacy_closures (
 user_id INT NOT NULL PRIMARY KEY, support_case_id BIGINT UNSIGNED NOT NULL,
 verified_by INT NOT NULL, identity_reference VARCHAR(200) NOT NULL,
 closed_at DATETIME(3) NOT NULL, review_state VARCHAR(40) NOT NULL,
 retention_decision MEDIUMTEXT NULL
) ENGINE=InnoDB;
CREATE TABLE legal_publications (
 document_id VARCHAR(24) NOT NULL, version VARCHAR(64) NOT NULL,
 content_hash CHAR(64) NOT NULL, content_text MEDIUMTEXT NOT NULL,
 effective_at DATETIME(3) NOT NULL, published_at DATETIME(3) NOT NULL,
 approval_reference VARCHAR(200) NOT NULL,
 PRIMARY KEY(document_id,version), UNIQUE KEY legal_effective(document_id,effective_at)
) ENGINE=InnoDB;
CREATE TABLE legal_operations (
 operation_id CHAR(36) NOT NULL PRIMARY KEY, user_id INT NOT NULL,
 context VARCHAR(24) NOT NULL, target VARCHAR(100) NOT NULL,
 state VARCHAR(24) NOT NULL, associated_id VARCHAR(100) NULL,
 created_at DATETIME(3) NOT NULL, completed_at DATETIME(3) NULL
) ENGINE=InnoDB;
CREATE TABLE legal_acceptances (
 id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
 user_id INT NOT NULL, document_id VARCHAR(24) NOT NULL, version VARCHAR(64) NOT NULL,
 content_hash CHAR(64) NOT NULL, accepted_at DATETIME(3) NOT NULL,
 market VARCHAR(8) NOT NULL, entity VARCHAR(100) NOT NULL,
 context VARCHAR(24) NOT NULL, operation_id VARCHAR(100) NOT NULL,
 associated_id VARCHAR(100) NULL,
 UNIQUE KEY legal_once(user_id,context,operation_id,document_id),
 FOREIGN KEY(document_id,version) REFERENCES legal_publications(document_id,version)
) ENGINE=InnoDB;
CREATE TABLE legal_cookie_choices (
 request_id CHAR(36) NOT NULL PRIMARY KEY,
 preference_id CHAR(36) NOT NULL, policy_version VARCHAR(64) NOT NULL,
 content_hash CHAR(64) NOT NULL, optional_analytics BOOLEAN NOT NULL,
 recorded_at DATETIME(3) NOT NULL,
 KEY cookie_retention(recorded_at)
) ENGINE=InnoDB;
