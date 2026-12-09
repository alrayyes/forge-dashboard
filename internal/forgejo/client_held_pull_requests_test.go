package forgejo_test

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/forgejo"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// A hidden pull request is held (#6484): the refresh reads the repo's list, which
// names it, and nothing per pull request. These tests read the fake forge's
// request log.

// requestLog is every path the fake forge was asked for.
type requestLog struct {
	mu    sync.Mutex
	paths []string
}

func (l *requestLog) add(p string) {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.paths = append(l.paths, p)
}

// perPullRequest is the requests that are not the repo's list: reviews, status,
// runs, jobs, timeline.
func (l *requestLog) perPullRequest() []string {
	l.mu.Lock()
	defer l.mu.Unlock()
	var out []string
	for _, p := range l.paths {
		if p != "/api/v1/repos/alrayyes/a/pulls" {
			out = append(out, p)
		}
	}

	return out
}

// listsOnePullRequest serves repo alrayyes/a with pull request 12 open, and
// logs every request.
func listsOnePullRequest(t *testing.T) (*forgejo.Client, *requestLog) {
	t.Helper()
	log := &requestLog{}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		log.add(r.URL.Path)
		if r.URL.Path != "/api/v1/repos/alrayyes/a/pulls" || r.URL.Query().Get("page") != "1" {
			writeJSON(t, w, []map[string]any{})

			return
		}
		writeJSON(t, w, []map[string]any{{
			"number": 12, "title": "new title", "html_url": "https://git.example/alrayyes/a/pulls/12",
			"user": map[string]string{"login": "ryankes"}, "labels": []map[string]string{}, "mergeable": true,
			"created_at": "2026-09-01T00:00:00Z", "updated_at": "2026-09-02T00:00:00Z",
			"head": map[string]string{"sha": "cafef00d"}, "base": map[string]string{"sha": "abc", "ref": "main"},
		}})
	}))
	t.Cleanup(srv.Close)

	return forgejo.NewClient(srv.URL, "test-token", ""), log
}

func held12(prev *dashboard.PullRequest) map[dashboard.PullRequestKey]*dashboard.PullRequest {
	return map[dashboard.PullRequestKey]*dashboard.PullRequest{
		{Forge: dashboard.ForgeForgejo, Repo: "alrayyes/a", Number: 12}: prev,
	}
}

func TestListOpenPullRequests_AHeldPullRequestMakesNoPerPullRequestRequest(t *testing.T) {
	t.Parallel()
	client, log := listsOnePullRequest(t)
	prev := &dashboard.PullRequest{Number: 12, CI: dashboard.CISuccess, Checks: dashboard.CheckCounts{Passed: 3}, Title: "old title"}

	prs, err := client.ListOpenPullRequests(dashboard.WithHeldPullRequests(t.Context(), held12(prev)), "alrayyes", "a", "alrayyes/a")

	require.NoError(t, err)
	require.Len(t, prs, 1)
	assert.Empty(t, log.perPullRequest())
	assert.Equal(t, dashboard.CISuccess, prs[0].CI, "keeps the stored checks")
	assert.Equal(t, dashboard.CheckCounts{Passed: 3}, prs[0].Checks)
	assert.Equal(t, "new title", prs[0].Title, "what the list says is free, so it is current")
}

func TestListOpenPullRequests_AHeldPullRequestWithNoStoredRowGetsOnlyWhatTheListSays(t *testing.T) {
	t.Parallel()
	client, log := listsOnePullRequest(t)

	prs, err := client.ListOpenPullRequests(dashboard.WithHeldPullRequests(t.Context(), held12(nil)), "alrayyes", "a", "alrayyes/a")

	require.NoError(t, err)
	require.Len(t, prs, 1)
	assert.Empty(t, log.perPullRequest())
	assert.Equal(t, dashboard.CINone, prs[0].CI)
}

func TestListOpenPullRequests_APullRequestNotHeldIsReadInFull(t *testing.T) {
	t.Parallel()
	client, log := listsOnePullRequest(t)

	_, err := client.ListOpenPullRequests(t.Context(), "alrayyes", "a", "alrayyes/a")

	require.NoError(t, err)
	joined := strings.Join(log.perPullRequest(), " ")
	assert.Contains(t, joined, "/commits/cafef00d/status")
}

func TestListOpenPullRequests_AHeldPullRequestThatClosedLeavesTheList(t *testing.T) {
	t.Parallel()
	client, _ := listsOnePullRequest(t)
	other := map[dashboard.PullRequestKey]*dashboard.PullRequest{
		{Forge: dashboard.ForgeForgejo, Repo: "alrayyes/a", Number: 99}: {Number: 99, CI: dashboard.CISuccess},
	}

	prs, err := client.ListOpenPullRequests(dashboard.WithHeldPullRequests(t.Context(), other), "alrayyes", "a", "alrayyes/a")

	require.NoError(t, err)
	require.Len(t, prs, 1, "a held row the list no longer names is not brought back")
	assert.Equal(t, 12, prs[0].Number)
}
