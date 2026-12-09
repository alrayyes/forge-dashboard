package settings

import (
	"context"
	"fmt"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// scopedMergeStacks is the merge-stack jobs as one Aggregator may use them: for
// a self-hosted forge it names the instance the Aggregator talks to, and lists
// and saves only the jobs of that instance, as scopedQueuedActions does.
type scopedMergeStacks struct {
	*Store
	instances map[string]string
}

// MergeStackJobsScopedTo returns the jobs scoped to instances, keyed by forge.
// A forge not in it is not self-hosted, and is used as is.
func (s *Store) MergeStackJobsScopedTo(instances map[string]string) dashboard.MergeStackJobStore {
	identities := make(map[string]string, len(instances))
	for forge, address := range instances {
		identities[forge] = InstanceIdentity(address)
	}

	return &scopedMergeStacks{Store: s, instances: identities}
}

// LiveMergeStackJobs is Store.LiveMergeStackJobs without the jobs of a scoped
// forge that belong to another instance.
func (c *scopedMergeStacks) LiveMergeStackJobs(ctx context.Context) ([]dashboard.MergeStackJob, error) {
	jobs, err := c.Store.LiveMergeStackJobs(ctx)
	if err != nil {
		return nil, err
	}
	held := make(map[string]string)
	for forge := range c.instances {
		var instance string
		err := c.db.QueryRowContext(ctx,
			`SELECT COALESCE((SELECT instance FROM choice_instances WHERE forge = ?), '')`, forge).Scan(&instance)
		if err != nil {
			return nil, fmt.Errorf("settings: read the instance of the merge stack jobs: %w", err)
		}
		held[forge] = instance
	}
	out := jobs[:0]
	for _, j := range jobs {
		if want, scoped := c.instances[string(j.Forge)]; scoped && held[string(j.Forge)] != want {
			continue
		}
		out = append(out, j)
	}

	return out, nil
}

// SaveMergeStackJob is Store.SaveMergeStackJob that writes only while the
// scoped forge's choices still belong to the instance, in one statement.
func (c *scopedMergeStacks) SaveMergeStackJob(ctx context.Context, job dashboard.MergeStackJob) (bool, error) {
	want, scoped := c.instances[string(job.Forge)]
	res, err := c.db.ExecContext(ctx,
		`UPDATE merge_stack_jobs SET step = ?, phase = ?, status = ?, code = ?, message = ?, retry_at = ?, updated_at = ?, finished_at = ?
		 WHERE id = ? AND status IN `+liveMergeStackStatuses+`
		 AND (? OR EXISTS (SELECT 1 FROM choice_instances WHERE forge = ? AND instance = ?))`,
		job.Step, string(job.Phase), string(job.Status), string(job.Code), job.Message, nullTime(job.RetryAt), job.UpdatedAt.UTC(), nullTime(job.FinishedAt),
		job.ID, !scoped, string(job.Forge), want)
	if err != nil {
		return false, fmt.Errorf("settings: save merge stack job: %w", err)
	}
	n, err := res.RowsAffected()
	if err != nil {
		return false, fmt.Errorf("settings: save merge stack job: %w", err)
	}

	return n > 0, nil
}
