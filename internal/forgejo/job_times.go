package forgejo

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"slices"
	"sync"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// Forgejo's job list names no times. Only the route that reads one job has them,
// as the start and stop of its latest attempt's steps, so a checks list reads
// them there for its finished jobs. A finished attempt never changes, so each is
// read once and kept.
const (
	// maxJobTimeReads caps the jobs one checks list reads for their times. The
	// rest are read by later lists, since what was read is kept.
	maxJobTimeReads = 20
	// jobTimeBudget caps how long those reads may hold up the list.
	jobTimeBudget = 5 * time.Second
	// jobTimeRetryDelay is how long a job whose read failed is left alone, so
	// it doesn't take the same place in every list.
	jobTimeRetryDelay = time.Minute
	// maxJobTimes caps how many attempts' times are kept.
	maxJobTimes = 5000
)

// errJobTimeBudget is why a list's job time reads were cut off: our own time
// for them ran out.
var errJobTimeBudget = errors.New("forgejo: out of time for job times")

// oneJob is a job as the one-job route sends it. The SDK has no call for the
// route, and reads neither "attempt" nor the steps' "started" and "stopped".
type oneJob struct {
	Attempt int64  `json:"attempt"`
	Status  string `json:"status"`
	Steps   []struct {
		Started time.Time `json:"started"`
		Stopped time.Time `json:"stopped"`
	} `json:"steps"`
}

// attemptTimes is when an attempt of a job started and stopped. Both are zero
// for one that finished without running.
type attemptTimes struct{ started, stopped time.Time }

// times is the attempt's start, that of its first step, and its stop, that of
// its last. final is false while the answer can still change. A finished job
// has no steps when no runner picked the attempt up, and never will.
func (j oneJob) times() (t attemptTimes, final bool) {
	if !finishedJob(checkStateFromWorkflowStatus(j.Status)) {
		return attemptTimes{}, false
	}
	if len(j.Steps) == 0 {
		return attemptTimes{}, true
	}
	t = attemptTimes{started: j.Steps[0].Started, stopped: j.Steps[len(j.Steps)-1].Stopped}
	if t.stopped.IsZero() {
		return attemptTimes{}, false
	}

	return t, true
}

// finishedJob reports whether a job in state is over and may have run. A
// skipped job never runs.
func finishedJob(state dashboard.CheckState) bool {
	return slices.Contains([]dashboard.CheckState{dashboard.CheckSuccess, dashboard.CheckFailure, dashboard.CheckCancelled}, state)
}

// jobTimes keeps the times of finished attempts, and which attempts are not
// worth a read: those no runner picked up, and for a while those whose read
// failed. It is safe for use by several goroutines.
type jobTimes struct {
	mu       sync.Mutex
	kept     *lru[attemptTimes]
	neverRan *lru[struct{}]
	failed   *lru[time.Time]
	// noRoute is set when the one-job route last answered 404 and cleared by
	// the next answer that came from it. A Forgejo before 17 has no such route,
	// and a missing job answers the same, so one 404 only makes lists probe.
	noRoute bool
	now     func() time.Time
}

func newJobTimes(limit int) *jobTimes {
	return &jobTimes{
		kept: newLRU[attemptTimes](limit), neverRan: newLRU[struct{}](limit), failed: newLRU[time.Time](limit), now: time.Now,
	}
}

func attemptName(owner, name string, id, attempt int64) string {
	return fmt.Sprintf("%s.%d", jobKeyName(owner, name, id), attempt)
}

func (t *jobTimes) get(key string) (attemptTimes, bool) {
	t.mu.Lock()
	defer t.mu.Unlock()

	return t.kept.get(key)
}

// noteListed notes which of the listed jobs of owner/name no runner has picked
// up. One that has been since is forgotten.
func (t *jobTimes) noteListed(owner, name string, listed []*listedJob) {
	t.mu.Lock()
	defer t.mu.Unlock()
	for _, j := range listed {
		key := attemptName(owner, name, j.ID, j.job().RunAttempt)
		if j.neverRan() {
			t.neverRan.put(key, struct{}{})
		} else {
			t.neverRan.remove(key)
		}
	}
}

// skips reports whether the attempt named key is not worth a read now.
func (t *jobTimes) skips(key string) bool {
	t.mu.Lock()
	defer t.mu.Unlock()
	if _, ok := t.neverRan.get(key); ok {
		return true
	}
	until, ok := t.failed.get(key)

	return ok && t.now().Before(until)
}

// routeMissing reports whether the last read of the one-job route answered 404.
func (t *jobTimes) routeMissing() bool {
	t.mu.Lock()
	defer t.mu.Unlock()

	return t.noRoute
}

func (t *jobTimes) setRouteMissing(missing bool) {
	t.mu.Lock()
	defer t.mu.Unlock()
	t.noRoute = missing
}

// fail leaves the attempt named key alone for a while.
func (t *jobTimes) fail(key string) {
	t.mu.Lock()
	defer t.mu.Unlock()
	t.failed.put(key, t.now().Add(jobTimeRetryDelay))
}

// keep notes what job answered for job id of owner/name, if that is final.
func (t *jobTimes) keep(owner, name string, id int64, job oneJob) {
	times, final := job.times()
	if !final {
		return
	}
	t.mu.Lock()
	defer t.mu.Unlock()
	t.kept.put(attemptName(owner, name, id, job.Attempt), times)
}

// readOneJob reads job id of owner/name, and false for one this Forgejo has no
// route to read or no longer has.
func (c *Client) readOneJob(ctx context.Context, owner, name string, id int64) (oneJob, bool, error) {
	jobPath := fmt.Sprintf("/repos/%s/%s/actions/jobs/%d", owner, name, id)
	slog.Debug("forgejo request", "method", http.MethodGet, "url", jobPath)
	body, resp, err := c.rawRequest(ctx, http.MethodGet, jobPath, nil)
	if err != nil {
		if gaveUp(ctx) {
			// We stopped waiting: that is not the forge failing the request.
			return oneJob{}, false, fmt.Errorf("forgejo: read action job: %w", err)
		}
		if resp != nil && resp.StatusCode == http.StatusNotFound {
			c.recordRequest(ctx, http.MethodGet, jobPath, resp.StatusCode, string(dashboard.ForgeErrorNotFound))
			c.jobTimes.setRouteMissing(true)

			return oneJob{}, false, nil
		}

		return oneJob{}, false, c.forgejoError(ctx, http.MethodGet, jobPath, resp, err)
	}
	var job oneJob
	if err := decodeRaw(ctx, jobPath, resp, body, &job); err != nil {
		return oneJob{}, false, fmt.Errorf("forgejo: unmarshal action job response: %w", err)
	}
	c.jobTimes.setRouteMissing(false)
	c.jobTimes.keep(owner, name, id, job)

	return job, true, nil
}

// gaveUp reports whether ctx ended because the caller left or a list's own time
// for job times ran out.
func gaveUp(ctx context.Context) bool {
	return errors.Is(ctx.Err(), context.Canceled) || errors.Is(context.Cause(ctx), errJobTimeBudget)
}

// addJobTimes fills the start and finish of each finished check that has an
// attempt and no finish time, and notes the finish in its job's excerpt key, so
// the excerpt of a settled log is kept. Failed jobs are read first. The times
// are extra: the checks stand without those that can't be read.
func (c *Client) addJobTimes(ctx context.Context, owner, name string, checks []dashboard.Check, keys map[int64]excerptKey) {
	ctx, done := context.WithTimeoutCause(ctx, c.jobTimeBudget, errJobTimeBudget)
	defer done()
	reader := &jobTimeReader{client: c, owner: owner, name: name}
	for _, i := range wantingTimes(checks) {
		id := checks[i].JobID
		times := reader.times(ctx, id, checks[i].JobAttempt)
		if times.stopped.IsZero() {
			continue
		}
		setTimes(&checks[i], times)
		if k, ok := keys[id]; ok {
			keys[id] = k.finishedAt(times.stopped)
		}
	}
}

// wantingTimes is the indexes of the finished checks that have an attempt and no
// finish time, failed ones first.
func wantingTimes(checks []dashboard.Check) []int {
	var wanting []int
	for i, check := range checks {
		if check.JobID != 0 && check.JobAttempt != 0 && check.CompletedAt == nil && finishedJob(check.State) {
			wanting = append(wanting, i)
		}
	}
	slices.SortStableFunc(wanting, func(a, b int) int {
		return brokenFirst(checks[a].State) - brokenFirst(checks[b].State)
	})

	return wanting
}

// jobTimeReader answers one checks list's job times, from what is kept and
// otherwise from the forge.
type jobTimeReader struct {
	client      *Client
	owner, name string
	reads       int
	// refused is set once the forge answers in a way it would for any job.
	refused bool
	// probed is set once this list asked a job while the route seemed missing.
	probed bool
}

// times is when attempt of job id started and stopped, zero when that isn't
// known.
func (r *jobTimeReader) times(ctx context.Context, id, attempt int64) attemptTimes {
	if kept, ok := r.client.jobTimes.get(attemptName(r.owner, r.name, id, attempt)); ok {
		return kept
	}
	key := attemptName(r.owner, r.name, id, attempt)
	if r.refused || r.reads == maxJobTimeReads || ctx.Err() != nil || r.client.jobTimes.skips(key) {
		return attemptTimes{}
	}
	// While the route seems missing, a list asks one job to see whether it
	// still is. An answer clears that, and the list goes on.
	if r.client.jobTimes.routeMissing() {
		if r.probed {
			return attemptTimes{}
		}
		r.probed = true
	}
	r.reads++
	job, found, err := r.client.readOneJob(ctx, r.owner, r.name, id)
	if err != nil || !found {
		slog.Debug("forgejo job times unavailable", "repo", r.owner+"/"+r.name, "job", id, "error", err)
		// A caller that left says nothing about the job. One that used up the
		// list's time does.
		if !errors.Is(ctx.Err(), context.Canceled) {
			r.client.jobTimes.fail(key)
		}
		r.refused = refusesEveryJob(err)

		return attemptTimes{}
	}
	// A job run again since it was listed answers for another attempt.
	if job.Attempt != attempt {
		return attemptTimes{}
	}
	times, _ := job.times()

	return times
}

// refusesEveryJob reports whether err would meet the next job's read too: the
// token is refused or can't be renewed, the rate is limited, or nothing answered. A job that is
// missing or that the forge fails on says nothing about the others.
func refusesEveryJob(err error) bool {
	clientErr, ok := errors.AsType[*dashboard.ClientError](err)
	if !ok {
		return false
	}

	return clientErr.TokenNotRenewed ||
		clientErr.Kind == dashboard.ForgeErrorUnauthorized ||
		clientErr.Kind == dashboard.ForgeErrorRateLimited ||
		clientErr.Kind == dashboard.ForgeErrorUnreachable
}

func brokenFirst(state dashboard.CheckState) int {
	if isBroken(state) {
		return 0
	}

	return 1
}

func setTimes(check *dashboard.Check, times attemptTimes) {
	if !times.started.IsZero() {
		check.StartedAt = &times.started
	}
	check.CompletedAt = &times.stopped
}
