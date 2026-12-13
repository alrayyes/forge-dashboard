package api_test

import (
	"context"
	"encoding/json"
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
	// repoReads counts every read of the forge, a full list or a one-repo read,
	// so a test can wait for the next one.
	repoReads atomic.Int32
}

func (*boardSource) Forge() dashboard.Forge { return dashboard.ForgeGitHub }

func (s *boardSource) Fetch(context.Context) dashboard.Result {
	s.repoReads.Add(1)
	pr := func(number int) dashboard.PullRequest {
		return dashboard.PullRequest{
			Forge: dashboard.ForgeGitHub, Repo: "alrayyes/tempus-fugit", Number: number, Title: "old title",
			MergeStatus: dashboard.MergeBlocked, CI: dashboard.CIPending,
		}
	}

	return dashboard.Result{
		Health:       dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true},
		Repos:        []dashboard.Repo{{Forge: dashboard.ForgeGitHub, FullName: "alrayyes/tempus-fugit"}},
		MainBranches: []dashboard.MainBranch{{Forge: dashboard.ForgeGitHub, FullName: "alrayyes/tempus-fugit"}},
		PullRequests: []dashboard.PullRequest{pr(1), pr(2)},
		Issues:       []dashboard.Issue{{Forge: dashboard.ForgeGitHub, Repo: "alrayyes/tempus-fugit", Number: 12, Title: "an issue"}},
	}
}

func (s *boardSource) FetchRepo(context.Context, string, string, string) ([]dashboard.PullRequest, []dashboard.Issue, error) {
	s.repoReads.Add(1)

	return nil, nil, errors.New("boom")
}

func (*boardSource) CloseIssue(context.Context, string, string, int, dashboard.IssueCloseReason) error {
	return nil
}
func (*boardSource) ReopenIssue(context.Context, string, string, int) error          { return nil }
func (*boardSource) CommentIssue(context.Context, string, string, int, string) error { return nil }
func (*boardSource) ClosePullRequest(context.Context, string, string, int) error     { return nil }
func (*boardSource) ReopenPullRequest(context.Context, string, string, int) error    { return nil }

// boardNow is the dashboard, plus the default branch rows, which are served by
// an endpoint of their own.
func boardNow(t *testing.T, srvURL string, cookie *http.Cookie) map[string]any {
	t.Helper()
	board := fetchDashboardWith(t, srvURL, cookie, "")
	req, err := http.NewRequest(http.MethodGet, srvURL+"/api/v1/main-branches", nil)
	require.NoError(t, err)
	req.AddCookie(cookie)
	resp, err := testClient(t).Do(req)
	require.NoError(t, err)
	defer func() { _ = resp.Body.Close() }()
	var page struct {
		Branches []any `json:"branches"`
	}
	require.NoError(t, json.NewDecoder(resp.Body).Decode(&page))
	board["mainBranches"] = page.Branches

	return board
}

func listedBoard(t *testing.T, srvURL string, cookie *http.Cookie) map[string]any {
	t.Helper()
	var board map[string]any
	require.Eventually(t, func() bool {
		board = boardNow(t, srvURL, cookie)
		prs, _ := board["pullRequests"].([]any)

		return len(prs) == 2
	}, pollBudget, 10*time.Millisecond, "the first refresh should list the board")

	return board
}

// assertSameRows compares every part of the board but the time it was built.
func assertSameRows(t *testing.T, before, after map[string]any) {
	t.Helper()
	for _, part := range []string{"pullRequests", "issues", "repos", "mainBranches", "forges"} {
		require.NotEmpty(t, before[part], part)
		assert.Equal(t, before[part], after[part], part)
	}
}

// A reopen or a comment writes no row itself: its re-read does, and the one
// here fails. A close is covered in issue_actions_board_test.go.
func TestIssueActions_AReopenOrCommentWhoseReadFailsLeavesTheBoard(t *testing.T) {
	t.Parallel()

	for action, extra := range map[string]map[string]any{
		"reopen":  {},
		"comment": {"body": "hello"},
	} {
		t.Run(action, func(t *testing.T) {
			t.Parallel()

			srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, &boardSource{})
			before := listedBoard(t, srvURL, cookie)
			payload := issuePayload(nil)
			maps.Copy(payload, extra)

			resp := postIssueAction(t, srvURL, cookie, action, payload)
			_ = resp.Body.Close()
			require.Equal(t, http.StatusNoContent, resp.StatusCode)

			assertSameRows(t, before, boardNow(t, srvURL, cookie))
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

// Only a delivery that ends or restores a pull request or an issue changes a
// row by itself. Anything else a payload says waits for the read that follows
// it. The delivery does show that the repository's hook works.
func TestGitHubWebhook_ADeliverysContentIsNotAppliedBeforeTheRead(t *testing.T) {
	t.Parallel()

	const repository = `"repository":{"full_name":"alrayyes/tempus-fugit","name":"tempus-fugit","owner":{"login":"alrayyes"}}`

	for name, delivery := range map[string]struct{ event, body string }{
		"an edited pull request": {"pull_request", `{"action":"edited","number":1,"pull_request":{"number":1,"title":"new title"},` + repository + `}`},
		"an edited issue":        {"issues", `{"action":"edited","issue":{"number":12,"title":"new title"},` + repository + `}`},
		// A fact of these kinds names the rows it reaches and nothing else, until
		// a comparison with later reads proves it reliable.
		"a published release": {"release", `{"action":"published","release":{"tag_name":"v9","draft":false},` + repository + `}`},
		"a new advisory":      {"dependabot_alert", `{"action":"created","alert":{"number":1,"security_advisory":{}},` + repository + `}`},
		"a protection rule":   {"branch_protection_rule", `{"action":"edited","rule":{"name":"main"},` + repository + `}`},
		"a branch ruleset":    {"repository_ruleset", `{"action":"edited","repository_ruleset":{"target":"branch"},` + repository + `}`},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			source := &boardSource{}
			srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, source)
			before := listedBoard(t, srvURL, cookie)
			token, secret := webhookCredentials(t, srvURL, cookie)
			listed := source.repoReads.Load()

			postGitHubEvent(t, srvURL, token, secret, delivery.event, []byte(delivery.body))
			require.Eventually(t, func() bool { return source.repoReads.Load() > listed }, pollBudget, 10*time.Millisecond,
				"the delivery should ask for the repo")

			require.Len(t, before["repos"], 1)
			repo := before["repos"].([]any)[0].(map[string]any)
			require.Equal(t, false, repo["hasWebhook"])
			repo["hasWebhook"] = true
			delete(repo, "webhookReason")
			assertSameRows(t, before, boardNow(t, srvURL, cookie))
		})
	}
}

// A delivery that closes an issue takes it off the board and holds it off, so
// the read that follows, which may still list it, doesn't bring it back.
func TestGitHubWebhook_AClosedIssueLeavesTheBoardAndStays(t *testing.T) {
	t.Parallel()

	const repository = `"repository":{"full_name":"alrayyes/tempus-fugit","name":"tempus-fugit","owner":{"login":"alrayyes"}}`

	source := &boardSource{}
	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, source)
	before := listedBoard(t, srvURL, cookie)
	require.NotEmpty(t, before["issues"])
	token, secret := webhookCredentials(t, srvURL, cookie)

	postGitHubEvent(t, srvURL, token, secret, "issues", []byte(`{"action":"closed","issue":{"number":12},`+repository+`}`))
	// Nothing is left of the issue to fetch, so a full read stands in for the
	// one that follows. It still lists the issue.
	refreshedNumbers(t, srvURL, cookie)

	assert.Empty(t, boardNow(t, srvURL, cookie)["issues"])
}

// listOnlySource is a source that can list everything but can't read one
// repository alone, so no targeted fetch ever reports a delivery's facts.
type listOnlySource struct{ board *boardSource }

func (s listOnlySource) Forge() dashboard.Forge { return s.board.Forge() }

func (s listOnlySource) Fetch(ctx context.Context) dashboard.Result { return s.board.Fetch(ctx) }

// Only the delivery itself can hold a closed issue off the board when the
// source can't fetch one repository: nothing downstream reports the fact.
func TestGitHubWebhook_AClosedIssueStaysOffWhenTheSourceCannotReadOneRepository(t *testing.T) {
	t.Parallel()

	const repository = `"repository":{"full_name":"alrayyes/tempus-fugit","name":"tempus-fugit","owner":{"login":"alrayyes"}}`

	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, listOnlySource{board: &boardSource{}})
	before := listedBoard(t, srvURL, cookie)
	require.NotEmpty(t, before["issues"])
	token, secret := webhookCredentials(t, srvURL, cookie)

	postGitHubEvent(t, srvURL, token, secret, "issues", []byte(`{"action":"closed","issue":{"number":12},`+repository+`}`))
	refreshedNumbers(t, srvURL, cookie)

	assert.Empty(t, boardNow(t, srvURL, cookie)["issues"])
}

func TestDashboardRefresh_AManualRefreshMovesTheSourcesReadCounter(t *testing.T) {
	t.Parallel()

	source := &boardSource{}
	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, source)
	listedBoard(t, srvURL, cookie)
	before := source.repoReads.Load()

	refreshedNumbers(t, srvURL, cookie)

	assert.Greater(t, source.repoReads.Load(), before)
}
