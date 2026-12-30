package settings

import (
	"context"
	"crypto/rand"
	"crypto/subtle"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"strings"
	"sync"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// ErrNotFound is returned when a user has never saved any credentials.
var ErrNotFound = errors.New("settings: not found")

// Credentials is one user's forge configuration, decrypted and ready to
// use — never itself serialized back to a client once saved; see
// internal/api's settings handlers for what does reach the browser.
type Credentials struct {
	ForgejoURL string
	// ForgejoAccount is the name of the account a Forgejo sign-in linked, ""
	// when none ever signed in. Only signing in and disconnecting change it.
	ForgejoAccount string
	// WebhookToken identifies this user in a webhook URL
	// (/api/webhooks/{provider}/{token}); WebhookSecret signs each
	// delivery the dashboard-registered hooks send and never appears in
	// the URL, so a leaked log line alone can't forge a valid signature.
	// Neither is a third-party credential the way the forge tokens above
	// are, so neither is encrypted at rest — see EnsureWebhookCredentials.
	WebhookToken  string
	WebhookSecret string
	// RenovateRebaseLabel is the label Renovate's own rebase/retry
	// trigger listens for on a given repo (Renovate's own rebaseLabel
	// config option — "rebase" is Renovate's own default, but this is
	// genuinely per-repo configurable, so it's a user-set override
	// rather than a hardcoded constant). Empty means "use Renovate's own
	// default" — see renovateRebaseLabelOrDefault.
	RenovateRebaseLabel string
	// RenovateAuthors are the logins that are Renovate on the user's forges.
	// On GitHub the App's own slugs are fixed and built in; a Forgejo or
	// GitLab instance has no App, so Renovate runs as an ordinary account
	// there, named whatever the instance chose. Only the user knows it, so
	// nothing is assumed (#1062). Empty means none beyond the built-in slugs.
	RenovateAuthors []string
	// HideDependencyDashboard leaves the bot-kept Dependency Dashboard issue
	// out of the user's dashboard and every count built from it (#1630).
	HideDependencyDashboard bool
	// IgnoredTitles are patterns (Go RE2) for issue titles to leave out of the
	// user's dashboard and its counts (#1630). Empty means none.
	IgnoredTitles []string
	// Theme is "light", "dark", or "" (system — the default, matching
	// the pre-paint theme script's cookie-unset behavior). Set only from Settings
	// (#352: no header toggle anywhere else) and read on every page load
	// via the lightweight GET /api/v1/settings/theme, which doesn't
	// provision webhook credentials just to check one field.
	Theme string
	// Timezone is an IANA name such as "Europe/Amsterdam", or "" for the
	// browser's own zone (the default). It exists for browsers that report UTC
	// to every page, such as Firefox with fingerprint resistance (#996). Set
	// from Settings and read on every page load via GET /api/v1/settings/timezone.
	Timezone  string
	UpdatedAt time.Time
	// GitHubAppInstallationIDs is every enabled, shown installation of the
	// server's GitHub App (#620), in the order they were added (#4586). Get
	// fills it; Set ignores it, since the installations table is the source.
	// Reads use one token per ID.
	GitHubAppInstallationIDs []int64
	// Instances holds the own-instance address of self-hosted forges
	// other than Forgejo, keyed by forge name. Read it through InstanceFor.
	// Nothing saves it yet: a forge that needs it adds its own storage (#4574).
	Instances map[string]Instance
}

// renovateRebaseLabelDefault is Renovate's own documented default for its
// rebaseLabel config option — https://docs.renovatebot.com/configuration-options/#rebaselabel.
const renovateRebaseLabelDefault = "rebase"

// RenovateRebaseLabelOrDefault resolves c's own saved label, falling back
// to Renovate's documented default when the user has never set one.
func (c Credentials) RenovateRebaseLabelOrDefault() string {
	if c.RenovateRebaseLabel == "" {
		return renovateRebaseLabelDefault
	}

	return c.RenovateRebaseLabel
}

// Store persists Credentials, encrypted at rest, in a single row.
type Store struct {
	db     *sql.DB
	cipher *Cipher
	// passkeys is read before a forge sign-in ends (see SetPasskeys).
	passkeys func(context.Context, *sql.Tx) (bool, error)
	// etagMu guards the two fields below and serialises ETag saves, so the
	// byte total stays in step with the table.
	etagMu sync.Mutex
	// etagCap is the byte cap on the cached bodies; zero means the default.
	etagCap int
	// etagBytes is the total size of the cached bodies, kept up to date by
	// every save and eviction instead of measured from the table each time.
	etagBytes int
	// accessObserver is told of each new access change (see OnAccessChange).
	accessObserver func(dashboard.AccessChange)
}

// NewStore wraps db, encrypting and decrypting every token field through
// cipher. Init must be called once before any other method.
func NewStore(db *sql.DB, cipher *Cipher) *Store {
	return &Store{db: db, cipher: cipher}
}

// Init creates the schema if it doesn't already exist. Safe to call every
// startup.
func (s *Store) Init(ctx context.Context) error {
	const schema = `
	CREATE TABLE IF NOT EXISTS settings (
		id INTEGER PRIMARY KEY CHECK (id = 1),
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
	CREATE TABLE IF NOT EXISTS webhook_deliveries (
		forge TEXT NOT NULL,
		repo_full_name TEXT NOT NULL,
		last_seen_at TIMESTAMP NOT NULL,
		PRIMARY KEY (forge, repo_full_name)
	);
	CREATE TABLE IF NOT EXISTS ignored_repos (
		forge TEXT NOT NULL,
		repo_full_name TEXT NOT NULL,
		ignore_prs BOOLEAN NOT NULL DEFAULT 1,
		ignore_issues BOOLEAN NOT NULL DEFAULT 1,
		PRIMARY KEY (forge, repo_full_name)
	);
	CREATE TABLE IF NOT EXISTS auto_update_branch_repos (
		forge TEXT NOT NULL,
		repo_full_name TEXT NOT NULL,
		PRIMARY KEY (forge, repo_full_name)
	);
	CREATE TABLE IF NOT EXISTS rebase_bots_repos (
		forge TEXT NOT NULL,
		repo_full_name TEXT NOT NULL,
		PRIMARY KEY (forge, repo_full_name)
	);
	CREATE TABLE IF NOT EXISTS auto_merge_intents (
		forge TEXT NOT NULL,
		repo_full_name TEXT NOT NULL,
		number INTEGER NOT NULL,
		armed_at TIMESTAMP NOT NULL,
		PRIMARY KEY (forge, repo_full_name, number)
	);
	` + repoChoiceOffSchema + hiddenPullRequestsSchema + queuedActionsSchema + pullRequestAutoUpdateSchema + oauthTokensSchema + oauthClientsSchema + forgejoNotificationSchema + githubAppSchema + githubAppBindingSchema + installationsSchema + knownInstallationsSchema + hookLedgerSchema + choiceInstancesSchema + factCountsTable + detailsCacheSchema + mergeStackJobsSchema + releasesSchema + milestonesSchema + accessChangesSchema + accessBaselinesSchema + pushMirrorFailuresSchema + hiddenNeedsYouSchema + publishedPackagesSchema + scheduledRunsSchema + workflowSchedulesSchema + approvalWaitsSchema + ownPullRequestsToldSchema + forgeNoticesToldSchema + failedDeploymentsToldSchema + allowanceToldSchema + vulnerabilityReportsToldSchema + accessTokensSchema + pushSchema + pageAutoUpdateSchema
	if _, err := s.db.ExecContext(ctx, schema); err != nil {
		return fmt.Errorf("settings: create schema: %w", err)
	}
	for _, step := range []func(context.Context) error{s.initRepoDefaults, s.keepReleaseRefs, s.keepListedAt, s.keepAccessQuiet, s.keepSignInRevoked, s.keepGitHubAppReplacement, s.dateScheduledFailures, s.keepAnnouncedFailures, s.keepRunCreationTimes, s.keepHandRuns, s.keepNewestRunIDs, s.keepTurnedOnTimes, s.initCache} {
		if err := step(ctx); err != nil {
			return err
		}
	}

	return nil
}

// addColumn runs stmts, the first of which adds column to table, on a database
// made before it had one. They all take or none does. what names the column in
// an error.
func (s *Store) addColumn(ctx context.Context, table, column, what string, stmts ...string) error {
	var has int
	err := s.db.QueryRowContext(ctx, `SELECT COUNT(*) FROM pragma_table_info(?) WHERE name = ?`, table, column).Scan(&has)
	if err != nil {
		return fmt.Errorf("settings: look for %s: %w", what, err)
	}
	if has > 0 {
		return nil
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("settings: add %s: %w", what, err)
	}
	defer func() { _ = tx.Rollback() }()
	for _, stmt := range stmts {
		if _, err := tx.ExecContext(ctx, stmt); err != nil {
			return fmt.Errorf("settings: add %s: %w", what, err)
		}
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("settings: add %s: %w", what, err)
	}

	return nil
}

// Set replaces the entire credential row. A caller that builds c from the saved
// row uses Update, or another save can land in between and be undone.
func (s *Store) Set(ctx context.Context, c Credentials) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("settings: save credentials: %w", err)
	}
	defer func() { _ = tx.Rollback() }()

	if err := s.writeCredentials(ctx, tx, c); err != nil {
		return err
	}

	if err := tx.Commit(); err != nil {
		return fmt.Errorf("settings: save credentials: %w", err)
	}

	return nil
}

// writeCredentials writes the settings row inside the caller's transaction.
func (s *Store) writeCredentials(ctx context.Context, q queryer, c Credentials) error {
	titles, err := json.Marshal(append([]string{}, c.IgnoredTitles...))
	if err != nil {
		return fmt.Errorf("settings: encode ignored titles: %w", err)
	}

	_, err = q.ExecContext(ctx, `
		INSERT INTO settings
			(id, forgejo_url, forgejo_account, renovate_rebase_label, renovate_authors, hide_dependency_dashboard, ignored_titles, theme, timezone, updated_at)
		VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT (id) DO UPDATE SET
			forgejo_url = excluded.forgejo_url,
			forgejo_account = excluded.forgejo_account,
			renovate_rebase_label = excluded.renovate_rebase_label,
			renovate_authors = excluded.renovate_authors,
			hide_dependency_dashboard = excluded.hide_dependency_dashboard,
			ignored_titles = excluded.ignored_titles,
			theme = excluded.theme,
			timezone = excluded.timezone,
			updated_at = excluded.updated_at`,
		c.ForgejoURL, c.ForgejoAccount, c.RenovateRebaseLabel, strings.Join(c.RenovateAuthors, ","), c.HideDependencyDashboard, titles, c.Theme, c.Timezone, time.Now().UTC(),
	)
	if err != nil {
		return fmt.Errorf("settings: save credentials: %w", err)
	}

	return moveForgejoChoices(ctx, q, c.ForgejoURL)
}

// Get returns ErrNotFound when no credentials were ever saved.
func (s *Store) Get(ctx context.Context) (Credentials, error) {
	return s.read(ctx, s.db)
}

// read is Get through q, so Update can make it part of its transaction.
func (s *Store) read(ctx context.Context, q queryer) (Credentials, error) {
	var c Credentials
	var authors, titles string
	err := q.QueryRowContext(ctx, `
		SELECT forgejo_url, forgejo_account, webhook_token, webhook_secret, renovate_rebase_label, renovate_authors, hide_dependency_dashboard, ignored_titles, theme, timezone, updated_at
		FROM settings WHERE id = 1`,
	).Scan(&c.ForgejoURL, &c.ForgejoAccount, &c.WebhookToken, &c.WebhookSecret, &c.RenovateRebaseLabel, &authors, &c.HideDependencyDashboard, &titles, &c.Theme, &c.Timezone, &c.UpdatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return Credentials{}, ErrNotFound
	}
	if err != nil {
		return Credentials{}, fmt.Errorf("settings: load credentials: %w", err)
	}

	c.RenovateAuthors = splitLogins(authors)
	if err := json.Unmarshal([]byte(titles), &c.IgnoredTitles); err != nil {
		// A bad list must not take the tokens with it: no patterns, a warning.
		slog.Warn("could not read the saved ignored title patterns; using none", "error", err)
		c.IgnoredTitles = nil
	}
	if len(c.IgnoredTitles) == 0 {
		c.IgnoredTitles = nil
	}

	rows, err := listInstallations(ctx, q)
	if err != nil {
		return Credentials{}, err
	}
	for _, in := range rows {
		if in.Enabled && !in.Hidden {
			c.GitHubAppInstallationIDs = append(c.GitHubAppInstallationIDs, in.ID)
		}
	}

	return c, nil
}

// RenovateRebaseLabel reports the saved RenovateRebaseLabel,
// resolved through RenovateRebaseLabelOrDefault — Renovate's own default
// ("rebase") for a user who's never saved any settings at all, the same
// zero-value default Credentials{} itself gives someone who has saved
// settings but never touched this specific field. Exists mainly to
// satisfy dashboard.AutoUpdateBranchLister without that package needing
// the full Credentials shape (and the token decryption Get does) just to
// read one string.
func (s *Store) RenovateRebaseLabel(ctx context.Context) (string, error) {
	c, err := s.Get(ctx)
	if err != nil {
		if errors.Is(err, ErrNotFound) {
			return Credentials{}.RenovateRebaseLabelOrDefault(), nil
		}

		return "", err
	}

	return c.RenovateRebaseLabelOrDefault(), nil
}

// splitLogins reads the comma-joined column back. A forge login can't hold a
// comma, so nothing escapes it. An empty column is no logins, not one empty one.
func splitLogins(joined string) []string {
	if joined == "" {
		return nil
	}

	return strings.Split(joined, ",")
}

// RenovateAuthors reports the saved Renovate logins, none when settings
// were never saved. It exists, like RenovateRebaseLabel, so
// dashboard.AutoUpdateBranchLister needn't take the whole Credentials shape.
func (s *Store) RenovateAuthors(ctx context.Context) ([]string, error) {
	c, err := s.Get(ctx)
	if err != nil {
		if errors.Is(err, ErrNotFound) {
			return nil, nil
		}

		return nil, err
	}

	return c.RenovateAuthors, nil
}

// EnsureWebhookCredentials returns the webhook token and secret, generating and
// persisting them on first call — a user who never opens Settings never gets
// a row touched for this, and a repeat call always returns the same values (a
// webhook already configured on a forge points at a URL built from the token;
// it can't change underneath it). Doesn't touch any other field, including
// when no settings were saved yet.
func (s *Store) EnsureWebhookCredentials(ctx context.Context) (token, secret string, err error) {
	err = s.db.QueryRowContext(ctx,
		`SELECT webhook_token, webhook_secret FROM settings WHERE id = 1`,
	).Scan(&token, &secret)
	switch {
	case errors.Is(err, sql.ErrNoRows):
		// No row at all yet — proceed to create one with just the
		// webhook fields; a later real Set upserts the rest around it.
	case err != nil:
		return "", "", fmt.Errorf("settings: load webhook credentials: %w", err)
	case token != "" && secret != "":
		return token, secret, nil
	}

	if token == "" {
		if token, err = randomWebhookValue(); err != nil {
			return "", "", err
		}
	}
	if secret == "" {
		if secret, err = randomWebhookValue(); err != nil {
			return "", "", err
		}
	}

	_, err = s.db.ExecContext(ctx, `
		INSERT INTO settings (id, webhook_token, webhook_secret, updated_at)
		VALUES (1, ?, ?, ?)
		ON CONFLICT (id) DO UPDATE SET
			webhook_token = excluded.webhook_token,
			webhook_secret = excluded.webhook_secret`,
		token, secret, time.Now().UTC(),
	)
	if err != nil {
		return "", "", fmt.Errorf("settings: save webhook credentials: %w", err)
	}

	return token, secret, nil
}

// WebhookSecretFor returns the signing secret for an inbound webhook delivery
// whose URL carried token. ErrNotFound for any other token, including the empty
// string, which is what a row that never called EnsureWebhookCredentials
// holds. The comparison takes the same time however many leading bytes match.
func (s *Store) WebhookSecretFor(ctx context.Context, token string) (secret string, err error) {
	var stored string
	err = s.db.QueryRowContext(ctx,
		`SELECT webhook_token, webhook_secret FROM settings WHERE id = 1`,
	).Scan(&stored, &secret)
	if errors.Is(err, sql.ErrNoRows) {
		return "", ErrNotFound
	}
	if err != nil {
		return "", fmt.Errorf("settings: find webhook token: %w", err)
	}
	if token == "" || stored == "" || subtle.ConstantTimeCompare([]byte(token), []byte(stored)) != 1 {
		return "", ErrNotFound
	}

	return secret, nil
}

// GetFilterState returns the saved dashboard/Insights filter
// state as a raw JSON blob (#353) — "{}" for a user who's never saved
// any, the same empty-object shape Filters.defaultState() already
// treats as "nothing set" client-side, not ErrNotFound: no filters
// saved yet is the normal starting state, not a missing-row error the
// way Get's own ErrNotFound is for forge credentials.
func (s *Store) GetFilterState(ctx context.Context) (string, error) {
	var state string
	err := s.db.QueryRowContext(ctx,
		`SELECT filter_state FROM settings WHERE id = 1`,
	).Scan(&state)
	if errors.Is(err, sql.ErrNoRows) {
		return "{}", nil
	}
	if err != nil {
		return "", fmt.Errorf("settings: load filter state: %w", err)
	}

	return state, nil
}

// SetFilterState replaces the saved filter state with stateJSON
// verbatim, with one exception: when both copies carry a numeric
// top-level "rev" and the incoming one is lower, the write is skipped
// and is not an error. A save from a page that leaving cut short can
// land after a newer one, and the older copy must not win. A copy with no
// rev, or a rev that isn't a number, on either side always replaces.
// Otherwise this Store never parses or validates its shape, the same
// "opaque blob, not this layer's concern" treatment WebAuthnCeremonyOptions
// gets in api/openapi.yaml. Doesn't touch any other field, including on a
// user with no saved row at all yet (EnsureWebhookCredentials' own
// "insert just this one field" shape, not Set's full-row replace — #353's
// whole point is that this saves far more often than a real Settings
// submit does, so it can't wait on one having happened first).
//
// It reports whether the state was stored: false means the save was
// ignored as older than the saved copy.
func (s *Store) SetFilterState(ctx context.Context, stateJSON string) (bool, error) {
	res, err := s.db.ExecContext(ctx, `
		INSERT INTO settings (id, filter_state, updated_at)
		VALUES (1, ?, ?)
		ON CONFLICT (id) DO UPDATE SET filter_state = excluded.filter_state
		WHERE COALESCE(json_type(excluded.filter_state, '$.rev'), '') NOT IN ('integer', 'real')
		   OR COALESCE(json_type(settings.filter_state, '$.rev'), '') NOT IN ('integer', 'real')
		   OR json_extract(excluded.filter_state, '$.rev') >= json_extract(settings.filter_state, '$.rev')`,
		// updated_at is only ever used for the fresh-row INSERT case above
		// (the ON CONFLICT clause deliberately leaves it out) — the same
		// "this column means a real Settings form save happened" convention
		// EnsureWebhookCredentials already established; a filter-state-only
		// write shouldn't make Settings look more recently touched than it
		// really was.
		stateJSON, time.Now().UTC(),
	)
	if err != nil {
		return false, fmt.Errorf("settings: save filter state: %w", err)
	}

	n, err := res.RowsAffected()
	if err != nil {
		return false, fmt.Errorf("settings: save filter state: %w", err)
	}

	return n > 0, nil
}

// randomWebhookValue returns 256 bits of randomness as a URL-safe string —
// used for both the URL-embedded token and the HMAC-signing secret, which
// need the same shape but are never used interchangeably (see
// Credentials.WebhookToken's doc comment).
func randomWebhookValue() (string, error) {
	buf := make([]byte, 32)
	if _, err := rand.Read(buf); err != nil {
		return "", fmt.Errorf("settings: generate random value: %w", err)
	}

	return base64.RawURLEncoding.EncodeToString(buf), nil
}

// WebhookDeliveryKey is how a repo's forge and full name combine into
// the key WebhookDeliveries' returned set uses — exported so a caller
// never has to know or reproduce the separator itself. IgnoredRepos'
// returned set is keyed the same way, rather than inventing a second,
// differently-shaped helper for an identical (forge, repoFullName) pair.
func WebhookDeliveryKey(forge, repoFullName string) string {
	return forge + "/" + repoFullName
}

// IgnoreScope is which of a repo's pull requests and issues are ignored
// (#511) — the zero value means neither, the same as the key being absent
// from IgnoredRepos' returned map.
type IgnoreScope struct {
	PRs    bool
	Issues bool
}

// IgnoreRepo marks forge/repoFullName as ignored in exactly the
// given scope — its pull requests and/or issues stop appearing in the
// dashboard/Insights (see internal/api's buildDashboardResponse),
// though the repo itself keeps being fetched and tracked (#363). A repeat
// call replaces the previously saved scope rather than merging with it, so
// it's idempotent only for an identical repeat, not additive across calls
// with different scopes (#511).
func (s *Store) IgnoreRepo(ctx context.Context, forge, repoFullName string, prs, issues bool) error {
	_, err := s.db.ExecContext(ctx, `
		INSERT INTO ignored_repos (forge, repo_full_name, ignore_prs, ignore_issues)
		VALUES (?, ?, ?, ?)
		ON CONFLICT (forge, repo_full_name)
		DO UPDATE SET ignore_prs = excluded.ignore_prs, ignore_issues = excluded.ignore_issues`,
		forge, repoFullName, prs, issues,
	)
	if err != nil {
		return fmt.Errorf("settings: ignore repo: %w", err)
	}

	return nil
}

// UnignoreRepo reverses IgnoreRepo, clearing both scopes at once regardless
// of which were set. Idempotent: un-ignoring a repo that was never ignored
// is a no-op, not an error.
func (s *Store) UnignoreRepo(ctx context.Context, forge, repoFullName string) error {
	_, err := s.db.ExecContext(ctx, `
		DELETE FROM ignored_repos WHERE forge = ? AND repo_full_name = ?`,
		forge, repoFullName,
	)
	if err != nil {
		return fmt.Errorf("settings: unignore repo: %w", err)
	}

	return nil
}

// IgnoredRepos returns, keyed by WebhookDeliveryKey, the ignore scope for
// every forge/repo pair ignored in either scope — empty, never
// an error, when nothing is ignored.
func (s *Store) IgnoredRepos(ctx context.Context) (map[string]IgnoreScope, error) {
	rows, err := s.db.QueryContext(ctx,
		`SELECT forge, repo_full_name, ignore_prs, ignore_issues FROM ignored_repos`,
	)
	if err != nil {
		return nil, fmt.Errorf("settings: list ignored repos: %w", err)
	}
	defer func() { _ = rows.Close() }()

	ignored := make(map[string]IgnoreScope)
	for rows.Next() {
		var forge, repoFullName string
		var scope IgnoreScope
		if err := rows.Scan(&forge, &repoFullName, &scope.PRs, &scope.Issues); err != nil {
			return nil, fmt.Errorf("settings: scan ignored repo row: %w", err)
		}
		ignored[WebhookDeliveryKey(forge, repoFullName)] = scope
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("settings: list ignored repos: %w", err)
	}

	return ignored, nil
}

// EnableAutoUpdateBranch turns on automatic branch updates for
// forge/repoFullName (#365) — any of its pull requests the background
// refresh finds behind its base branch gets updated the same way a
// manual "Update branch" click would, from then on. Kept as the repo's own
// choice only where the default wouldn't give it. Idempotent.
func (s *Store) EnableAutoUpdateBranch(ctx context.Context, forge, repoFullName string) error {
	return s.setRepoChoice(ctx, dashboard.AutomationAutoUpdate, forge, repoFullName, true, false)
}

// DisableAutoUpdateBranch turns it off, under the same rule.
func (s *Store) DisableAutoUpdateBranch(ctx context.Context, forge, repoFullName string) error {
	return s.setRepoChoice(ctx, dashboard.AutomationAutoUpdate, forge, repoFullName, false, false)
}

// AutoUpdateBranchRepos returns the set of forge/repo pairs (keyed by
// WebhookDeliveryKey) whose own choice is automatic branch updates on
// — empty, never an error, for a user who's never enabled any.
func (s *Store) AutoUpdateBranchRepos(ctx context.Context) (map[string]struct{}, error) {
	rows, err := s.db.QueryContext(ctx,
		`SELECT forge, repo_full_name FROM auto_update_branch_repos`,
	)
	if err != nil {
		return nil, fmt.Errorf("settings: list auto-update-branch repos: %w", err)
	}
	defer func() { _ = rows.Close() }()

	enabled := make(map[string]struct{})
	for rows.Next() {
		var forge, repoFullName string
		if err := rows.Scan(&forge, &repoFullName); err != nil {
			return nil, fmt.Errorf("settings: scan auto-update-branch repo row: %w", err)
		}
		enabled[WebhookDeliveryKey(forge, repoFullName)] = struct{}{}
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("settings: list auto-update-branch repos: %w", err)
	}

	return enabled, nil
}

// EnableRebaseBots turns on automatic rebases of Dependabot and Renovate
// pull requests for forge/repoFullName: one the background refresh finds
// behind its base branch gets the bot's own rebase, from then on. It is a
// separate switch from EnableAutoUpdateBranch, so human pull requests are
// never touched by it. Kept as the repo's own choice only where the default
// wouldn't give it. Idempotent.
func (s *Store) EnableRebaseBots(ctx context.Context, forge, repoFullName string) error {
	return s.setRepoChoice(ctx, dashboard.AutomationRebaseBots, forge, repoFullName, true, false)
}

// EnableLockedRebaseBots is EnableRebaseBots for a repo whose forge has the
// control locked, where a follower stays off.
func (s *Store) EnableLockedRebaseBots(ctx context.Context, forge, repoFullName string) error {
	return s.setRepoChoice(ctx, dashboard.AutomationRebaseBots, forge, repoFullName, true, true)
}

// DisableRebaseBots turns it off, under the same rule.
func (s *Store) DisableRebaseBots(ctx context.Context, forge, repoFullName string) error {
	return s.setRepoChoice(ctx, dashboard.AutomationRebaseBots, forge, repoFullName, false, false)
}

// RebaseBotsRepos returns the set of forge/repo pairs (keyed by
// WebhookDeliveryKey) whose own choice is bot rebases on:
// empty, never an error, for a user who's never enabled any.
func (s *Store) RebaseBotsRepos(ctx context.Context) (map[string]struct{}, error) {
	rows, err := s.db.QueryContext(ctx,
		`SELECT forge, repo_full_name FROM rebase_bots_repos`,
	)
	if err != nil {
		return nil, fmt.Errorf("settings: list rebase-bots repos: %w", err)
	}
	defer func() { _ = rows.Close() }()

	enabled := make(map[string]struct{})
	for rows.Next() {
		var forge, repoFullName string
		if err := rows.Scan(&forge, &repoFullName); err != nil {
			return nil, fmt.Errorf("settings: scan rebase-bots repo row: %w", err)
		}
		enabled[WebhookDeliveryKey(forge, repoFullName)] = struct{}{}
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("settings: list rebase-bots repos: %w", err)
	}

	return enabled, nil
}

// RecordWebhookDelivery notes that the webhook for forge/repoFullName
// just delivered a signature-verified event — the passive signal
// WebhookDeliveries reports back as "this repo has a working webhook,"
// since actually asking GitHub/Forgejo whether one's configured would
// need a broader token scope than this app otherwise asks for (see the
// issue this shipped against for why). Safe to call repeatedly; only the
// latest timestamp is kept.
func (s *Store) RecordWebhookDelivery(ctx context.Context, forge, repoFullName string) error {
	_, err := s.db.ExecContext(ctx, `
		INSERT INTO webhook_deliveries (forge, repo_full_name, last_seen_at)
		VALUES (?, ?, ?)
		ON CONFLICT (forge, repo_full_name) DO UPDATE SET
			last_seen_at = excluded.last_seen_at`,
		forge, repoFullName, time.Now().UTC(),
	)
	if err != nil {
		return fmt.Errorf("settings: record webhook delivery: %w", err)
	}

	return nil
}

// WebhookDeliveries returns the set of forge/repo pairs (keyed by
// WebhookDeliveryKey) that have ever delivered a signature-verified
// webhook event — empty when none of the repos has,
// never an error for that case.
func (s *Store) WebhookDeliveries(ctx context.Context) (map[string]struct{}, error) {
	rows, err := s.db.QueryContext(ctx,
		`SELECT forge, repo_full_name FROM webhook_deliveries`,
	)
	if err != nil {
		return nil, fmt.Errorf("settings: list webhook deliveries: %w", err)
	}
	defer func() { _ = rows.Close() }()

	seen := make(map[string]struct{})
	for rows.Next() {
		var forge, repoFullName string
		if err := rows.Scan(&forge, &repoFullName); err != nil {
			return nil, fmt.Errorf("settings: scan webhook delivery row: %w", err)
		}
		seen[WebhookDeliveryKey(forge, repoFullName)] = struct{}{}
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("settings: list webhook deliveries: %w", err)
	}

	return seen, nil
}
