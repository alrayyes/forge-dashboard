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
	source := &heldRerunSource{keptChecksSource: &keptChecksSource{}, checks: checks}
	srvURL, cookie, svc := newTestServerWithService(t, source, func(_ time.Duration, f func()) func() bool {
		return time.AfterFunc(time.Millisecond, f).Stop
	})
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
