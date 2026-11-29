package api_test

import (
	"context"
	"errors"
	"maps"
	"net/http"
	"sync/atomic"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// Characterisation tests for #5243: what confirmed user actions and webhook
// deliveries do to the snapshot today.

// boardSource lists two pull requests and one issue, accepts every write and
// goes on listing what it listed. Its one-repo read always fails, so after a
// delivery the board shows only what the delivery itself changed.
type boardSource struct {
	repoReads atomic.Int32
}

func (*boardSource) Forge() dashboard.Forge { return dashboard.ForgeGitHub }

func (*boardSource) Fetch(context.Context) dashboard.Result {
	pr := func(number int) dashboard.PullRequest {
		return dashboard.PullRequest{
			Forge: dashboard.ForgeGitHub, Repo: "alrayyes/tempus-fugit", Number: number, Title: "old title",
			MergeStatus: dashboard.MergeBlocked, CI: dashboard.CIPending,
		}
	}

	return dashboard.Result{
		Health:       dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true},
		PullRequests: []dashboard.PullRequest{pr(1), pr(2)},
		Issues:       []dashboard.Issue{{Forge: dashboard.ForgeGitHub, Repo: "alrayyes/tempus-fugit", Number: 12, Title: "an issue"}},
	}
}

func (s *boardSource) FetchRepo(context.Context, string, string, string) ([]dashboard.PullRequest, []dashboard.Issue, error) {
	s.repoReads.Add(1)

	return nil, nil, errors.New("boom")
}

func (*boardSource) CloseIssue(context.Context, string, string, int) error           { return nil }
func (*boardSource) ReopenIssue(context.Context, string, string, int) error          { return nil }
func (*boardSource) CommentIssue(context.Context, string, string, int, string) error { return nil }
func (*boardSource) ClosePullRequest(context.Context, string, string, int) error     { return nil }
func (*boardSource) ReopenPullRequest(context.Context, string, string, int) error    { return nil }

func listedBoard(t *testing.T, srvURL string, cookie *http.Cookie) map[string]any {
	t.Helper()
	var board map[string]any
	require.Eventually(t, func() bool {
		board = fetchDashboardWith(t, srvURL, cookie, "")
		prs, _ := board["pullRequests"].([]any)

		return len(prs) == 2
	}, pollBudget, 10*time.Millisecond, "the first refresh should list the board")

	return board
}

func TestIssueActions_ASucceededWriteLeavesTheBoardUntilAForgeReadSaysOtherwise(t *testing.T) {
	t.Parallel()

	for action, extra := range map[string]map[string]any{
		"close":   {},
		"reopen":  {},
		"comment": {"body": "hello"},
	} {
		t.Run(action, func(t *testing.T) {
			t.Parallel()

			srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, &boardSource{})
			before := listedBoard(t, srvURL, cookie)
			require.NotEmpty(t, before["issues"])
			payload := issuePayload(nil)
			maps.Copy(payload, extra)

			resp := postIssueAction(t, srvURL, cookie, action, payload)
			_ = resp.Body.Close()
			require.Equal(t, http.StatusNoContent, resp.StatusCode)

			after := fetchDashboardWith(t, srvURL, cookie, "")
			assert.Equal(t, before["issues"], after["issues"])
			assert.Equal(t, before["pullRequests"], after["pullRequests"])
		})
	}
}

// A close holds the row off the board while the forge still lists it. Reopening
// it from here has to lift that hold, or the reopened row stays hidden.
func TestPullRequestReopen_ASucceededReopenLiftsTheHoldACloseLeft(t *testing.T) {
	t.Parallel()

	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, &boardSource{})
	listedBoard(t, srvURL, cookie)

	closed := postClosePullRequest(t, srvURL, cookie, "github", "alrayyes/tempus-fugit", 1)
	_ = closed.Body.Close()
	require.Equal(t, http.StatusNoContent, closed.StatusCode)
	require.Equal(t, []float64{2}, prNumbers(t, fetchDashboardWith(t, srvURL, cookie, "")))

	reopened := postReopenPullRequest(t, srvURL, cookie, 1)
	_ = reopened.Body.Close()
	require.Equal(t, http.StatusNoContent, reopened.StatusCode)

	assert.Equal(t, []float64{2}, prNumbers(t, fetchDashboardWith(t, srvURL, cookie, "")),
		"the reopen itself adds no row: the next read does")
	assert.ElementsMatch(t, []float64{1, 2}, refreshedNumbers(t, srvURL, cookie))
}

// Only a pull_request closed or reopened delivery changes the board by itself.
// Anything else a payload says waits for the read that follows it.
func TestGitHubWebhook_ADeliverysContentIsNotAppliedBeforeTheRead(t *testing.T) {
	t.Parallel()

	const repository = `"repository":{"full_name":"alrayyes/tempus-fugit","name":"tempus-fugit","owner":{"login":"alrayyes"}}`

	for name, body := range map[string]string{
		"an edited pull request": `{"action":"edited","number":1,"pull_request":{"number":1,"title":"new title"},` + repository + `}`,
		"a closed issue":         `{"action":"closed","issue":{"number":12,"state":"closed"},` + repository + `}`,
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			source := &boardSource{}
			srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, source)
			before := listedBoard(t, srvURL, cookie)
			token, secret := webhookCredentials(t, srvURL, cookie)

			postGitHubDelivery(t, srvURL, token, secret, []byte(body))
			require.Eventually(t, func() bool { return source.repoReads.Load() > 0 }, pollBudget, 10*time.Millisecond,
				"the delivery should ask for the repo")

			after := fetchDashboardWith(t, srvURL, cookie, "")
			assert.Equal(t, before["pullRequests"], after["pullRequests"])
			assert.Equal(t, before["issues"], after["issues"])
		})
	}
}
