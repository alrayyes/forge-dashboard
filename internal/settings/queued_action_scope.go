package settings

import (
	"context"
	"fmt"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// scopedQueuedActions is the queue as one Aggregator may use it: for a
// self-hosted forge it names the instance the Aggregator talks to, and lists
// and settles only the actions queued on that instance. A runner still going
// for an instance the user has left would otherwise act on the new one's
// pull requests through the old forge.
type scopedQueuedActions struct {
	*Store
	// instances maps a forge to the identity of the instance this scope serves.
	instances map[string]string
}

// QueuedActionsScopedTo returns the queue scoped to instances, keyed by forge.
// A forge not in it is not self-hosted, or not told apart, and is used as is.
func (s *Store) QueuedActionsScopedTo(instances map[string]string) dashboard.QueuedActionStore {
	identities := make(map[string]string, len(instances))
	for forge, address := range instances {
		identities[forge] = InstanceIdentity(address)
	}

	return &scopedQueuedActions{Store: s, instances: identities}
}

// QueuedActions is Store.QueuedActions without the actions of a scoped forge
// that were queued on another instance.
func (c *scopedQueuedActions) QueuedActions(ctx context.Context) ([]dashboard.QueuedAction, error) {
	items, err := c.Store.QueuedActions(ctx)
	if err != nil {
		return nil, err
	}
	held := make(map[string]string)
	for forge := range c.instances {
		var instance string
		err := c.db.QueryRowContext(ctx,
			`SELECT COALESCE((SELECT instance FROM choice_instances WHERE forge = ?), '')`, forge).Scan(&instance)
		if err != nil {
			return nil, fmt.Errorf("settings: read the instance of the queued actions: %w", err)
		}
		held[forge] = instance
	}
	out := items[:0]
	for _, q := range items {
		if want, scoped := c.instances[string(q.Forge)]; scoped && held[string(q.Forge)] != want {
			continue
		}
		out = append(out, q)
	}

	return out, nil
}

// UpdateQueuedAction is Store.UpdateQueuedAction that writes only while the
// scoped forge's choices still belong to the instance. The check and the write
// are one statement, so a move can't land between them.
func (c *scopedQueuedActions) UpdateQueuedAction(ctx context.Context, q dashboard.QueuedAction) (bool, error) {
	want, scoped := c.instances[string(q.Forge)]
	var finishedAt any
	if q.FinishedAt != nil {
		finishedAt = q.FinishedAt.UTC()
	}
	res, err := c.db.ExecContext(ctx,
		`UPDATE queued_actions SET status = ?, run_at = ?, finished_at = ?, code = ?, message = ?
		 WHERE id = ? AND status = ?
		 AND (? OR EXISTS (SELECT 1 FROM choice_instances WHERE forge = ? AND instance = ?))`,
		string(q.Status), q.RunAt.UTC(), finishedAt, string(q.Code), q.Message,
		q.ID, string(dashboard.QueuedWaiting), !scoped, string(q.Forge), want,
	)
	if err != nil {
		return false, fmt.Errorf("settings: update queued action: %w", err)
	}
	n, err := res.RowsAffected()
	if err != nil {
		return false, fmt.Errorf("settings: update queued action: %w", err)
	}

	return n > 0, nil
}
