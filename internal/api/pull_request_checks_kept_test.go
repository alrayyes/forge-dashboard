package api_test

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"sync/atomic"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const (
	keptChecksRepo = "alrayyes/kept"
	keptChecksHead = "cafef00d"
)

// keptChecksSource is a GitHub source with one pull request, whose job list
// reads are counted. A read after the first is a request the forge was spared
// when this count stays at one.
type keptChecksSource struct {
	listed atomic.Int64
	// during runs inside a read, after it began and before it is kept.
	during func()
	// failing makes a read fail.
	failing atomic.Bool
	// running makes a read say the job is still going, and moved adds to the
	// passed count the board row shows, so a refresh changes the row.
	running atomic.Bool
	moved   atomic.Int64
}

func (s *keptChecksSource) Forge() dashboard.Forge { return dashboard.ForgeGitHub }

func (s *keptChecksSource) Fetch(_ context.Context) dashboard.Result {
	return dashboard.Result{
		Health: dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true},
		PullRequests: []dashboard.PullRequest{{
			Forge: dashboard.ForgeGitHub, Repo: keptChecksRepo, Number: 5, HeadSHA: keptChecksHead,
			CI: dashboard.CISuccess, Checks: dashboard.CheckCounts{Passed: 1 + int(s.moved.Load())},
		}},
	}
}

func (s *keptChecksSource) ListChecks(_ context.Context, _, _ string, _ int) ([]dashboard.Check, error) {
	s.listed.Add(1)
	if s.during != nil {
		s.during()
	}
	if s.failing.Load() {
		return nil, errors.New("forge unreachable")
	}

	state := dashboard.CheckSuccess
	if s.running.Load() {
		state = dashboard.CheckRunning
	}

	return []dashboard.Check{{Name: "test", State: state, RunID: 11, RunAttempt: 1, JobID: 21}}, nil
}

type keptChecksFixture struct {
	srvURL string
	cookie *http.Cookie
	source *keptChecksSource
	svc    *dashboard.Service
	t      *testing.T
}

func newKeptChecksFixture(t *testing.T) *keptChecksFixture {
	t.Helper()
	source := &keptChecksSource{}
	srvURL, cookie, svc := newTestServerWithService(t, source, func(_ time.Duration, f func()) func() bool {
		return time.AfterFunc(time.Millisecond, f).Stop
	})
	require.Eventually(t, func() bool { return len(svc.Get().PullRequests) == 1 }, 2*time.Second, 5*time.Millisecond)

	return &keptChecksFixture{srvURL: srvURL, cookie: cookie, source: source, svc: svc, t: t}
}

// get asks the checks endpoint, with the kept copy only when cached is set.
func (f *keptChecksFixture) get(cached bool) (int, []byte) {
	f.t.Helper()
	url := f.srvURL + "/api/v1/pull-requests/checks?forge=github&fullName=" + keptChecksRepo + "&number=5"
	if cached {
		url += "&cached=true"
	}
	req, err := http.NewRequest(http.MethodGet, url, nil)
	require.NoError(f.t, err)
	req.AddCookie(f.cookie)
	resp, err := testClient(f.t).Do(req)
	require.NoError(f.t, err)
	defer func() { _ = resp.Body.Close() }()
	body, err := io.ReadAll(resp.Body)
	require.NoError(f.t, err)

	return resp.StatusCode, body
}

func TestPullRequestChecks_CachedBeforeAnyReadIsAMissWithoutAskingTheForge(t *testing.T) {
	t.Parallel()
	f := newKeptChecksFixture(t)

	status, _ := f.get(true)

	assert.Equal(t, http.StatusNotFound, status)
	assert.Zero(t, f.source.listed.Load())
}

func TestPullRequestChecks_CachedAfterALiveReadAnswersWithoutAskingTheForge(t *testing.T) {
	t.Parallel()
	f := newKeptChecksFixture(t)
	f.get(false)

	status, _ := f.get(true)

	assert.Equal(t, http.StatusOK, status)
	assert.EqualValues(t, 1, f.source.listed.Load())
}

func TestPullRequestChecks_CachedAfterACheckDeliveryIsAMiss(t *testing.T) {
	t.Parallel()
	f := newKeptChecksFixture(t)
	f.get(false)
	f.svc.RecordCheckDelivery(dashboard.ForgeGitHub, keptChecksRepo, keptChecksHead)

	status, _ := f.get(true)

	assert.Equal(t, http.StatusNotFound, status)
}

func TestPullRequestChecks_CachedAfterAWorkflowRunDeliveryIsAMiss(t *testing.T) {
	t.Parallel()
	f := newKeptChecksFixture(t)
	f.get(false)
	f.svc.RecordCommitDelivery(dashboard.ForgeGitHub, keptChecksRepo, keptChecksHead)

	status, _ := f.get(true)

	assert.Equal(t, http.StatusNotFound, status)
}

func TestPullRequestChecks_CachedAfterADeliveryAnswersFromAFreshReadAgain(t *testing.T) {
	t.Parallel()
	f := newKeptChecksFixture(t)
	f.get(false)
	time.Sleep(2 * time.Millisecond)
	f.svc.RecordCheckDelivery(dashboard.ForgeGitHub, keptChecksRepo, keptChecksHead)
	f.get(false)

	status, _ := f.get(true)

	assert.Equal(t, http.StatusOK, status)
}

func TestPullRequestChecks_TheKeptCopyListsTheChecksAFreshReadDoes(t *testing.T) {
	t.Parallel()
	f := newKeptChecksFixture(t)
	_, fresh := f.get(false)
	_, kept := f.get(true)

	var want, got struct {
		Checks json.RawMessage `json:"checks"`
	}
	require.NoError(t, json.Unmarshal(fresh, &want))
	require.NoError(t, json.Unmarshal(kept, &got))

	assert.JSONEq(t, string(want.Checks), string(got.Checks))
}

func TestPullRequestChecks_AFreshReadAndTheKeptCopyBothSayWhenTheyWereRead(t *testing.T) {
	t.Parallel()
	f := newKeptChecksFixture(t)
	_, fresh := f.get(false)
	_, kept := f.get(true)

	var a, b struct {
		ReadAt string `json:"readAt"`
	}
	require.NoError(t, json.Unmarshal(fresh, &a))
	require.NoError(t, json.Unmarshal(kept, &b))

	assert.Equal(t, a.ReadAt, b.ReadAt)
}

func TestPullRequestChecks_ANumberThatIsNotAnIntegerIsRefused(t *testing.T) {
	t.Parallel()
	f := newKeptChecksFixture(t)
	req, err := http.NewRequest(http.MethodGet, f.srvURL+"/api/v1/pull-requests/checks?forge=github&fullName="+keptChecksRepo+"&number=x", nil)
	require.NoError(t, err)
	req.AddCookie(f.cookie)

	resp, err := testClient(t).Do(req)
	require.NoError(t, err)
	_ = resp.Body.Close()

	assert.Equal(t, http.StatusBadRequest, resp.StatusCode)
}

// The read begins, a delivery lands while the forge answers, and the copy is
// made after: the copy must already be out of date.
func TestPullRequestChecks_ADeliveryDuringTheReadMakesTheCopyAMiss(t *testing.T) {
	t.Parallel()
	f := newKeptChecksFixture(t)
	f.source.during = func() {
		f.svc.RecordCheckDelivery(dashboard.ForgeGitHub, keptChecksRepo, keptChecksHead)
	}
	f.get(false)

	status, _ := f.get(true)

	assert.Equal(t, http.StatusNotFound, status)
}

func TestPullRequestChecks_AFailedLiveReadLeavesTheKeptCopyAnswering(t *testing.T) {
	t.Parallel()
	f := newKeptChecksFixture(t)
	f.get(false)
	f.source.failing.Store(true)
	f.get(false)

	status, _ := f.get(true)

	assert.Equal(t, http.StatusOK, status)
}
