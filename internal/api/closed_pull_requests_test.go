package api_test

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	githubpkg "github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const closedPullsPath = "/api/v1/pull-requests/closed"

func closedPullsServer(t *testing.T, ledger *dashboard.ClosedPullRequests, repos ...string) (string, *http.Cookie) {
	t.Helper()

	source := &fakeMilestoneSource{forge: dashboard.ForgeForgejo}
	for _, r := range repos {
		source.repos = append(source.repos, dashboard.Repo{Forge: dashboard.ForgeForgejo, FullName: r})
	}

	return newTestServerWithForgeSource(t, dashboard.ForgeForgejo, source,
		func(d *api.Deps) { d.ClosedPullRequests = ledger })
}

func ledgeredPull(repo string, number int) dashboard.ClosedPullRequest {
	now := time.Now().UTC()

	return dashboard.ClosedPullRequest{
		Forge: dashboard.ForgeForgejo, Repo: repo, Number: number, Title: "A change of ordinary length, as titles go",
		URL: "https://git.example/" + repo + "/pulls/1", Author: "ryan",
		AuthorAvatarURL: "https://git.example/avatars/0123456789abcdef",
		Labels:          []dashboard.Label{{Name: "bug", Color: "d73a4a"}},
		CreatedAt:       now.Add(-3 * time.Hour), ClosedAt: now.Add(-time.Hour),
	}
}

func closedPullRequestRepos(t *testing.T, body []byte) []string {
	t.Helper()

	var reply struct {
		Items []dashboard.ClosedPullRequest `json:"items"`
	}
	require.NoError(t, json.Unmarshal(body, &reply))
	out := []string{}
	for _, i := range reply.Items {
		out = append(out, i.Repo)
	}

	return out
}

func TestContract_ClosedPullRequestsMatchTheSpec(t *testing.T) {
	t.Parallel()

	var l dashboard.ClosedPullRequests
	merged := ledgeredPull("alrayyes/a", 1)
	merged.MergedAt = &merged.ClosedAt
	l.Record(merged, ledgeredPull("alrayyes/a", 2))
	srv, cookie := closedPullsServer(t, &l)

	req, got := record(t, http.MethodGet, srv+closedPullsPath, cookie)

	require.Equal(t, http.StatusOK, got.status, string(got.body))
	assert.Contains(t, string(got.body), `"mergedAt":null`)
	validateAgainstSpec(t, req, got)
}

func TestClosedPullRequests_NothingKeptAnswersAnEmptyList(t *testing.T) {
	t.Parallel()

	srv, cookie := closedPullsServer(t, nil)

	req, got := record(t, http.MethodGet, srv+closedPullsPath, cookie)

	assert.Contains(t, string(got.body), `"items":[]`)
	assert.Contains(t, string(got.body), `"windowDays":90`)
	validateAgainstSpec(t, req, got)
}

func TestClosedPullRequests_WhileAForgeIsFirstReadTheAnswerSaysFilling(t *testing.T) {
	t.Parallel()

	var l dashboard.ClosedPullRequests
	l.Filling(dashboard.ForgeForgejo)
	srv, cookie := closedPullsServer(t, &l)

	_, got := record(t, http.MethodGet, srv+closedPullsPath, cookie)

	assert.Contains(t, string(got.body), `"filling":true`)
}

func TestClosedPullRequests_WhatTheOpenListHidesIsHiddenHereToo(t *testing.T) {
	t.Parallel()

	var l dashboard.ClosedPullRequests
	l.Record(ledgeredPull("alrayyes/a", 1), ledgeredPull("alrayyes/ignored", 2), ledgeredPull("alrayyes/gone", 3))
	srv, cookie := closedPullsServer(t, &l, "alrayyes/a", "alrayyes/ignored")
	require.Eventually(t, func() bool {
		_, got := record(t, http.MethodGet, srv+closedPullsPath, cookie)

		return len(closedPullRequestRepos(t, got.body)) == 2
	}, pollBudget, 10*time.Millisecond, "a repository no longer listed should drop out")

	req, err := http.NewRequest(http.MethodPost, srv+"/api/v1/repos/ignore",
		strings.NewReader(`{"forge":"forgejo","fullName":"alrayyes/ignored","prs":true,"issues":false}`))
	require.NoError(t, err)
	req.AddCookie(cookie)
	resp, err := testClient(t).Do(req)
	require.NoError(t, err)
	_ = resp.Body.Close()
	require.Equal(t, http.StatusNoContent, resp.StatusCode)

	_, got := record(t, http.MethodGet, srv+closedPullsPath, cookie)

	assert.Equal(t, []string{"alrayyes/a"}, closedPullRequestRepos(t, got.body))
}

func TestClosedPullRequests_AnUnchangedListIsNotSentAgain(t *testing.T) {
	t.Parallel()

	var l dashboard.ClosedPullRequests
	l.Record(ledgeredPull("alrayyes/a", 1))
	srv, cookie := closedPullsServer(t, &l)
	_, first := record(t, http.MethodGet, srv+closedPullsPath, cookie)
	etag := first.header.Get("ETag")
	require.NotEmpty(t, etag)

	again := func() int {
		req, err := http.NewRequest(http.MethodGet, srv+closedPullsPath, nil)
		require.NoError(t, err)
		req.AddCookie(cookie)
		req.Header.Set("If-None-Match", etag)
		resp, err := testClient(t).Do(req)
		require.NoError(t, err)
		require.NoError(t, resp.Body.Close())

		return resp.StatusCode
	}

	assert.Equal(t, http.StatusNotModified, again())
	l.Record(ledgeredPull("alrayyes/a", 2))
	assert.Equal(t, http.StatusOK, again())
}

func TestClosedPullRequests_TheSizeOfAReplyFor5000Items(t *testing.T) {
	t.Parallel()

	var l dashboard.ClosedPullRequests
	for n := range 5000 {
		l.Record(ledgeredPull("alrayyes/repository", n+1))
	}
	srv, cookie := closedPullsServer(t, &l)

	_, got := record(t, http.MethodGet, srv+closedPullsPath, cookie)

	t.Logf("reply for 5,000 items: %d bytes", len(got.body))
	assert.Less(t, len(got.body), 3_000_000)
}

func TestGitHubWebhook_AClosedDelivery_IsListedAsClosedUntilItReopens(t *testing.T) {
	t.Parallel()

	var l dashboard.ClosedPullRequests
	fake := &fakeGitHub{}
	gh := fake.serve(t)
	srv, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, githubpkg.NewClient("test-token", gh.URL),
		func(d *api.Deps) { d.ClosedPullRequests = &l })
	require.Eventually(t, func() bool {
		return len(prNumbers(t, fetchDashboardWith(t, srv, cookie, ""))) == 1
	}, pollBudget, 10*time.Millisecond)
	token, secret := webhookCredentials(t, srv, cookie)
	at := time.Now().UTC().Add(-time.Minute).Format(time.RFC3339)
	listed := func() bool {
		_, got := record(t, http.MethodGet, srv+closedPullsPath, cookie)

		return len(closedPullRequestRepos(t, got.body)) == 1
	}

	fake.merge(0)
	postGitHubDelivery(t, srv, token, secret, []byte(`{"action":"closed","number":78,"pull_request":{"number":78,"title":"t","merged":true,"user":{"login":"u"},"created_at":"`+at+`","closed_at":"`+at+`","merged_at":"`+at+`"},"repository":{"full_name":"alrayyes/a","name":"a","owner":{"login":"alrayyes"}}}`))
	require.Eventually(t, listed, pollBudget, 10*time.Millisecond)

	fake.reopen()
	postGitHubDelivery(t, srv, token, secret, pullRequestDelivery("reopened", false))
	require.Eventually(t, func() bool { return !listed() }, pollBudget, 10*time.Millisecond)
}
