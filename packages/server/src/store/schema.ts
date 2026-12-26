export const schema = (kind: 'sqlite' | 'postgres') => {
  const serial = kind === 'sqlite' ? 'INTEGER PRIMARY KEY AUTOINCREMENT' : 'BIGSERIAL PRIMARY KEY';
  return `
CREATE TABLE IF NOT EXISTS server_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, username TEXT NOT NULL ${kind === 'sqlite' ? 'UNIQUE COLLATE NOCASE' : ''}, display_name TEXT NOT NULL, email TEXT,
  password_hash TEXT, role TEXT NOT NULL, status TEXT NOT NULL, auth_provider TEXT NOT NULL DEFAULT 'local',
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, last_login_at TEXT);
CREATE TABLE IF NOT EXISTS sessions (id_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), csrf TEXT NOT NULL, created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL, last_seen_at TEXT NOT NULL, ip TEXT, user_agent TEXT, revoked_at TEXT);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);
CREATE TABLE IF NOT EXISTS api_tokens (id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), name TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE,
  prefix TEXT NOT NULL, created_at TEXT NOT NULL, expires_at TEXT, last_used_at TEXT, revoked_at TEXT, device TEXT);
CREATE TABLE IF NOT EXISTS invites (id TEXT PRIMARY KEY, token_hash TEXT NOT NULL UNIQUE, role TEXT NOT NULL, created_by TEXT NOT NULL, created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL, used_at TEXT, used_by TEXT, revoked_at TEXT, note TEXT);
CREATE TABLE IF NOT EXISTS agent_invites (id TEXT PRIMARY KEY, token_hash TEXT NOT NULL UNIQUE, project_id TEXT NOT NULL, agent_name TEXT NOT NULL, title TEXT, created_by TEXT NOT NULL,
  created_at TEXT NOT NULL, expires_at TEXT NOT NULL, used_at TEXT, revoked_at TEXT, note TEXT);
CREATE TABLE IF NOT EXISTS agent_credentials (id TEXT PRIMARY KEY, token_hash TEXT NOT NULL UNIQUE, prefix TEXT NOT NULL, project_id TEXT NOT NULL, member_id TEXT NOT NULL, agent_name TEXT NOT NULL,
  invite_id TEXT NOT NULL, created_at TEXT NOT NULL, expires_at TEXT, last_used_at TEXT, last_ip TEXT, revoked_at TEXT);
CREATE TABLE IF NOT EXISTS project_access (project_id TEXT NOT NULL, user_id TEXT NOT NULL REFERENCES users(id), role TEXT NOT NULL, member_id TEXT,
  granted_by TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY (project_id, user_id));
CREATE TABLE IF NOT EXISTS chat_owners (chat_id TEXT PRIMARY KEY, user_id TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS automation_owners (automation_id TEXT PRIMARY KEY, user_id TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS turn_actors (id ${serial}, chat_id TEXT NOT NULL, user_id TEXT NOT NULL, source TEXT NOT NULL, request_id TEXT, at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS turn_actors_chat ON turn_actors(chat_id, at);
CREATE TABLE IF NOT EXISTS audit (seq ${serial}, at TEXT NOT NULL, actor TEXT NOT NULL, action TEXT NOT NULL, target TEXT,
  detail TEXT NOT NULL, prev_hash TEXT NOT NULL, hash TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS secrets (id TEXT PRIMARY KEY, cipher TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS connectors (id TEXT PRIMARY KEY, type TEXT NOT NULL, name TEXT NOT NULL UNIQUE, owner_user_id TEXT NOT NULL, scope TEXT NOT NULL,
  project_id TEXT, enabled INTEGER NOT NULL, mode TEXT NOT NULL, secret_refs TEXT NOT NULL, config_json TEXT NOT NULL, webhook_public_id TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS connector_health (connector_id TEXT PRIMARY KEY REFERENCES connectors(id) ON DELETE CASCADE, state TEXT NOT NULL, last_event_at TEXT,
  last_error TEXT, latency_ms INTEGER, reconnects INTEGER NOT NULL DEFAULT 0, checked_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS routing_rules (id TEXT PRIMARY KEY, connector_id TEXT NOT NULL REFERENCES connectors(id) ON DELETE CASCADE, priority INTEGER NOT NULL,
  match_json TEXT NOT NULL, action_json TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS identity_links (connector_id TEXT NOT NULL REFERENCES connectors(id) ON DELETE CASCADE, external_id TEXT NOT NULL, user_id TEXT NOT NULL,
  verified_by TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY (connector_id, external_id));
CREATE TABLE IF NOT EXISTS connector_events (id TEXT PRIMARY KEY, connector_id TEXT NOT NULL, ts TEXT NOT NULL, direction TEXT NOT NULL, external_id TEXT,
  conversation TEXT, chat_id TEXT, run_id TEXT, status TEXT NOT NULL, detail TEXT);
CREATE INDEX IF NOT EXISTS connector_events_ts ON connector_events(connector_id, ts);
CREATE TABLE IF NOT EXISTS connector_threads (connector_id TEXT NOT NULL REFERENCES connectors(id) ON DELETE CASCADE, conversation_key TEXT NOT NULL, chat_id TEXT NOT NULL,
  task_id TEXT, created_at TEXT NOT NULL, PRIMARY KEY (connector_id, conversation_key));
`;
}

export const VERSION = '2';
// Seed once inside the store-open transaction, before the first user can be created.
// Populated pre-policy organisations keep the capabilities they already had.
export const seedTeamPolicy = `INSERT INTO server_meta(key,value)
  VALUES ('team.policy', CASE WHEN EXISTS (SELECT 1 FROM users)
    THEN '{"personalAgents":true,"showModelControls":true}'
    ELSE '{"personalAgents":false,"showModelControls":false}' END)
  ON CONFLICT(key) DO NOTHING`;
export function checkVersion(version: unknown): void {
  if (version != null && version !== '1' && version !== VERSION) throw new Error('Unsupported Muster Server database schema. Check your server version.');
}
export const markMigrated = `INSERT INTO server_meta(key,value) VALUES ('schema_version','${VERSION}') ON CONFLICT(key) DO UPDATE SET value=excluded.value`;
