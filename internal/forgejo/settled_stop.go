package forgejo

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"slices"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// maxSettledRunReads caps the runs one row, or one checks list, reads again for
// when they stopped.
const maxSettledRunReads = 5

// fillSettledStops gives each run settled from its jobs (settledRuns) the time
// it stopped, when neither earlier read had it: the runs list was read before
// the run ended, and Forgejo names no job times. The run is read on its own. One
// that answers as still going keeps no time, and a read that fails ends them.
func (c *Client) fillSettledStops(ctx context.Context, repo dashboard.RepoRef, runs []*branchRun) {
	reads := 0
	for _, r := range runs {
		if !r.settled || !unset(r.StoppedAt) {
			continue
		}
		if reads == maxSettledRunReads {
			return
		}
		reads++
		stopped, err := c.runStop(ctx, repo, r.ID)
		if err != nil {
			slog.Warn("read default-branch run failed", "forge", dashboard.ForgeForgejo, "repo", repo.FullName, "run", r.ID, "error", err)

			return
		}
		r.StoppedAt = stopped
	}
}

// runStop reads when run id of repo stopped, zero for one that is not over.
func (c *Client) runStop(ctx context.Context, repo dashboard.RepoRef, id int64) (time.Time, error) {
	runPath := fmt.Sprintf("/repos/%s/%s/actions/runs/%d", repo.Owner, repo.Name, id)
	slog.Debug("forgejo request", "method", http.MethodGet, "url", runPath)
	body, resp, err := c.rawRequest(ctx, http.MethodGet, runPath, nil)
	if err != nil {
		return time.Time{}, c.forgejoError(ctx, http.MethodGet, runPath, resp, err)
	}
	var run struct {
		Status  string    `json:"status"`
		Stopped time.Time `json:"stopped"`
	}
	if err := json.Unmarshal(body, &run); err != nil {
		return time.Time{}, fmt.Errorf("forgejo: unmarshal action run response: %w", err)
	}
	over := []dashboard.CheckState{dashboard.CheckSuccess, dashboard.CheckFailure, dashboard.CheckCancelled, dashboard.CheckSkipped}
	if !slices.Contains(over, checkStateFromWorkflowStatus(run.Status)) {
		return time.Time{}, nil
	}

	return run.Stopped, nil
}
