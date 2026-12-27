package api_test

import (
	"context"
	"io"
	"net/http"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// fakeRunJobsSource is a fakeJobLogSource that also lists a run's failed jobs.
type fakeRunJobsSource struct {
	fakeJobLogSource
	jobs    []dashboard.FailedJob
	jobsErr error
	lastRun int64
	listed  int
}

func (f *fakeRunJobsSource) FailedRunJobs(_ context.Context, owner, name string, runID int64) ([]dashboard.FailedJob, error) {
	f.listed++
	f.lastOwner, f.lastName, f.lastRun = owner, name, runID

	return f.jobs, f.jobsErr
}

func newRunJobsSource() *fakeRunJobsSource {
	return &fakeRunJobsSource{forge: dashboard.ForgeGitHub, repos: []string{"demo-lab/portal"}}
}

// newScheduledRunServer is a server whose board tracks demo-lab/portal, which
// has heard of a failed scheduled run 41 of nightly.yml.
func newScheduledRunServer(t *testing.T, source dashboard.Source) (string, *http.Cookie) {
	t.Helper()
	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, source)
	token, secret := webhookCredentials(t, srvURL, cookie)
	body := `{"action":"completed","workflow_run":{"id":41,"event":"schedule","path":".github/workflows/nightly.yml",` +
		`"head_sha":"5555555555555555555555555555555555555555","status":"completed","conclusion":"failure",` +
		`"html_url":"https://github.com/demo-lab/portal/actions/runs/41","updated_at":"2026-12-26T02:00:00Z"},` + accessRepoBody + `}`
	req, err := http.NewRequest(http.MethodPost, srvURL+"/api/webhooks/github/"+token, strings.NewReader(body))
	require.NoError(t, err)
	req.Header.Set("X-GitHub-Event", "workflow_run")
	req.Header.Set("X-Hub-Signature-256", "sha256="+hexHMAC([]byte(body), secret))
	resp, err := testClient(t).Do(req)
	require.NoError(t, err)
	_ = resp.Body.Close()
	require.Equal(t, http.StatusNoContent, resp.StatusCode)

	return srvURL, cookie
}

func getRunJobs(t *testing.T, srvURL string, cookie *http.Cookie, fullName, workflow string) (int, string, http.Header) {
	t.Helper()
	q := url.Values{"forge": {"github"}, "fullName": {fullName}, "workflow": {workflow}}
	req, err := http.NewRequest(http.MethodGet, srvURL+"/api/v1/checks/scheduled-run?"+q.Encode(), nil)
	require.NoError(t, err)
	if cookie != nil {
		req.AddCookie(cookie)
	}
	resp, err := testClient(t).Do(req)
	require.NoError(t, err)
	defer func() { _ = resp.Body.Close() }()
	raw, err := io.ReadAll(resp.Body)
	require.NoError(t, err)

	return resp.StatusCode, string(raw), resp.Header
}

func TestScheduledRunJobs_ListsTheFailedJobsOfTheKeptRun(t *testing.T) {
	t.Parallel()

	source := newRunJobsSource()
	done := time.Date(2026, 12, 26, 2, 0, 0, 0, time.UTC)
	source.jobs = []dashboard.FailedJob{{JobID: 7, Name: "test", CompletedAt: &done, Attempt: 2}}
	srvURL, cookie := newScheduledRunServer(t, source)

	status, raw, header := getRunJobs(t, srvURL, cookie, "demo-lab/portal", "nightly.yml")

	require.Equal(t, http.StatusOK, status, raw)
	assert.JSONEq(t, `{"jobs":[{"jobId":7,"name":"test","completedAt":"2026-12-26T02:00:00Z","attempt":2}]}`, raw)
	assert.EqualValues(t, 41, source.lastRun)
	assert.Equal(t, "demo-lab", source.lastOwner)
	assert.Equal(t, "portal", source.lastName)
	assert.Equal(t, "no-store", header.Get("Cache-Control"))
}

func TestScheduledRunJobs_SaysWhyThereIsNothingToRead(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct {
		err    error
		reason string
	}{
		"no job failed": {nil, "This run has no failed job to read."},
		"the run's jobs are gone": {
			&dashboard.ClientError{Kind: dashboard.ForgeErrorNotFound, Err: io.EOF},
			"GitHub has no job list for this run. It may have expired.",
		},
		"too many jobs to tell": {
			&dashboard.RunTooLargeError{Reason: "This run has more jobs than the dashboard can read."},
			"This run has more jobs than the dashboard can read.",
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			source := newRunJobsSource()
			source.jobsErr = tc.err
			srvURL, cookie := newScheduledRunServer(t, source)

			status, raw, _ := getRunJobs(t, srvURL, cookie, "demo-lab/portal", "nightly.yml")

			require.Equal(t, http.StatusOK, status, raw)
			assert.JSONEq(t, `{"jobs":[],"reason":"`+tc.reason+`"}`, raw)
		})
	}
}

func TestScheduledRunJobs_AForgeRefusalKeepsAPlainMessage(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct {
		kind   dashboard.ForgeErrorKind
		status int
	}{
		"refused":      {dashboard.ForgeErrorUnauthorized, http.StatusForbidden},
		"rate limited": {dashboard.ForgeErrorRateLimited, http.StatusTooManyRequests},
		"unknown":      {dashboard.ForgeErrorUnknown, http.StatusBadGateway},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			source := newRunJobsSource()
			source.jobsErr = &dashboard.ClientError{Kind: tc.kind, Err: io.EOF}
			srvURL, cookie := newScheduledRunServer(t, source)

			status, raw, _ := getRunJobs(t, srvURL, cookie, "demo-lab/portal", "nightly.yml")

			assert.Equal(t, tc.status, status, raw)
			assert.NotContains(t, raw, "EOF")
		})
	}
}

// The forge is asked only about a run the dashboard lists as failed, on a
// repository it tracks: the caller never names the run.
func TestScheduledRunJobs_NeverReachesTheForgeForWhatIsNotListed(t *testing.T) {
	t.Parallel()

	source := newRunJobsSource()
	srvURL, cookie := newScheduledRunServer(t, source)

	for name, tc := range map[string]struct {
		fullName, workflow string
		status             int
	}{
		"another workflow":  {"demo-lab/portal", "weekly.yml", http.StatusNotFound},
		"an untracked repo": {"demo-lab/other", "nightly.yml", http.StatusNotFound},
		"a malformed repo":  {"demo-lab/..", "nightly.yml", http.StatusBadRequest},
		"no workflow":       {"demo-lab/portal", "", http.StatusBadRequest},
	} {
		status, raw, _ := getRunJobs(t, srvURL, cookie, tc.fullName, tc.workflow)
		assert.Equal(t, tc.status, status, name+": "+raw)
	}
	assert.Zero(t, source.listed)

	status, _, _ := getRunJobs(t, srvURL, nil, "demo-lab/portal", "nightly.yml")
	assert.Equal(t, http.StatusUnauthorized, status)
}

func TestScheduledRunJobs_AForgeWithNoSupport_Returns400(t *testing.T) {
	t.Parallel()

	source := &fakeJobLogSource{forge: dashboard.ForgeGitHub, repos: []string{"demo-lab/portal"}}
	srvURL, cookie := newScheduledRunServer(t, source)

	status, raw, _ := getRunJobs(t, srvURL, cookie, "demo-lab/portal", "nightly.yml")

	assert.Equal(t, http.StatusBadRequest, status, raw)
}

func TestMCP_GetScheduledRunFailedJobs_ReturnsTheSameJSONAsTheHTTPEndpoint(t *testing.T) {
	t.Parallel()

	source := newRunJobsSource()
	source.jobs = []dashboard.FailedJob{{JobID: 7, Name: "test"}}
	srvURL, cookie := newScheduledRunServer(t, source)
	session := connectMCP(t, srvURL, createAPIToken(t, srvURL, cookie))

	result, err := session.CallTool(t.Context(), &mcp.CallToolParams{
		Name:      "get_scheduled_run_failed_jobs",
		Arguments: map[string]any{"forge": "github", "fullName": "demo-lab/portal", "workflow": "nightly.yml"},
	})
	require.NoError(t, err)
	require.False(t, result.IsError)

	assert.Equal(t, map[string]any{"jobs": []any{map[string]any{"jobId": float64(7), "name": "test"}}}, plainStructured(t, result))
}
