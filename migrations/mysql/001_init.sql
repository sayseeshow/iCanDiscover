-- iCanDiscover MySQL / MariaDB initial schema

CREATE TABLE IF NOT EXISTS users (
  id VARCHAR(128) PRIMARY KEY,
  email VARCHAR(255) NOT NULL,
  name VARCHAR(255) NULL,
  avatar_url VARCHAR(512) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_login_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_users_email (email)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS roadmaps (
  id CHAR(36) PRIMARY KEY,
  user_id VARCHAR(128) NULL,
  guest_session_id CHAR(36) NULL,
  share_token VARCHAR(32) NULL,
  is_public_share TINYINT(1) NOT NULL DEFAULT 0,
  topic VARCHAR(500) NOT NULL,
  topic_normalized VARCHAR(255) NOT NULL,
  language VARCHAR(10) NOT NULL DEFAULT 'en',
  level VARCHAR(32) NOT NULL DEFAULT 'beginner',
  depth_mode ENUM('express', 'standard') NOT NULL DEFAULT 'standard',
  title VARCHAR(255) NOT NULL,
  graph_json JSON NOT NULL,
  progress_pct TINYINT UNSIGNED NOT NULL DEFAULT 0,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_roadmaps_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  UNIQUE KEY uq_roadmaps_share (share_token),
  INDEX idx_roadmaps_user_updated (user_id, updated_at DESC),
  INDEX idx_roadmaps_guest (guest_session_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS module_contents (
  cache_key CHAR(64) PRIMARY KEY,
  endpoint VARCHAR(32) NOT NULL,
  topic_normalized VARCHAR(255) NOT NULL,
  module_title VARCHAR(255) NULL,
  language VARCHAR(10) NOT NULL,
  is_demo_seed TINYINT(1) NOT NULL DEFAULT 0,
  content_json JSON NOT NULL,
  sources_json JSON NULL,
  hit_count INT UNSIGNED NOT NULL DEFAULT 0,
  expires_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_cache_lookup (endpoint, topic_normalized, language),
  INDEX idx_cache_expires (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS quiz_attempts (
  id CHAR(36) PRIMARY KEY,
  roadmap_id CHAR(36) NOT NULL,
  module_id VARCHAR(64) NOT NULL,
  score_pct TINYINT UNSIGNED NOT NULL,
  answers_json JSON NOT NULL,
  failed_concepts_json JSON NOT NULL,
  remediation_triggered TINYINT(1) NOT NULL DEFAULT 0,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_attempts_roadmap FOREIGN KEY (roadmap_id) REFERENCES roadmaps(id) ON DELETE CASCADE,
  INDEX idx_attempts_roadmap_module (roadmap_id, module_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS rate_limits (
  bucket_key VARCHAR(128) PRIMARY KEY,
  hits INT UNSIGNED NOT NULL DEFAULT 1,
  expires_at DATETIME NOT NULL,
  INDEX idx_rate_expires (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS system_cache (
  cache_key VARCHAR(128) PRIMARY KEY,
  payload_json JSON NOT NULL,
  expires_at DATETIME NOT NULL,
  INDEX idx_syscache_expires (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS pipeline_metrics (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  endpoint VARCHAR(32) NOT NULL,
  model_used VARCHAR(64) NOT NULL,
  cache_hit TINYINT(1) NOT NULL DEFAULT 0,
  latency_ms INT UNSIGNED NOT NULL DEFAULT 0,
  prompt_tokens INT UNSIGNED NOT NULL DEFAULT 0,
  cached_tokens INT UNSIGNED NOT NULL DEFAULT 0,
  output_tokens INT UNSIGNED NOT NULL DEFAULT 0,
  thought_tokens INT UNSIGNED NOT NULL DEFAULT 0,
  tools_used_json JSON NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_metrics_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
