package api_test

import (
	"context"
	"net/http"
	"slices"
	"sync"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/apistats"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// issueBoardSource lists one issue and can re-read its repo alone.
type issueBoardSource struct {
	fakeIssueActionsSource

	mu    sync.Mutex
	title string
	kinds []apistats.Kind
	// hold, when set, keeps the next full read open until it is closed.
	hold, held chan struct{}
}

func (s *issueBoardSource) rows() []dashboard.Issue {
	return []dashboard.Issue{{Forge: s.forge, Repo: "alrayyes/tempus-fugit", Number: 12, Title: s.title}}
}

func (s *issueBoardSource) Fetch(context.Context) dashboard.Result {
	s.mu.Lock()
	rows, hold, held := s.rows(), s.hold, s.held
	s.hold = nil
	s.mu.Unlock()
	if hold != nil {
		close(held)
		<-hold
	}

	return dashboard.Result{Health: dashboard.ForgeHealth{Forge: s.forge, Reachable: true}, Issues: rows}
}

func (s *issueBoardSource) FetchRepo(ctx context.Context, _, _, _ string) ([]dashboard.PullRequest, []dashboard.Issue, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.kinds = append(s.kinds, apistats.KindFrom(ctx))

	return nil, s.rows(), nil
}

func (s *issueBoardSource) retitle(title string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.title = title
}

func (s *issueBoardSource) reads() []apistats.Kind {
	s.mu.Lock()
	defer s.mu.Unlock()

	return slices.Clone(s.kinds)
}

func issueBoard(t *testing.T) (*issueBoardSource, string, *http.Cookie, *dashboard.Service) {
	t.Helper()
	src := &issueBoardSource{forge: dashboard.ForgeGitHub, title: "Before"}
	srv, cookie, service := newTestServerWithService(t, src, shortDebounce)
	require.Eventually(t, func() bool { return len(boardIssueTitles(t, srv, cookie)) == 1 }, pollBudget, 10*time.Millisecond)

	return src, srv, cookie, service
}

func boardIssueTitles(t *testing.T, srv string, cookie *http.Cookie) []string {
	t.Helper()
	rows, _ := fetchDashboardWith(t, srv, cookie, "")["issues"].([]any)
	titles := make([]string, 0, len(rows))
	for _, row := range rows {
		issue, _ := row.(map[string]any)
		title, _ := issue["title"].(string)
		titles = append(titles, title)
	}

	return titles
}

func doIssueAction(t *testing.T, srv string, cookie *http.Cookie, action string) {
	t.Helper()
	resp := postIssueAction(t, srv, cookie, action, issuePayload(map[string]any{"body": "Noted."}))
	_ = resp.Body.Close()
	require.Equal(t, http.StatusNoContent, resp.StatusCode)
}

// The board follows what was just done, without waiting for a webhook (#6442).
func TestIssueClose_DropsTheIssueAndTellsTheStreamBeforeAnswering(t *testing.T) {
	t.Parallel()
	_, srv, cookie, service := issueBoard(t)
	ch, unsubscribe, ok := service.Subscribe()
	require.True(t, ok)
	defer unsubscribe()
	for len(ch) > 0 {
		<-ch
	}

	doIssueAction(t, srv, cookie, "close")

	select {
	case snap := <-ch:
		assert.Empty(t, snap.Issues)
	default:
		t.Fatal("the stream was not told before the answer")
	}
	body := fetchDashboardWith(t, srv, cookie, "")
	assert.Empty(t, body["issues"])
	assert.EqualValues(t, 0, body["openIssueCount"])
}

func TestIssueClose_AReadBegunBeforeItDoesNotBringTheIssueBack(t *testing.T) {
	t.Parallel()
	src, srv, cookie, service := issueBoard(t)
	hold, held := make(chan struct{}), make(chan struct{})
	src.mu.Lock()
	src.hold, src.held = hold, held
	src.mu.Unlock()
	done := make(chan struct{})
	go func() {
		defer close(done)
		service.RefreshNow(context.Background())
	}()
	<-held

	doIssueAction(t, srv, cookie, "close")
	close(hold)
	<-done

	assert.Empty(t, boardIssueTitles(t, srv, cookie))
}

func TestIssueReopen_ReadsTheRepoAgainAndListsTheIssue(t *testing.T) {
	t.Parallel()
	src, srv, cookie, _ := issueBoard(t)
	doIssueAction(t, srv, cookie, "close")

	doIssueAction(t, srv, cookie, "reopen")

	require.Eventually(t, func() bool { return len(boardIssueTitles(t, srv, cookie)) == 1 }, pollBudget, 10*time.Millisecond)
	assert.Equal(t, []apistats.Kind{apistats.KindUserAction}, src.reads())
}

func TestIssueComment_ReadsTheRepoAgain(t *testing.T) {
	t.Parallel()
	src, srv, cookie, _ := issueBoard(t)
	src.retitle("After")

	doIssueAction(t, srv, cookie, "comment")

	require.Eventually(t, func() bool {
		return slices.Equal(boardIssueTitles(t, srv, cookie), []string{"After"})
	}, pollBudget, 10*time.Millisecond)
	assert.Equal(t, []apistats.Kind{apistats.KindUserAction}, src.reads())
}

func TestIssueActions_RefusedByTheForge_ChangeNothing(t *testing.T) {
	t.Parallel()

	for _, action := range []string{"close", "reopen", "comment"} {
		t.Run(action, func(t *testing.T) {
			t.Parallel()
			src, srv, cookie, _ := issueBoard(t)
			src.err = assert.AnError
			src.retitle("After")

			resp := postIssueAction(t, srv, cookie, action, issuePayload(map[string]any{"body": "Noted."}))
			_ = resp.Body.Close()
			require.NotEqual(t, http.StatusNoContent, resp.StatusCode)

			assert.Never(t, func() bool { return len(src.reads()) > 0 }, 100*time.Millisecond, 10*time.Millisecond)
			assert.Equal(t, []string{"Before"}, boardIssueTitles(t, srv, cookie))
		})
	}
}
