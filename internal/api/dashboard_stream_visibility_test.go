package api_test

import (
	"bufio"
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// listedRepoSource lists one public repository and can be read one repository
// at a time, which lists no repository row.
type listedRepoSource struct{}

func (listedRepoSource) Forge() dashboard.Forge { return dashboard.ForgeGitHub }

func (listedRepoSource) Fetch(context.Context) dashboard.Result {
	return dashboard.Result{
		Health: dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true},
		Repos:  []dashboard.Repo{{Forge: dashboard.ForgeGitHub, FullName: "o/r", Visibility: dashboard.VisibilityPublic}},
	}
}

func (listedRepoSource) FetchRepo(context.Context, string, string, string) ([]dashboard.PullRequest, []dashboard.Issue, error) {
	return nil, nil, nil
}

func TestDashboardStream_APrivatizedDeliveryTellsTheNewVisibility(t *testing.T) {
	t.Parallel()

	srvURL, sessionCookie := newTestServerWithSource(t, listedRepoSource{})
	require.Eventually(t, func() bool { return len(dashboardRepos(t, srvURL, sessionCookie)) == 1 }, pollBudget, 5*time.Millisecond)
	token, secret := webhookCredentials(t, srvURL, sessionCookie)

	req, err := http.NewRequest(http.MethodGet, srvURL+"/api/v1/dashboard/stream", nil)
	require.NoError(t, err)
	req.AddCookie(sessionCookie)
	resp, err := testClient(t).Do(req)
	require.NoError(t, err)
	defer func() { _ = resp.Body.Close() }()
	events := make(chan namedEvent, 16)
	go streamNamedEvents(bufio.NewReader(resp.Body), events)
	select {
	case <-events:
	case <-time.After(pollBudget):
		t.Fatal("no first snapshot")
	}

	body := `{"action":"privatized","repository":{"name":"r","full_name":"o/r","owner":{"login":"o"},"visibility":"private","updated_at":"2026-12-01T10:00:00Z"}}`
	hook, err := http.NewRequest(http.MethodPost, srvURL+"/api/webhooks/github/"+token, strings.NewReader(body))
	require.NoError(t, err)
	hook.Header.Set("X-Hub-Signature-256", "sha256="+hexHMAC([]byte(body), secret))
	hook.Header.Set("X-GitHub-Event", "repository")
	hookResp, err := testClient(t).Do(hook)
	require.NoError(t, err)
	_ = hookResp.Body.Close()

	deadline := time.After(pollBudget)
	for {
		select {
		case ev, ok := <-events:
			require.True(t, ok, "stream closed")
			if ev.name != "board" {
				continue
			}
			var board struct {
				Repos []struct {
					FullName   string `json:"fullName"`
					Visibility string `json:"visibility"`
				} `json:"repos"`
			}
			require.NoError(t, json.Unmarshal([]byte(ev.data), &board))
			require.Len(t, board.Repos, 1)
			if board.Repos[0].Visibility == "private" {
				assert.Equal(t, "o/r", board.Repos[0].FullName)

				return
			}
		case <-deadline:
			t.Fatal("no board event with the new visibility")
		}
	}
}
