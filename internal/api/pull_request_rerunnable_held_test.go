package api_test

import (
	"context"
	"encoding/json"
	"net/http"
	"sync/atomic"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// heldRerunSource is keptChecksSource with a failing row, a job list of its own
// and a count of the rerun probes it was asked, the reads a held answer spares.
type heldRerunSource struct {
	*keptChecksSource
	checks []dashboard.Check
	probed atomic.Int64
	// reread holds a reread of the row open until it is closed.
	reread chan struct{}
}

func (s *heldRerunSource) FetchRepo(context.Context, string, string, string) ([]dashboard.PullRequest, []dashboard.Issue, error) {
	<-s.reread

	return nil, nil, nil
}

func (s *heldRerunSource) RefreshPending(context.Context, []dashboard.PullRequestRef) (dashboard.PendingResult, error) {
	<-s.reread

	return dashboard.PendingResult{}, nil
}

func (s *heldRerunSource) Fetch(ctx context.Context) dashboard.Result {
	res := s.keptChecksSource.Fetch(ctx)
	res.PullRequests[0].CI = dashboard.CIFailure

	return res
}

func (s *heldRerunSource) ListChecks(_ context.Context, _, _ string, _ int) ([]dashboard.Check, error) {
	return s.checks, nil
}

func (s *heldRerunSource) CanRerunFailedChecks(_ context.Context, _, _ string, _ int) error {
	s.probed.Add(1)

	return nil
}

func newHeldRerunFixture(t *testing.T, checks ...dashboard.Check) (*keptChecksFixture, *heldRerunSource) {
	t.Helper()
	source := &heldRerunSource{keptChecksSource: &keptChecksSource{}, checks: checks, reread: make(chan struct{})}
	srvURL, cookie, svc := newTestServerWithService(t, source, func(_ time.Duration, f func()) func() bool {
		return time.AfterFunc(time.Millisecond, f).Stop
	})
	// After the server's own cleanup is registered, so it runs first and the
	// held reread doesn't keep the service from stopping.
	t.Cleanup(func() { close(source.reread) })
	require.Eventually(t, func() bool { return len(svc.Get().PullRequests) == 1 }, pollBudget, 5*time.Millisecond)

	return &keptChecksFixture{srvURL: srvURL, cookie: cookie, source: source.keptChecksSource, svc: svc, t: t}, source
}

func (f *keptChecksFixture) rerunnable() map[string]any {
	f.t.Helper()
	req, err := http.NewRequest(http.MethodGet, f.srvURL+"/api/v1/pull-requests/rerunnable?forge=github&fullName="+keptChecksRepo+"&number=5", nil)
	require.NoError(f.t, err)
	req.AddCookie(f.cookie)
	resp, err := testClient(f.t).Do(req)
	require.NoError(f.t, err)
	defer func() { _ = resp.Body.Close() }()
	require.Equal(f.t, http.StatusOK, resp.StatusCode)
	var got map[string]any
	require.NoError(f.t, json.NewDecoder(resp.Body).Decode(&got))

	return got
}

func failedJob() dashboard.Check {
	return dashboard.Check{Name: "test", State: dashboard.CheckFailure, RunID: 11, RunAttempt: 1, JobID: 21}
}

func TestPullRequestRerunnable_AKeptListWithAFailedJobAnswersYesWithoutAskingTheForge(t *testing.T) {
	t.Parallel()
	f, src := newHeldRerunFixture(t, failedJob())
	f.get(false)

	got := f.rerunnable()

	assert.Equal(t, map[string]any{"rerunnable": true}, got)
	assert.Zero(t, src.probed.Load())
}

func TestPullRequestRerunnable_AKeptListWithNoFailedJobAnswersNoWithoutAskingTheForge(t *testing.T) {
	t.Parallel()
	f, src := newHeldRerunFixture(t,
		// Another app's failed check has a check id and no run.
		dashboard.Check{Name: "external", State: dashboard.CheckFailure, JobID: 31},
		dashboard.Check{Name: "test", State: dashboard.CheckSuccess, RunID: 11, JobID: 21},
	)
	f.get(false)

	got := f.rerunnable()

	assert.Equal(t, map[string]any{"rerunnable": false, "reason": "no failed GitHub Actions job to rerun on this pull request"}, got)
	assert.Zero(t, src.probed.Load())
}

func TestPullRequestRerunnable_WithNothingHeldAsksTheForge(t *testing.T) {
	t.Parallel()
	f, src := newHeldRerunFixture(t, failedJob())

	f.rerunnable()

	assert.EqualValues(t, 1, src.probed.Load())
}

func TestPullRequestRerunnable_AStaleKeptListAsksTheForge(t *testing.T) {
	t.Parallel()
	f, src := newHeldRerunFixture(t, failedJob())
	f.get(false)
	f.svc.RecordCheckDelivery(dashboard.ForgeGitHub, keptChecksRepo, keptChecksHead)

	f.rerunnable()

	assert.EqualValues(t, 1, src.probed.Load())
}

func runningJob() dashboard.Check {
	return dashboard.Check{Name: "test", State: dashboard.CheckRunning, RunID: 11, RunAttempt: 1, JobID: 21}
}

func failedJobFactFor(runID, jobID int64, conclusion string) dashboard.CheckFact {
	return dashboard.CheckFact{
		Forge: dashboard.ForgeGitHub, Repo: keptChecksRepo, Commit: keptChecksHead, Source: "workflow",
		Name: "test", RunID: runID, Attempt: 1, JobID: jobID,
		Status: dashboard.CheckStatusCompleted, Conclusion: dashboard.CheckConclusion(conclusion),
	}
}

// deliver is what the webhook handler records for a finished job.
func (f *keptChecksFixture) deliver(fact dashboard.CheckFact) {
	f.svc.RecordCheckDelivery(dashboard.ForgeGitHub, keptChecksRepo, keptChecksHead)
	f.svc.RecordCheckFacts([]dashboard.CheckFact{fact})
}

// proveDeliveries has enough facts agree with a read that deliveries are trusted.
func (f *keptChecksFixture) proveDeliveries() {
	var facts []dashboard.CheckFact
	var read []dashboard.Check
	for run := int64(100); run < 130; run++ {
		facts = append(facts, failedJobFactFor(run, run, "success"))
		read = append(read, dashboard.Check{Name: "test", Status: dashboard.CheckStatusCompleted, Conclusion: "success", RunID: run, JobID: run})
	}
	f.svc.RecordCheckFacts(facts)
	f.svc.CompareChecks(dashboard.ForgeGitHub, keptChecksRepo, 5, read, time.Now().Add(time.Second))
}

func TestPullRequestRerunnable_APatchedListWithAFailedJobAnswersYesWithoutAskingTheForge(t *testing.T) {
	t.Parallel()
	f, src := newHeldRerunFixture(t, runningJob())
	f.get(false)
	f.deliver(failedJobFactFor(11, 21, "failure"))

	got := f.rerunnable()

	assert.Equal(t, map[string]any{"rerunnable": true}, got)
	assert.Zero(t, src.probed.Load())
}

// A run delivery leaves a patched list usable while the job's own delivery is
// lost or late, so it still shows the job running.
func TestPullRequestRerunnable_APatchedListNeverAnswersNo(t *testing.T) {
	t.Parallel()
	f, src := newHeldRerunFixture(t, runningJob())
	f.get(false)
	f.svc.RecordRunDelivery(dashboard.ForgeGitHub, keptChecksRepo, keptChecksHead, 11)

	f.rerunnable()

	assert.EqualValues(t, 1, src.probed.Load())
}

func TestPullRequestRerunnable_ProvenDeliveriesOfAFailedJobAnswerYesWithoutAskingTheForge(t *testing.T) {
	t.Parallel()
	f, src := newHeldRerunFixture(t)
	f.proveDeliveries()
	f.deliver(failedJobFactFor(11, 21, "failure"))

	got := f.rerunnable()

	assert.Equal(t, map[string]any{"rerunnable": true}, got)
	assert.Zero(t, src.probed.Load())
}

func TestPullRequestRerunnable_ARowBeingReadAgainAsksTheForge(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		read dashboard.Check
		held func(*keptChecksFixture)
	}{
		"a kept list":    {read: failedJob(), held: func(*keptChecksFixture) {}},
		"a patched list": {read: runningJob(), held: func(f *keptChecksFixture) { f.deliver(failedJobFactFor(11, 21, "failure")) }},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			f, src := newHeldRerunFixture(t, tc.read)
			f.get(false)
			tc.held(f)
			require.True(t, f.svc.Reread(context.Background(), dashboard.ForgeGitHub, keptChecksRepo, 5))
			pr, _ := f.svc.FindPullRequest(dashboard.ForgeGitHub, keptChecksRepo, 5)
			require.True(t, pr.Rechecking)

			f.rerunnable()

			assert.EqualValues(t, 1, src.probed.Load())
		})
	}
}
