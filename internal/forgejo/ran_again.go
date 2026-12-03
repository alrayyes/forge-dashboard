package forgejo

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"slices"
	"time"

	gitea "code.gitea.io/sdk/gitea"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// A job of an older run that was run again after the newer runs of its workflow
// had stopped is the later word, whatever their numbers say. A commit status
// shows that for the events that post one. For the others (workflow_dispatch,
// schedule, reviews) only the job does: Forgejo counts its attempts, and its
// first step starts when the latest attempt did (#5305).

// startedAfterANewer is true when run started after a newer run of its workflow
// had stopped, as one that was rerun since does: Forgejo moves a finished run's
// start when it is rerun. It costs no read, and is what keeps the job reads to
// the runs that need them.
func startedAfterANewer(run *gitea.ActionWorkflowRun, runs []*gitea.ActionWorkflowRun) bool {
	return slices.ContainsFunc(newerRunsOf(run, runs), func(n *gitea.ActionWorkflowRun) bool {
		return stoppedBefore(n, run.StartedAt)
	})
}

// stoppedBefore is true when run had stopped before at. A run still going, which
// names no end, had not.
func stoppedBefore(run *gitea.ActionWorkflowRun, at time.Time) bool {
	return !run.CompletedAt.IsZero() && run.CompletedAt.Before(at)
}

// noteRanAgain records that the latest attempt of the job at position in run
// started at since. A job of a replaced run counts again when every run that
// replaced it had stopped by then; a cancelled one replaced nothing.
func (r replacement) noteRanAgain(run *gitea.ActionWorkflowRun, position int, since time.Time, runs []*gitea.ActionWorkflowRun) {
	key := [2]int64{run.RunNumber, int64(position)}
	r.ranAgain[key] = since
	overtaken := slices.ContainsFunc(newerRunsOf(run, runs), func(n *gitea.ActionWorkflowRun) bool {
		return checkStateFromWorkflowStatus(n.Status) != dashboard.CheckCancelled && !stoppedBefore(n, since)
	})
	if r.runs[run.ID] && !overtaken {
		r.revived[key] = true
		r.named[run.RunNumber] = true
	}
}

// ranAgainAfter is true when the job at key was run again after run had stopped,
// so run has nothing newer to say about it.
func (r replacement) ranAgainAfter(key [2]int64, run *gitea.ActionWorkflowRun) bool {
	since, ok := r.ranAgain[key]

	return ok && stoppedBefore(run, since)
}

// revivedPositions is the positions of the jobs of run number that count again.
func (r replacement) revivedPositions(number int64) []int {
	var out []int
	for key := range r.revived {
		if key[0] == number {
			out = append(out, int(key[1]))
		}
	}

	return out
}

// readRanAgain notes on r every failed job, with no status pointing at it, that
// was run again after a newer run had stopped. Only a run that started since
// (startedAfterANewer) is read. Nothing is read when the statuses were not read
// whole, as nothing is replaced then.
func (c *Client) readRanAgain(ctx context.Context, owner, name string, runs []*gitea.ActionWorkflowRun, r replacement) error {
	if r.standing == nil {
		return nil
	}
	for _, run := range runs {
		if !mayHoldFailure(run) || !startedAfterANewer(run, runs) {
			continue
		}
		if err := c.readRunRanAgain(ctx, owner, name, run, runs, r); err != nil {
			return err
		}
	}

	return nil
}

// readRunRanAgain is readRanAgain for one run: its jobs are listed, and each
// failed one no status points at is read, one request each.
func (c *Client) readRunRanAgain(ctx context.Context, owner, name string, run *gitea.ActionWorkflowRun, runs []*gitea.ActionWorkflowRun, r replacement) error {
	jobs, err := c.listActionRunJobs(ctx, owner, name, run.ID)
	if err != nil {
		return err
	}
	for position, job := range jobs {
		if checkStateFromWorkflowStatus(job.Status) != dashboard.CheckFailure || r.standing[[2]int64{run.RunNumber, int64(position)}] {
			continue
		}
		since, again, err := c.latestRerun(ctx, owner, name, job.ID)
		if err != nil {
			return err
		}
		if again {
			r.noteRanAgain(run, position, since, runs)
		}
	}

	return nil
}

// latestRerun is when the latest attempt of a job started, and false for a job
// on its first attempt, one no runner has picked up, or one this Forgejo has no
// route to read. The SDK's job has neither the attempt nor the steps under the
// names Forgejo sends, so it is decoded here.
func (c *Client) latestRerun(ctx context.Context, owner, name string, jobID int64) (time.Time, bool, error) {
	jobPath := fmt.Sprintf("/repos/%s/%s/actions/jobs/%d", owner, name, jobID)
	slog.Debug("forgejo request", "method", http.MethodGet, "url", jobPath)
	body, resp, err := c.rawRequest(ctx, http.MethodGet, jobPath, nil)
	if err != nil {
		if resp != nil && resp.StatusCode == http.StatusNotFound {
			c.recordRequest(ctx, http.MethodGet, jobPath, resp.StatusCode, string(dashboard.ForgeErrorNotFound))

			return time.Time{}, false, nil
		}

		return time.Time{}, false, c.forgejoError(ctx, http.MethodGet, jobPath, resp, err)
	}
	var job struct {
		Attempt int64 `json:"attempt"`
		Steps   []struct {
			Started time.Time `json:"started"`
		} `json:"steps"`
	}
	if err := json.Unmarshal(body, &job); err != nil {
		return time.Time{}, false, fmt.Errorf("forgejo: unmarshal action job response: %w", err)
	}
	if job.Attempt < 2 || len(job.Steps) == 0 || job.Steps[0].Started.IsZero() {
		return time.Time{}, false, nil
	}

	return job.Steps[0].Started, true, nil
}
