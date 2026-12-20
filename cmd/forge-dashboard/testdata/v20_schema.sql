CREATE TABLE api_tokens (
		id TEXT PRIMARY KEY,
		label TEXT NOT NULL,
		token_hash TEXT NOT NULL UNIQUE,
		created_at TIMESTAMP NOT NULL,
		expires_at TIMESTAMP,
		last_used_at TIMESTAMP
	);
CREATE TABLE auto_merge_intents (
		forge TEXT NOT NULL,
		repo_full_name TEXT NOT NULL,
		number INTEGER NOT NULL,
		armed_at TIMESTAMP NOT NULL,
		PRIMARY KEY (forge, repo_full_name, number)
	);
CREATE TABLE auto_update_branch_repos (
		forge TEXT NOT NULL,
		repo_full_name TEXT NOT NULL,
		PRIMARY KEY (forge, repo_full_name)
	);
CREATE TABLE cache_schema (version INTEGER NOT NULL);
CREATE TABLE ceremonies (
		username TEXT NOT NULL,
		kind TEXT NOT NULL,
		session_json TEXT NOT NULL,
		expires_at TIMESTAMP NOT NULL,
		PRIMARY KEY (username, kind)
	);
CREATE TABLE choice_instances (
		forge TEXT PRIMARY KEY,
		instance TEXT NOT NULL
	);
CREATE TABLE credential_metadata (
		credential_id TEXT PRIMARY KEY,
		label TEXT NOT NULL,
		created_at TIMESTAMP NOT NULL
	);
CREATE TABLE details_cache (
		forge TEXT NOT NULL,
		kind TEXT NOT NULL,
		repo_full_name TEXT NOT NULL,
		item TEXT NOT NULL,
		body BLOB NOT NULL,
		read_at TIMESTAMP NOT NULL,
		PRIMARY KEY (forge, kind, repo_full_name, item)
	);
CREATE TABLE github_app (
		id INTEGER PRIMARY KEY CHECK (id = 1),
		app_id INTEGER NOT NULL,
		client_id TEXT NOT NULL,
		slug TEXT NOT NULL DEFAULT '',
		name TEXT NOT NULL DEFAULT '',
		owner TEXT NOT NULL DEFAULT '',
		client_secret TEXT NOT NULL DEFAULT '',
		private_key TEXT NOT NULL DEFAULT '',
		webhook_secret TEXT NOT NULL DEFAULT '',
		webhook_requested INTEGER NOT NULL DEFAULT 0,
		updated_at TIMESTAMP NOT NULL
	);
CREATE TABLE github_app_binding (
		id INTEGER PRIMARY KEY CHECK (id = 1),
		app_id INTEGER NOT NULL
	);
CREATE TABLE github_app_installations (
		installation_id INTEGER PRIMARY KEY,
		account_login TEXT NOT NULL DEFAULT '',
		enabled BOOLEAN NOT NULL DEFAULT 1,
		status TEXT NOT NULL DEFAULT 'connected',
		position INTEGER NOT NULL,
		hidden BOOLEAN NOT NULL DEFAULT 0
	);
CREATE TABLE github_app_known_installations (
		installation_id INTEGER PRIMARY KEY,
		removed BOOLEAN NOT NULL DEFAULT 1
	);
CREATE TABLE github_app_listing (
		id INTEGER PRIMARY KEY CHECK (id = 1)
	);
CREATE TABLE hidden_pull_requests (
		forge TEXT NOT NULL,
		repo_full_name TEXT NOT NULL,
		number INTEGER NOT NULL,
		hidden_until TIMESTAMP,
		PRIMARY KEY (forge, repo_full_name, number)
	);
CREATE TABLE hook_checks (
		forge TEXT NOT NULL,
		credential TEXT NOT NULL,
		repo TEXT NOT NULL,
		has_hook BOOLEAN NOT NULL,
		events_json TEXT NOT NULL,
		refused BOOLEAN NOT NULL,
		checked_at TIMESTAMP NOT NULL,
		PRIMARY KEY (forge, credential, repo)
	);
CREATE TABLE http_etags (
		forge TEXT NOT NULL,
		credential TEXT NOT NULL,
		url TEXT NOT NULL,
		accept TEXT NOT NULL DEFAULT '',
		etag TEXT NOT NULL,
		body BLOB NOT NULL,
		header_json TEXT NOT NULL,
		updated_at TIMESTAMP NOT NULL,
		last_used_at TIMESTAMP NOT NULL,
		PRIMARY KEY (forge, credential, url, accept)
	);
CREATE TABLE ignored_repos (
		forge TEXT NOT NULL,
		repo_full_name TEXT NOT NULL,
		ignore_prs BOOLEAN NOT NULL DEFAULT 1,
		ignore_issues BOOLEAN NOT NULL DEFAULT 1,
		PRIMARY KEY (forge, repo_full_name)
	);
CREATE TABLE merge_stack_jobs (
		id TEXT PRIMARY KEY,
		forge TEXT NOT NULL,
		repo_full_name TEXT NOT NULL,
		base TEXT NOT NULL,
		members TEXT NOT NULL,
		step INTEGER NOT NULL DEFAULT 0,
		phase TEXT NOT NULL DEFAULT '',
		status TEXT NOT NULL,
		code TEXT NOT NULL DEFAULT '',
		message TEXT NOT NULL DEFAULT '',
		retry_at TIMESTAMP,
		created_at TIMESTAMP NOT NULL,
		updated_at TIMESTAMP NOT NULL,
		finished_at TIMESTAMP
	);
CREATE TABLE oauth_clients (
		forge TEXT PRIMARY KEY,
		client_id TEXT NOT NULL
	);
CREATE TABLE oauth_tokens (
		forge TEXT PRIMARY KEY,
		token TEXT NOT NULL,
		updated_at TIMESTAMP NOT NULL,
		needs_sign_in INTEGER NOT NULL DEFAULT 0
	);
CREATE TABLE pull_request_auto_update (
		forge TEXT NOT NULL,
		repo_full_name TEXT NOT NULL,
		number INTEGER NOT NULL,
		enabled BOOLEAN NOT NULL,
		PRIMARY KEY (forge, repo_full_name, number)
	);
CREATE TABLE queued_actions (
		id TEXT PRIMARY KEY,
		action TEXT NOT NULL,
		forge TEXT NOT NULL,
		repo_full_name TEXT NOT NULL,
		number INTEGER NOT NULL,
		status TEXT NOT NULL,
		run_at TIMESTAMP NOT NULL,
		created_at TIMESTAMP NOT NULL,
		finished_at TIMESTAMP,
		code TEXT NOT NULL DEFAULT '',
		message TEXT NOT NULL DEFAULT '',
		first_due_at TIMESTAMP
	);
CREATE TABLE rebase_bots_repos (
		forge TEXT NOT NULL,
		repo_full_name TEXT NOT NULL,
		PRIMARY KEY (forge, repo_full_name)
	);
CREATE TABLE release_reads (
	forge          TEXT NOT NULL,
	repo_full_name TEXT NOT NULL,
	read_at        TIMESTAMP,
	failed         INTEGER NOT NULL,
	PRIMARY KEY (forge, repo_full_name)
);
CREATE TABLE releases (
	forge          TEXT NOT NULL,
	repo_full_name TEXT NOT NULL,
	id             INTEGER NOT NULL,
	tag            TEXT NOT NULL,
	name           TEXT NOT NULL,
	url            TEXT NOT NULL,
	published_at   TIMESTAMP,
	prerelease     INTEGER NOT NULL,
	summary        TEXT NOT NULL,
	removed        INTEGER NOT NULL,
	PRIMARY KEY (forge, repo_full_name, id)
);
CREATE TABLE request_log (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		logged_at TIMESTAMP NOT NULL,
		forge TEXT NOT NULL,
		method TEXT NOT NULL,
		endpoint TEXT NOT NULL,
		status_code INTEGER,
		outcome TEXT NOT NULL,
		rate_limit_limit INTEGER,
		rate_limit_remaining INTEGER,
		rate_limit_resets_at TIMESTAMP,
		rate_limit_cost INTEGER
	);
CREATE TABLE schema_version (version INTEGER NOT NULL);
CREATE TABLE server_events (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		at_ms INTEGER NOT NULL,
		type TEXT NOT NULL,
		severity INTEGER NOT NULL,
		subject TEXT NOT NULL,
		method TEXT NOT NULL,
		status INTEGER NOT NULL,
		duration_ms INTEGER NOT NULL,
		code TEXT NOT NULL,
		actor TEXT NOT NULL,
		attrs TEXT NOT NULL DEFAULT ''
	);
CREATE TABLE sessions (
		token TEXT PRIMARY KEY,
		expires_at TIMESTAMP NOT NULL,
		created_at TIMESTAMP NOT NULL,
		kind TEXT NOT NULL DEFAULT 'passkey'
	);
CREATE TABLE settings (
		id INTEGER PRIMARY KEY CHECK (id = 1),
		github_token TEXT NOT NULL DEFAULT '',
		forgejo_url TEXT NOT NULL DEFAULT '',
		forgejo_account TEXT NOT NULL DEFAULT '',
		webhook_token TEXT NOT NULL DEFAULT '',
		webhook_secret TEXT NOT NULL DEFAULT '',
		renovate_rebase_label TEXT NOT NULL DEFAULT '',
		renovate_authors TEXT NOT NULL DEFAULT '',
		hide_dependency_dashboard INTEGER NOT NULL DEFAULT 0,
		ignored_titles TEXT NOT NULL DEFAULT '[]',
		filter_state TEXT NOT NULL DEFAULT '{}',
		theme TEXT NOT NULL DEFAULT '',
		timezone TEXT NOT NULL DEFAULT '',
		updated_at TIMESTAMP NOT NULL
	);
CREATE TABLE snapshot_cache (
		forge TEXT NOT NULL,
		credential TEXT NOT NULL,
		repo TEXT NOT NULL,
		payload_json BLOB NOT NULL,
		fetched_at TIMESTAMP NOT NULL,
		PRIMARY KEY (forge, credential, repo)
	);
CREATE TABLE snapshot_reads (
		forge TEXT NOT NULL,
		credential TEXT NOT NULL,
		read_at TIMESTAMP NOT NULL,
		PRIMARY KEY (forge, credential)
	);
CREATE TABLE users (
		id TEXT PRIMARY KEY,
		username TEXT NOT NULL UNIQUE,
		display_name TEXT NOT NULL,
		credentials_json TEXT NOT NULL DEFAULT '[]',
		created_at TIMESTAMP NOT NULL
	);
CREATE TABLE webhook_deliveries (
		forge TEXT NOT NULL,
		repo_full_name TEXT NOT NULL,
		last_seen_at TIMESTAMP NOT NULL,
		PRIMARY KEY (forge, repo_full_name)
	);
CREATE TABLE webhook_fact_counts (
		forge TEXT NOT NULL,
		credential TEXT NOT NULL,
		kind TEXT NOT NULL,
		rule INTEGER NOT NULL,
		agreed INTEGER NOT NULL,
		differed INTEGER NOT NULL,
		fields_json TEXT NOT NULL,
		since TIMESTAMP NOT NULL,
		PRIMARY KEY (forge, credential, kind)
	);
CREATE TABLE webhook_secret_sync (
		id INTEGER PRIMARY KEY CHECK (id = 1),
		fingerprint TEXT NOT NULL,
		synced_at TIMESTAMP NOT NULL
	);
CREATE TABLE webhook_seen (
		forge TEXT NOT NULL,
		credential TEXT NOT NULL,
		repo TEXT NOT NULL,
		event_class TEXT NOT NULL,
		last_seen_at TIMESTAMP NOT NULL,
		PRIMARY KEY (forge, credential, repo, event_class)
	);
CREATE INDEX details_cache_read_at ON details_cache (read_at);
CREATE INDEX http_etags_last_used ON http_etags (last_used_at);
CREATE INDEX server_events_at ON server_events (at_ms);
