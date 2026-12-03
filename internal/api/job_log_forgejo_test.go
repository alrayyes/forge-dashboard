package api_test

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"sync/atomic"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/forgejo"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// forgejoBehindAPI is the real Forgejo client tracking one repository, a/b.
type forgejoBehindAPI struct {
	*fakeForgeClientWithChecker
	client *forgejo.Client
}

func (f forgejoBehindAPI) ListRepos(_ context.Context) ([]dashboard.RepoRef, error) {
	return []dashboard.RepoRef{{FullName: "a/b", Owner: "a", Name: "b"}}, nil
}

func (f forgejoBehindAPI) ListChecks(ctx context.Context, owner, name string, number int) ([]dashboard.Check, error) {
	return f.client.ListChecks(ctx, owner, name, number) //nolint:wrapcheck // a test double
}

func (f forgejoBehindAPI) JobLog(ctx context.Context, owner, name string, id int64) (dashboard.JobLog, error) {
	return f.client.JobLog(ctx, owner, name, id) //nolint:wrapcheck // a test double
}

// A finished Forgejo job's check carries what the log's cache key needs, so the
// full log is read from the forge once. The fake answers as Forgejo 17 does:
// the job list names "attempt" and no times, and the one-job route has steps.
func TestJobLog_AFinishedForgejoJob_SecondOpenComesFromMemory(t *testing.T) {
	t.Parallel()

	finished := finishedAgo(time.Hour)
	job := `"id":1,"run_id":42,"attempt":2,"task_id":9,"name":"test","status":"success"`
	steps := `"steps":[{"number":0,"name":"Set up job","status":"success","started":"` + finished + `","stopped":"` + finished + `"}]`
	var logReads atomic.Int32
	mux := http.NewServeMux()
	answer := func(pattern, body string) {
		mux.HandleFunc(pattern, func(w http.ResponseWriter, _ *http.Request) {
			w.Header().Set("Content-Type", "application/json")
			_, _ = io.WriteString(w, body)
		})
	}
	answer("GET /api/v1/repos/a/b/pulls/5", `{"number":5,"head":{"sha":"cafef00d"}}`)
	answer("GET /api/v1/repos/a/b/actions/runs", `{"total_count":1,"workflow_runs":[{"id":42,"status":"success","commit_sha":"cafef00d"}]}`)
	answer("GET /api/v1/repos/a/b/actions/runs/42/jobs", `[{`+job+`}]`)
	answer("GET /api/v1/repos/a/b/actions/jobs/1", `{`+job+`,`+steps+`}`)
	mux.HandleFunc("GET /api/v1/repos/a/b/actions/jobs/1/logs", func(w http.ResponseWriter, _ *http.Request) {
		logReads.Add(1)
		_, _ = io.WriteString(w, "done\n")
	})
	forge := httptest.NewServer(mux)
	t.Cleanup(forge.Close)

	client := forgejoBehindAPI{&fakeForgeClientWithChecker{}, forgejo.NewClient(forge.URL, "test-token", "")}
	srvURL, c := newTestServerWithForgeSource(t, dashboard.ForgeForgejo, dashboard.NewGenericSource(dashboard.ForgeForgejo, client, 4))
	checks, err := client.ListChecks(t.Context(), "a", "b", 5)
	require.NoError(t, err)
	require.Len(t, checks, 1)
	require.NotNil(t, checks[0].CompletedAt, "the page sends this as finishedAt")
	q := url.Values{
		"forge": {"forgejo"}, "fullName": {"a/b"}, "jobId": {"1"},
		"attempt": {"2"}, "finishedAt": {checks[0].CompletedAt.UTC().Format(time.RFC3339)},
	}

	_, first := openLog(t, srvURL, c, q)
	_, second := openLog(t, srvURL, c, q)

	assert.Equal(t, int64(2), checks[0].JobAttempt)
	assert.Equal(t, first, second)
	assert.EqualValues(t, 1, logReads.Load(), "the forge is asked once")
}
