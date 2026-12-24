package settings

import (
	"context"
	"fmt"
	"net/url"
	"slices"
	"strings"
)

// choiceInstancesSchema remembers which instance of a self-hosted forge its
// per-repository choices were made on. The choices are keyed by forge and
// "owner/repo" alone, so without it they would apply to whatever repository has
// the same name on the next instance (#5286). Disconnecting leaves the row, so
// signing in to the same instance again keeps them.
const choiceInstancesSchema = `
	CREATE TABLE IF NOT EXISTS choice_instances (
		forge TEXT PRIMARY KEY,
		instance TEXT NOT NULL
	);
`

// choiceTables hold everything stored about a forge's repositories and their
// pull requests. A save of another Forgejo instance empties them of Forgejo's
// rows, and ForgejoChoices looks for those same rows.
var choiceTables = []string{
	"auto_merge_intents",
	"queued_actions",
	"merge_stack_jobs",
	"ignored_repos",
	"auto_update_branch_repos",
	"rebase_bots_repos",
	"pull_request_auto_update",
	"hidden_pull_requests",
	"hidden_needs_you",
	"webhook_deliveries",
}

// instanceReadTables hold what was read from a forge's instance. A move empties
// them too, but they are no choice of the person's, so ForgejoChoices leaves
// them out and asks nothing about them.
var instanceReadTables = []string{"releases", "release_reads", "release_delivered", "milestones", "milestone_reads", "milestone_delivered"}

// ForgejoChoices says whether anything is stored that saving another Forgejo
// instance would delete, and the identity of the instance it belongs to. The
// identity is empty when nothing is stored, and when the owner isn't known: no
// address was recorded, or one without a host, which no savable address
// matches and which may hold anything.
func (s *Store) ForgejoChoices(ctx context.Context) (instance string, stored bool, err error) {
	found := make([]string, 0, len(choiceTables))
	for _, table := range choiceTables {
		found = append(found, "EXISTS (SELECT 1 FROM "+table+" WHERE forge = ?1)")
	}

	// One statement, so a save in between can't pair one instance's rows with
	// another's name. The table names are constants of this file, never input.
	query := "SELECT " + strings.Join(found, " OR ") +
		", COALESCE((SELECT instance FROM choice_instances WHERE forge = ?1), '')"
	if err := s.db.QueryRowContext(ctx, query, forgejoForge).Scan(&stored, &instance); err != nil {
		return "", false, fmt.Errorf("settings: look for forgejo choices: %w", err)
	}
	if u, err := url.Parse(instance); !stored || err != nil || u.Host == "" {
		return "", stored, nil
	}

	return instance, true, nil
}

// InstanceIdentity is the form two addresses of one instance share: the scheme
// and host in lower case, without the scheme's default port or a trailing
// slash. A path stays, since two instances can share a host.
func InstanceIdentity(address string) string {
	u, err := url.Parse(address)
	if err != nil || u.Host == "" {
		return strings.TrimRight(address, "/")
	}

	scheme, host := strings.ToLower(u.Scheme), strings.ToLower(u.Host)
	switch scheme {
	case "https":
		host = strings.TrimSuffix(host, ":443")
	case "http":
		host = strings.TrimSuffix(host, ":80")
	}

	return scheme + "://" + host + strings.TrimRight(u.EscapedPath(), "/")
}

// SavedForgejoInstance is the identity of the Forgejo instance now saved, empty
// when none is.
func (s *Store) SavedForgejoInstance(ctx context.Context) (string, error) {
	var address string
	err := s.db.QueryRowContext(ctx,
		`SELECT COALESCE((SELECT forgejo_url FROM settings WHERE id = 1), '')`,
	).Scan(&address)
	if err != nil {
		return "", fmt.Errorf("settings: read the saved instance: %w", err)
	}
	if address == "" {
		return "", nil
	}

	return InstanceIdentity(address), nil
}

// rememberSavedInstance runs at startup. It records the saved Forgejo address
// as the instance of the choices already stored, for a database from before
// choice_instances. When one is already recorded and isn't the saved address
// (a release rolled back, the link moved, then upgraded again), the Forgejo
// choices are dropped and the saved address recorded, in one transaction.
func (s *Store) rememberSavedInstance(ctx context.Context) error {
	var address string
	err := s.db.QueryRowContext(ctx,
		`SELECT COALESCE((SELECT forgejo_url FROM settings WHERE id = 1), '')`,
	).Scan(&address)
	if err != nil {
		return fmt.Errorf("settings: read the saved instance: %w", err)
	}
	if address == "" {
		return nil
	}

	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("settings: remember the saved instance: %w", err)
	}
	defer func() { _ = tx.Rollback() }()

	_, err = tx.ExecContext(ctx,
		`INSERT INTO choice_instances (forge, instance) VALUES (?, ?) ON CONFLICT (forge) DO NOTHING`,
		forgejoForge, InstanceIdentity(address))
	if err != nil {
		return fmt.Errorf("settings: remember the saved instance: %w", err)
	}
	if err := moveForgejoChoices(ctx, tx, address); err != nil {
		return err
	}

	if err := tx.Commit(); err != nil {
		return fmt.Errorf("settings: remember the saved instance: %w", err)
	}

	return nil
}

// moveForgejoChoices runs in the transaction that saves address. When it names
// another instance than the one the Forgejo choices were made on, or none is
// known, they are deleted, so nothing armed or queued acts on a repository of
// the new one. An empty address changes nothing.
func moveForgejoChoices(ctx context.Context, q queryer, address string) error {
	if address == "" {
		return nil
	}

	res, err := q.ExecContext(ctx,
		`INSERT INTO choice_instances (forge, instance) VALUES (?, ?)
		 ON CONFLICT (forge) DO UPDATE SET instance = excluded.instance WHERE instance != excluded.instance`,
		forgejoForge, InstanceIdentity(address))
	if err != nil {
		return fmt.Errorf("settings: save the instance: %w", err)
	}
	moved, err := res.RowsAffected()
	if err != nil {
		return fmt.Errorf("settings: save the instance: %w", err)
	}
	if moved == 0 {
		return nil
	}

	for _, table := range slices.Concat(choiceTables, instanceReadTables) {
		if _, err := q.ExecContext(ctx, "DELETE FROM "+table+" WHERE forge = ?", forgejoForge); err != nil {
			return fmt.Errorf("settings: forget the other instance's choices: %w", err)
		}
	}

	return nil
}
