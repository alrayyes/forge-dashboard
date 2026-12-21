package api_test

import (
	"context"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	settingspkg "github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/require"
)

// botCallsSource lists one pull request and counts the comment and label
// calls the two bots' commands make, so a test can tell a refusal made by the
// server from one made by the forge.
type botCallsSource struct {
	fakeConfiguredSource
	comments atomic.Int32
	labels   atomic.Int32
}

func (s *botCallsSource) CommentPullRequest(context.Context, string, string, int, string) error {
	s.comments.Add(1)

	return nil
}

func (s *botCallsSource) AddLabel(context.Context, string, string, int, string) error {
	s.labels.Add(1)

	return nil
}

func botCallsBoard(t *testing.T, pr dashboard.PullRequest) (*httptest.Server, *http.Cookie, *botCallsSource) {
	t.Helper()

	const token = "sekrit-token" // #nosec G101 -- a fake test fixture, not a real credential
	src := &botCallsSource{}
	src.health = dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true, RepoCount: 1}
	src.prs = []dashboard.PullRequest{pr}
	srv := newTestServerWithSources(t, func(c settingspkg.Credentials) []dashboard.Source {
		if c.ForgejoURL != "https://"+token+".test" {
			return nil
		}

		return []dashboard.Source{src}
	})
	cookie, _, _ := registerViaRealCeremony(t, srv)
	resp := doJSON(t, http.MethodPut, srv.URL+"/api/v1/settings", `{"forgejoUrl":"https://`+token+`.test"}`, cookie)
	_ = resp.Body.Close()
	require.Equal(t, http.StatusOK, resp.StatusCode)

	require.Eventually(t, func() bool {
		prs, _ := fetchDashboardWith(t, srv.URL, cookie, "?includeDrafts=true")["pullRequests"].([]any)

		return len(prs) == 1
	}, pollBudget, 10*time.Millisecond)

	return srv, cookie, src
}

func humanPR(author string) dashboard.PullRequest {
	return dashboard.PullRequest{
		Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a", Number: 5, Author: author,
		MergeStatus: dashboard.MergeMergeable, CI: dashboard.CISuccess,
	}
}
