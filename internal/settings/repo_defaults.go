package settings

import (
	"context"
	"database/sql"
	"fmt"
	"slices"
	"strings"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// automationTables are where one control keeps the repos with a choice of
// their own. The table of those that are on is the one from before there were
// defaults, so an upgrade moves no row and a rolled back release still reads it.
type automationTables struct{ on, off string }

var tablesOf = map[dashboard.AutomationSetting]automationTables{
	dashboard.AutomationAutoUpdate: {on: "auto_update_branch_repos", off: "auto_update_branch_off_repos"},
	dashboard.AutomationRebaseBots: {on: "rebase_bots_repos", off: "rebase_bots_off_repos"},
}

// repoChoiceOffSchema keeps the repos that chose "off" while the default was on.
const repoChoiceOffSchema = `
	CREATE TABLE IF NOT EXISTS auto_update_branch_off_repos (
		forge TEXT NOT NULL,
		repo_full_name TEXT NOT NULL,
		PRIMARY KEY (forge, repo_full_name)
	);
	CREATE TABLE IF NOT EXISTS rebase_bots_off_repos (
		forge TEXT NOT NULL,
		repo_full_name TEXT NOT NULL,
		PRIMARY KEY (forge, repo_full_name)
	);
`

// The table names below are the constants above, never input.

// initRepoDefaults creates the tables of the defaults. A database that had
// repos turned on before there were defaults gets a row with no value for that
// control, which SettleRepoDefaults fills from the first complete read. No row
// means off.
func (s *Store) initRepoDefaults(ctx context.Context) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("settings: create the repository defaults: %w", err)
	}
	defer func() { _ = tx.Rollback() }()

	var exists bool
	err = tx.QueryRowContext(ctx,
		"SELECT EXISTS (SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'automation_defaults')").Scan(&exists)
	if err != nil {
		return fmt.Errorf("settings: look for the repository defaults: %w", err)
	}
	if exists {
		return nil
	}

	if _, err := tx.ExecContext(ctx, "CREATE TABLE automation_defaults (setting TEXT PRIMARY KEY, enabled INTEGER)"); err != nil {
		return fmt.Errorf("settings: create the repository defaults: %w", err)
	}
	for setting, tables := range tablesOf {
		_, err := tx.ExecContext(ctx, "INSERT INTO automation_defaults (setting) SELECT ? WHERE EXISTS (SELECT 1 FROM "+tables.on+")", setting) //nolint:gosec // G202: a constant table name
		if err != nil {
			return fmt.Errorf("settings: create the repository defaults: %w", err)
		}
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("settings: create the repository defaults: %w", err)
	}

	return nil
}

// SetRepoDefault sets one control's default. It changes no repo's own choice.
func (s *Store) SetRepoDefault(ctx context.Context, setting dashboard.AutomationSetting, enabled bool) error {
	_, err := s.db.ExecContext(ctx, `
		INSERT INTO automation_defaults (setting, enabled) VALUES (?, ?)
		ON CONFLICT (setting) DO UPDATE SET enabled = excluded.enabled`, setting, enabled)
	if err != nil {
		return fmt.Errorf("settings: set the repository default: %w", err)
	}

	return nil
}

// AutoUpdateBranchSetting is automatic branch updates as they stand.
func (s *Store) AutoUpdateBranchSetting(ctx context.Context) (dashboard.RepoSetting, error) {
	return s.repoSetting(ctx, dashboard.AutomationAutoUpdate)
}

// RebaseBotsSetting is rebasing bot pull requests as it stands, before any
// lock: see dashboard.RepoSetting.LockedBy.
func (s *Store) RebaseBotsSetting(ctx context.Context) (dashboard.RepoSetting, error) {
	return s.repoSetting(ctx, dashboard.AutomationRebaseBots)
}

func (s *Store) repoSetting(ctx context.Context, setting dashboard.AutomationSetting) (dashboard.RepoSetting, error) {
	out := dashboard.RepoSetting{Own: map[string]bool{}, Ignored: map[string]struct{}{}}
	tables := tablesOf[setting]

	err := s.db.QueryRowContext(ctx,
		"SELECT COALESCE((SELECT enabled FROM automation_defaults WHERE setting = ?), 0)", setting).Scan(&out.Default)
	if err != nil {
		return dashboard.RepoSetting{}, fmt.Errorf("settings: read the repository default: %w", err)
	}

	// One statement, so a change in between can't show a repo in neither table.
	// "on" sorts last, so it wins over an "off" row a rolled back release left.
	err = s.eachRepo(ctx, "SELECT forge, repo_full_name, 0 AS v FROM "+tables.off+
		" UNION ALL SELECT forge, repo_full_name, 1 FROM "+tables.on+" ORDER BY v",
		func(key string, on bool) { out.Own[key] = on })
	if err != nil {
		return dashboard.RepoSetting{}, err
	}
	// Only a default that is on can be kept from a repo by ignoring it.
	if !out.Default {
		return out, nil
	}
	ignored, err := s.IgnoredRepos(ctx)
	if err != nil {
		return dashboard.RepoSetting{}, err
	}
	for key, scope := range ignored {
		if scope.PRs {
			out.Ignored[key] = struct{}{}
		}
	}

	return out, nil
}

func (s *Store) eachRepo(ctx context.Context, query string, each func(key string, on bool)) error {
	rows, err := s.db.QueryContext(ctx, query)
	if err != nil {
		return fmt.Errorf("settings: list repository choices: %w", err)
	}
	defer func() { _ = rows.Close() }()

	for rows.Next() {
		var forge, repo string
		var on bool
		if err := rows.Scan(&forge, &repo, &on); err != nil {
			return fmt.Errorf("settings: scan a repository choice: %w", err)
		}
		each(WebhookDeliveryKey(forge, repo), on)
	}
	if err := rows.Err(); err != nil {
		return fmt.Errorf("settings: list repository choices: %w", err)
	}

	return nil
}

// setRepoChoice records that the user wants a control on or off for a repo. A
// value the repo would have by following the default is not stored, which is
// how "use the default" is asked for. locked says the control can't follow the
// default on this repo's forge, so turning it on is stored.
func (s *Store) setRepoChoice(ctx context.Context, setting dashboard.AutomationSetting, forge, repo string, on, locked bool) error {
	tables := tablesOf[setting]
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("settings: save the repository choice: %w", err)
	}
	defer func() { _ = tx.Rollback() }()

	var def, ignored bool
	err = tx.QueryRowContext(ctx, `SELECT
		COALESCE((SELECT enabled FROM automation_defaults WHERE setting = ?), 0),
		EXISTS (SELECT 1 FROM ignored_repos WHERE forge = ? AND repo_full_name = ? AND ignore_prs)`,
		setting, forge, repo).Scan(&def, &ignored)
	if err != nil {
		return fmt.Errorf("settings: save the repository choice: %w", err)
	}

	for _, table := range []string{tables.on, tables.off} {
		if _, err := tx.ExecContext(ctx, "DELETE FROM "+table+" WHERE forge = ? AND repo_full_name = ?", forge, repo); err != nil { //nolint:gosec // G202: a constant table name
			return fmt.Errorf("settings: save the repository choice: %w", err)
		}
	}
	// An ignored or locked repo doesn't get the default, so "on" is stored
	// there though it matches.
	if on != def || (on && (ignored || locked)) {
		table := tables.off
		if on {
			table = tables.on
		}
		if _, err := tx.ExecContext(ctx, "INSERT INTO "+table+" (forge, repo_full_name) VALUES (?, ?)", forge, repo); err != nil { //nolint:gosec // G202: a constant table name
			return fmt.Errorf("settings: save the repository choice: %w", err)
		}
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("settings: save the repository choice: %w", err)
	}

	return nil
}

// SettleRepoDefaults gives an upgraded install the defaults it is owed: each is
// the value more than half of the tracked repos have, and the repos that differ
// keep theirs as their own, so none changes. It does nothing once they are set,
// or while the saved Forgejo instance is not among the forges read.
func (s *Store) SettleRepoDefaults(ctx context.Context, read dashboard.SettledRead) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("settings: settle the repository defaults: %w", err)
	}
	defer func() { _ = tx.Rollback() }()

	pending, err := pendingDefaults(ctx, tx)
	if err != nil || len(pending) == 0 {
		return err
	}
	var forgejo bool
	err = tx.QueryRowContext(ctx, "SELECT EXISTS (SELECT 1 FROM settings WHERE id = 1 AND forgejo_url != '')").Scan(&forgejo)
	if err != nil {
		return fmt.Errorf("settings: settle the repository defaults: %w", err)
	}
	if forgejo && !slices.Contains(read.Forges, dashboard.ForgeForgejo) {
		return nil
	}

	for _, setting := range pending {
		if err := settleDefault(ctx, tx, setting, read); err != nil {
			return fmt.Errorf("settings: settle the repository defaults: %w", err)
		}
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("settings: settle the repository defaults: %w", err)
	}

	return nil
}

func pendingDefaults(ctx context.Context, tx *sql.Tx) ([]dashboard.AutomationSetting, error) {
	rows, err := tx.QueryContext(ctx, "SELECT setting FROM automation_defaults WHERE enabled IS NULL")
	if err != nil {
		return nil, fmt.Errorf("settings: read the repository defaults: %w", err)
	}
	defer func() { _ = rows.Close() }()

	var out []dashboard.AutomationSetting
	for rows.Next() {
		var setting dashboard.AutomationSetting
		if err := rows.Scan(&setting); err != nil {
			return nil, fmt.Errorf("settings: read the repository defaults: %w", err)
		}
		out = append(out, setting)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("settings: read the repository defaults: %w", err)
	}

	return out, nil
}

func settleDefault(ctx context.Context, tx *sql.Tx, setting dashboard.AutomationSetting, read dashboard.SettledRead) error {
	tables := tablesOf[setting]
	repos := make([]trackedRepo, 0, len(read.Tracked))
	count := 0
	for _, key := range read.Tracked {
		repo, err := readTrackedRepo(ctx, tx, setting, key, read)
		if err != nil {
			return err
		}
		repos = append(repos, repo)
		if repo.on {
			count++
		}
	}

	def := 2*count > len(read.Tracked)
	for _, repo := range repos {
		// An on repo that doesn't follow keeps its row. An off one is pinned
		// even so: un-ignoring it or lifting the lock must not turn it on.
		if !def || (repo.on && !repo.follows) {
			continue
		}
		query := "INSERT OR IGNORE INTO " + tables.off + " (forge, repo_full_name) VALUES (?, ?)" //nolint:gosec // G202: a constant table name
		if repo.on {
			query = "DELETE FROM " + tables.on + " WHERE forge = ? AND repo_full_name = ?"
		}
		if _, err := tx.ExecContext(ctx, query, repo.forge, repo.name); err != nil {
			return fmt.Errorf("keep %s/%s: %w", repo.forge, repo.name, err)
		}
	}
	if _, err := tx.ExecContext(ctx, "UPDATE automation_defaults SET enabled = ? WHERE setting = ?", def, setting); err != nil {
		return fmt.Errorf("set %s: %w", setting, err)
	}

	return nil
}

// trackedRepo is one repo as settleDefault finds it: whether the control is on,
// and whether it would get a default that is on, which an ignored repo and one
// whose forge has the control locked would not.
type trackedRepo struct {
	forge, name string
	on, follows bool
}

func readTrackedRepo(ctx context.Context, tx *sql.Tx, setting dashboard.AutomationSetting, key string, read dashboard.SettledRead) (trackedRepo, error) {
	forge, name, _ := strings.Cut(key, "/")
	out := trackedRepo{forge: forge, name: name}
	var ignored bool
	err := tx.QueryRowContext(ctx, "SELECT EXISTS (SELECT 1 FROM "+tablesOf[setting].on+" WHERE forge = ?1 AND repo_full_name = ?2),"+
		" EXISTS (SELECT 1 FROM ignored_repos WHERE forge = ?1 AND repo_full_name = ?2 AND ignore_prs)",
		forge, name).Scan(&out.on, &ignored)
	if err != nil {
		return trackedRepo{}, fmt.Errorf("read %s: %w", key, err)
	}
	locked := setting == dashboard.AutomationRebaseBots && read.Locked[dashboard.Forge(forge)]
	out.follows = !ignored && !locked

	return out, nil
}
