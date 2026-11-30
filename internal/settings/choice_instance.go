package settings

import (
	"context"
	"fmt"
	"net/url"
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

// forgetForgejoChoices deletes everything stored about Forgejo repositories and
// their pull requests.
var forgetForgejoChoices = []string{
	`DELETE FROM auto_merge_intents WHERE forge = ?`,
	`DELETE FROM queued_actions WHERE forge = ?`,
	`DELETE FROM ignored_repos WHERE forge = ?`,
	`DELETE FROM auto_update_branch_repos WHERE forge = ?`,
	`DELETE FROM rebase_bots_repos WHERE forge = ?`,
	`DELETE FROM pull_request_auto_update WHERE forge = ?`,
	`DELETE FROM hidden_pull_requests WHERE forge = ?`,
	`DELETE FROM webhook_deliveries WHERE forge = ?`,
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

// rememberSavedInstance records the saved Forgejo address as the instance of
// the choices already stored, for a database from before choice_instances.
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

	_, err = s.db.ExecContext(ctx,
		`INSERT INTO choice_instances (forge, instance) VALUES (?, ?) ON CONFLICT (forge) DO NOTHING`,
		forgejoForge, InstanceIdentity(address))
	if err != nil {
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

	for _, statement := range forgetForgejoChoices {
		if _, err := q.ExecContext(ctx, statement, forgejoForge); err != nil {
			return fmt.Errorf("settings: forget the other instance's choices: %w", err)
		}
	}

	return nil
}
