package settings

import (
	"context"
	"fmt"
	"strings"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// scopedAutoUpdate is the branch auto-update choices as one Aggregator may use
// them: for a self-hosted forge it names the instance the Aggregator talks to,
// and lists and forgets only the choices saved on that instance. A pass still
// running for an instance the user has left would otherwise update branches
// for repositories the user only enabled on the new one, which can have
// repositories of the same names.
type scopedAutoUpdate struct {
	*Store
	// instances maps a forge to the identity of the instance this scope serves.
	instances map[string]string
}

// AutoUpdateBranchScopedTo returns the auto-update choices scoped to instances,
// keyed by forge. A forge not in it is not self-hosted, or not told apart, and
// is used as is.
func (s *Store) AutoUpdateBranchScopedTo(instances map[string]string) dashboard.AutoUpdateBranchLister {
	identities := make(map[string]string, len(instances))
	for forge, address := range instances {
		identities[forge] = InstanceIdentity(address)
	}

	return &scopedAutoUpdate{Store: s, instances: identities}
}

// foreign reports which scoped forges hold choices of another instance, by
// forge name.
func (c *scopedAutoUpdate) foreign(ctx context.Context) (map[string]bool, error) {
	out := make(map[string]bool, len(c.instances))
	for forge, want := range c.instances {
		var held string
		err := c.db.QueryRowContext(ctx,
			`SELECT COALESCE((SELECT instance FROM choice_instances WHERE forge = ?), '')`, forge).Scan(&held)
		if err != nil {
			return nil, fmt.Errorf("settings: read the instance of the auto-update choices: %w", err)
		}
		out[forge] = held != want
	}

	return out, nil
}

// dropForeign deletes from set the keys of a scoped forge whose choices belong
// to another instance. A key is the forge, a slash, then the rest.
func dropForeign[V any](set map[string]V, foreign map[string]bool) {
	for key := range set {
		forge, _, _ := strings.Cut(key, "/")
		if foreign[forge] {
			delete(set, key)
		}
	}
}

// AutoUpdateBranchRepos is Store.AutoUpdateBranchRepos without the repos of a
// scoped forge that were enabled on another instance.
func (c *scopedAutoUpdate) AutoUpdateBranchRepos(ctx context.Context) (map[string]struct{}, error) {
	repos, err := c.Store.AutoUpdateBranchRepos(ctx)
	if err != nil {
		return nil, err
	}

	return withoutForeign(ctx, c, repos)
}

// RebaseBotsRepos is Store.RebaseBotsRepos without the repos of a scoped forge
// that were enabled on another instance.
func (c *scopedAutoUpdate) RebaseBotsRepos(ctx context.Context) (map[string]struct{}, error) {
	repos, err := c.Store.RebaseBotsRepos(ctx)
	if err != nil {
		return nil, err
	}

	return withoutForeign(ctx, c, repos)
}

// PullRequestAutoUpdates is Store.PullRequestAutoUpdates without the choices of
// a scoped forge that were made on another instance.
func (c *scopedAutoUpdate) PullRequestAutoUpdates(ctx context.Context) (map[string]bool, error) {
	choices, err := c.Store.PullRequestAutoUpdates(ctx)
	if err != nil {
		return nil, err
	}

	return withoutForeign(ctx, c, choices)
}

func withoutForeign[V any](ctx context.Context, c *scopedAutoUpdate, set map[string]V) (map[string]V, error) {
	foreign, err := c.foreign(ctx)
	if err != nil {
		return nil, err
	}
	dropForeign(set, foreign)

	return set, nil
}

// ForgetPullRequestAutoUpdates is Store.ForgetPullRequestAutoUpdates that
// deletes only while the scoped forge's choices still belong to the instance.
// The check and the delete are one statement, so a move can't land between them.
func (c *scopedAutoUpdate) ForgetPullRequestAutoUpdates(ctx context.Context, keys []string) error {
	for _, key := range keys {
		ref, ok := ParseAutoMergeKey(key)
		if !ok {
			continue
		}
		want, scoped := c.instances[ref.Forge]
		_, err := c.db.ExecContext(ctx, `
			DELETE FROM pull_request_auto_update WHERE forge = ? AND repo_full_name = ? AND number = ?
			AND (? OR EXISTS (SELECT 1 FROM choice_instances WHERE forge = ? AND instance = ?))`,
			ref.Forge, ref.Repo, ref.Number, !scoped, ref.Forge, want,
		)
		if err != nil {
			return fmt.Errorf("settings: forget pull request auto-update: %w", err)
		}
	}

	return nil
}
