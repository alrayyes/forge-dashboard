package api_test

import (
	"bufio"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// A star changes a count and nothing else: the open stream gets the row, and
// no number that says what needs you moves.
func TestDashboardStream_ACountAloneSendsTheBranchRowAndAddsNothingThatNeedsYou(t *testing.T) {
	t.Parallel()

	srvURL, sessionCookie := newTestServerWithSource(t, &fakeConfiguredSource{
		health:   dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true, RepoCount: 1},
		repos:    []dashboard.Repo{{Forge: dashboard.ForgeGitHub, FullName: "o/r", Visibility: dashboard.VisibilityPublic, Stars: 4}},
		branches: []dashboard.MainBranch{{Forge: dashboard.ForgeGitHub, FullName: "o/r", Branch: "main", Status: dashboard.MainBranchFailed}},
	})
	webhookToken, webhookSecret := webhookCredentials(t, srvURL, sessionCookie)
	var before map[string]any
	require.Eventually(t, func() bool {
		before = fetchDashboard(t, srvURL, sessionCookie)
		page, _ := before["mainBranches"].(map[string]any)
		rows, _ := page["branches"].([]any)

		_, counted := needsYouOf(before)

		return len(rows) == 1 && counted
	}, pollBudget, 10*time.Millisecond)

	req, err := http.NewRequest(http.MethodGet, srvURL+"/api/v1/dashboard/stream", nil)
	require.NoError(t, err)
	req.AddCookie(sessionCookie)
	resp, err := testClient(t).Do(req)
	require.NoError(t, err)
	defer func() { _ = resp.Body.Close() }()
	events := make(chan namedEvent, 16)
	go streamNamedEvents(bufio.NewReader(resp.Body), events)
	next := func() namedEvent {
		t.Helper()
		select {
		case ev, ok := <-events:
			require.True(t, ok, "stream closed")

			return ev
		case <-time.After(pollBudget):
			t.Fatal("no event")

			return namedEvent{}
		}
	}
	require.Empty(t, next().name, "the whole snapshot comes first")

	body := []byte(`{"action":"created","starred_at":"2026-01-01T00:00:00Z","repository":{"full_name":"o/r","default_branch":"main","stargazers_count":5}}`)
	hook, err := http.NewRequest(http.MethodPost, srvURL+"/api/webhooks/github/"+webhookToken, strings.NewReader(string(body)))
	require.NoError(t, err)
	hook.Header.Set("X-Hub-Signature-256", "sha256="+hexHMAC(body, webhookSecret))
	hook.Header.Set("X-GitHub-Event", "star")
	hookResp, err := testClient(t).Do(hook)
	require.NoError(t, err)
	_ = hookResp.Body.Close()

	for {
		ev := next()
		if ev.name != "subject" {
			continue
		}
		assert.Contains(t, ev.data, `"kind":"mainBranch"`)
		assert.Contains(t, ev.data, `"stars":5`)

		break
	}
	after := fetchDashboard(t, srvURL, sessionCookie)
	for _, key := range []string{"navCounts", "countsByKind", "openIssueCount", "autoMerged", "queuedActions", "pullRequests", "issues"} {
		assert.Equal(t, before[key], after[key], key)
	}
}
