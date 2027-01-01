-- iCanDiscover SQLite initial schema (dev & automated test adapter)
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NULL,
  avatar_url TEXT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_login_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS roadmaps (
  id TEXT PRIMARY KEY,
  user_id TEXT NULL,
  guest_session_id TEXT NULL,
  share_token TEXT NULL UNIQUE,
  is_public_share INTEGER NOT NULL DEFAULT 0,
  topic TEXT NOT NULL,
  topic_normalized TEXT NOT NULL,
  language TEXT NOT NULL DEFAULT 'en',
  level TEXT NOT NULL DEFAULT 'beginner',
  depth_mode TEXT NOT NULL DEFAULT 'standard' CHECK (depth_mode IN ('express', 'standard')),
  title TEXT NOT NULL,
  graph_json TEXT NOT NULL,
  progress_pct INTEGER NOT NULL DEFAULT 0,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_roadmaps_user_updated ON roadmaps (user_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_roadmaps_guest ON roadmaps (guest_session_id);

CREATE TABLE IF NOT EXISTS module_contents (
  cache_key TEXT PRIMARY KEY,
  endpoint TEXT NOT NULL,
  topic_normalized TEXT NOT NULL,
  module_title TEXT NULL,
  language TEXT NOT NULL,
  is_demo_seed INTEGER NOT NULL DEFAULT 0,
  content_json TEXT NOT NULL,
  sources_json TEXT NULL,
  hit_count INTEGER NOT NULL DEFAULT 0,
  expires_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_cache_lookup ON module_contents (endpoint, topic_normalized, language);
CREATE INDEX IF NOT EXISTS idx_cache_expires ON module_contents (expires_at);

CREATE TABLE IF NOT EXISTS quiz_attempts (
  id TEXT PRIMARY KEY,
  roadmap_id TEXT NOT NULL,
  module_id TEXT NOT NULL,
  score_pct INTEGER NOT NULL,
  answers_json TEXT NOT NULL,
  failed_concepts_json TEXT NOT NULL,
  remediation_triggered INTEGER NOT NULL DEFAULT 0,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (roadmap_id) REFERENCES roadmaps(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_attempts_roadmap_module ON quiz_attempts (roadmap_id, module_id);

CREATE TABLE IF NOT EXISTS rate_limits (
  bucket_key TEXT PRIMARY KEY,
  hits INTEGER NOT NULL DEFAULT 1,
  expires_at DATETIME NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_rate_expires ON rate_limits (expires_at);

CREATE TABLE IF NOT EXISTS system_cache (
  cache_key TEXT PRIMARY KEY,
  payload_json TEXT NOT NULL,
  expires_at DATETIME NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_syscache_expires ON system_cache (expires_at);

CREATE TABLE IF NOT EXISTS pipeline_metrics (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  endpoint TEXT NOT NULL,
  model_used TEXT NOT NULL,
  cache_hit INTEGER NOT NULL DEFAULT 0,
  latency_ms INTEGER NOT NULL DEFAULT 0,
  prompt_tokens INTEGER NOT NULL DEFAULT 0,
  cached_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  thought_tokens INTEGER NOT NULL DEFAULT 0,
  tools_used_json TEXT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_metrics_created ON pipeline_metrics (created_at);
