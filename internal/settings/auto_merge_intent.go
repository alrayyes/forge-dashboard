package settings

import (
	"context"
	"fmt"
	"strconv"
	"strings"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// AutoMergeKey is how a pull request's forge, repo and number combine into the
// key AutoMergeIntents' returned set uses.
func AutoMergeKey(forge, repoFullName string, number int) string {
	return forge + "/" + repoFullName + "#" + strconv.Itoa(number)
}

// ParseAutoMergeKey is AutoMergeKey the other way round: the forge, repo and
// number a key was built from. False for a string that isn't one.
func ParseAutoMergeKey(key string) (PullRequestRef, bool) {
	forge, rest, ok := strings.Cut(key, "/")
	if !ok {
		return PullRequestRef{}, false
	}
	repo, last, ok := strings.CutLast(rest, "#")
	if !ok {
		return PullRequestRef{}, false
	}
	number, err := strconv.Atoi(last)
	if err != nil {
		return PullRequestRef{}, false
	}

	return PullRequestRef{Forge: forge, Repo: repo, Number: number}, true
}

// ArmAutoMerge records that the user asked this app to merge the pull request
// once its checks pass. Forgejo's pull request JSON has no auto-merge field, so
// the app's own intent lives here. Idempotent: arming an armed pull request keeps the
// original time.
func (s *Store) ArmAutoMerge(ctx context.Context, forge, repoFullName string, number int) error {
	_, err := s.db.ExecContext(ctx, `
		INSERT INTO auto_merge_intents (forge, repo_full_name, number, armed_at)
		VALUES (?, ?, ?, ?)
		ON CONFLICT (forge, repo_full_name, number) DO NOTHING`,
		forge, repoFullName, number, time.Now().UTC(),
	)
	if err != nil {
		return fmt.Errorf("settings: arm auto-merge: %w", err)
	}

	return nil
}

// CancelAutoMerge reverses ArmAutoMerge. Idempotent: cancelling a pull
// request that was never armed is a no-op, not an error.
func (s *Store) CancelAutoMerge(ctx context.Context, forge, repoFullName string, number int) error {
	_, err := s.RemoveAutoMergeIntent(ctx, forge, repoFullName, number)

	return err
}

// RemoveAutoMergeIntent is CancelAutoMerge that also says whether there was
// an intent to remove.
func (s *Store) RemoveAutoMergeIntent(ctx context.Context, forge, repoFullName string, number int) (bool, error) {
	res, err := s.db.ExecContext(ctx, `
		DELETE FROM auto_merge_intents WHERE forge = ? AND repo_full_name = ? AND number = ?`,
		forge, repoFullName, number,
	)
	if err != nil {
		return false, fmt.Errorf("settings: cancel auto-merge: %w", err)
	}
	removed, err := res.RowsAffected()
	if err != nil {
		return false, fmt.Errorf("settings: cancel auto-merge: %w", err)
	}

	return removed > 0, nil
}

// AutoMergeIntents returns, keyed by AutoMergeKey, every pull request the user
// has armed — empty, never an error, when none is armed.
func (s *Store) AutoMergeIntents(ctx context.Context) (map[string]struct{}, error) {
	rows, err := s.db.QueryContext(ctx,
		`SELECT forge, repo_full_name, number FROM auto_merge_intents`,
	)
	if err != nil {
		return nil, fmt.Errorf("settings: list auto-merge intents: %w", err)
	}
	defer func() { _ = rows.Close() }()

	armed := make(map[string]struct{})
	for rows.Next() {
		var forge, repoFullName string
		var number int
		if err := rows.Scan(&forge, &repoFullName, &number); err != nil {
			return nil, fmt.Errorf("settings: scan auto-merge intent row: %w", err)
		}
		armed[AutoMergeKey(forge, repoFullName, number)] = struct{}{}
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("settings: list auto-merge intents: %w", err)
	}

	return armed, nil
}

// scopedAutoMerge is the auto-merge store as one Aggregator may use it: for a
// self-hosted forge it names the instance the Aggregator talks to, and sees and
// clears only the choices made on that instance. Without it a pass still
// running for an instance the user has left would merge, or clear, what was
// armed on the new one, which can have repositories of the same names.
type scopedAutoMerge struct {
	store *Store
	// instances maps a forge to the identity of the instance this scope serves.
	instances map[string]string
}

// AutoMergeScopedTo returns the store scoped to instances, keyed by forge. A
// forge not in it is not self-hosted, or not told apart, and is used as is.
func (s *Store) AutoMergeScopedTo(instances map[string]string) dashboard.AutoMergeStore {
	identities := make(map[string]string, len(instances))
	for forge, address := range instances {
		identities[forge] = InstanceIdentity(address)
	}

	return &scopedAutoMerge{store: s, instances: identities}
}

// AutoMergeIntents is Store.AutoMergeIntents without the choices of a scoped
// forge that were made on another instance.
func (c *scopedAutoMerge) AutoMergeIntents(ctx context.Context) (map[string]struct{}, error) {
	armed, err := c.store.AutoMergeIntents(ctx)
	if err != nil {
		return nil, err
	}
	for key := range armed {
		ref, ok := ParseAutoMergeKey(key)
		if !ok {
			continue
		}
		want, scoped := c.instances[ref.Forge]
		if !scoped {
			continue
		}
		var held string
		err := c.store.db.QueryRowContext(ctx,
			`SELECT COALESCE((SELECT instance FROM choice_instances WHERE forge = ?), '')`, ref.Forge).Scan(&held)
		if err != nil {
			return nil, fmt.Errorf("settings: read the instance of the armed choices: %w", err)
		}
		if held != want {
			delete(armed, key)
		}
	}

	return armed, nil
}

// CancelAutoMerge is Store.CancelAutoMerge that deletes only while the scoped
// forge's choices still belong to the instance. The check and the delete are
// one statement, so a move can't land between them.
func (c *scopedAutoMerge) CancelAutoMerge(ctx context.Context, forge, repoFullName string, number int) error {
	want, scoped := c.instances[forge]
	_, err := c.store.db.ExecContext(ctx, `
		DELETE FROM auto_merge_intents WHERE forge = ? AND repo_full_name = ? AND number = ?
		AND (? OR EXISTS (SELECT 1 FROM choice_instances WHERE forge = ? AND instance = ?))`,
		forge, repoFullName, number, !scoped, forge, want,
	)
	if err != nil {
		return fmt.Errorf("settings: cancel auto-merge: %w", err)
	}

	return nil
}
