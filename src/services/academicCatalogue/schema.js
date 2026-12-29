'use strict';
// Additive DDL only. Importing this module never connects to a database.
// A programme can exist without a fabricated subject. Provenance identities
// are independent of course codes and customer-facing titles.
const options='ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin';
const statements=[
 `CREATE TABLE academic_catalogue_programmes (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  university_id INT NOT NULL,
  source_key CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  undergraduate_key CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  name VARCHAR(500) NOT NULL,
  source_evidence JSON NOT NULL,
  import_sha256 CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY academic_programme_source (source_key),
  UNIQUE KEY academic_programme_university (university_id,name),
  FOREIGN KEY (university_id) REFERENCES universities(id)
 ) ${options}`,
 `CREATE TABLE academic_catalogue_courses (
  subject_id INT NOT NULL PRIMARY KEY,
  programme_id INT NOT NULL,
  source_key CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  shared_key CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
  source_evidence JSON NOT NULL,
  import_sha256 CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY academic_course_source (source_key),
  KEY academic_course_programme (programme_id),
  KEY academic_course_shared (shared_key),
  FOREIGN KEY (subject_id) REFERENCES subjects(id),
  FOREIGN KEY (programme_id) REFERENCES academic_catalogue_programmes(id)
 ) ${options}`
];
const indexes=['CREATE INDEX academic_subject_scope ON subjects(university_id,degree_programmes,name)'];
// Existing character set, collation, nullability and defaults are preserved.
// Full programme names must fit every existing account/application path.
const compatibility=[
 'ALTER TABLE users MODIFY degree_programme VARCHAR(500) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NULL DEFAULT NULL',
 'ALTER TABLE scholar_profile MODIFY degree VARCHAR(500) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NOT NULL',
 'ALTER TABLE scholar_subjects MODIFY degree VARCHAR(500) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NOT NULL'
];
module.exports={statements,indexes,compatibility};
