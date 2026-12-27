package api_test

import (
	"errors"
	"net/http"
	"slices"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type needsYouCount struct {
	Total  int
	Urgent int
	Unread []string
}

// needsYouOf is countsByKind.needsYou, false while it is left out.
func needsYouOf(body map[string]any) (needsYouCount, bool) {
	counts, _ := body["countsByKind"].(map[string]any)
	got, ok := counts["needsYou"].(map[string]any)
	if !ok {
		return needsYouCount{}, false
	}
	total, _ := got["total"].(float64)
	urgent, _ := got["urgent"].(float64)
	out := needsYouCount{Total: int(total), Urgent: int(urgent), Unread: []string{}}
	unread, _ := got["unread"].([]any)
	for _, u := range unread {
		name, _ := u.(string)
		out.Unread = append(out.Unread, name)
	}

	return out, true
}

func waitForNeedsYou(t *testing.T, srvURL string, cookie *http.Cookie, want needsYouCount) {
	t.Helper()
	var last needsYouCount
	require.Eventually(t, func() bool {
		body := fetchDashboard(t, srvURL, cookie)
		got, ok := needsYouOf(body)
		last = got

		return ok && assert.ObjectsAreEqual(want, got)
	}, pollBudget, 20*time.Millisecond, "countsByKind.needsYou should become %+v, last %+v", want, &last)
}

var allOfGitHubUnread = []string{"leaked-secrets", "vulnerability-reports", "offline-runners"}

func TestDashboard_NeedsYouCountsTheOpenLines(t *testing.T) {
	t.Parallel()
	s := newNeedsYouServer(t)

	waitForNeedsYou(t, s.url, s.cookie, needsYouCount{Total: 2, Urgent: 2, Unread: []string{}})
}

func TestDashboard_NeedsYouLeavesOutHiddenLines(t *testing.T) {
	t.Parallel()
	s := newNeedsYouServer(t)
	waitForNeedsYou(t, s.url, s.cookie, needsYouCount{Total: 2, Urgent: 2, Unread: []string{}})

	require.Equal(t, http.StatusNoContent, s.post("/api/v1/needs-you/hide", needsYouBody("secretAlert", "github", "3", 0)))

	waitForNeedsYou(t, s.url, s.cookie, needsYouCount{Total: 1, Urgent: 1, Unread: []string{}})
}

func TestDashboard_NeedsYouNamesTheListsThatCouldNotBeRead(t *testing.T) {
	t.Parallel()
	s := newNeedsYouServer(t)
	s.source.set(false, errors.New("forge down"))

	waitForNeedsYou(t, s.url, s.cookie, needsYouCount{Unread: allOfGitHubUnread})
}

func TestDashboard_NeedsYouDoesNotCallARefusedReadFailed(t *testing.T) {
	t.Parallel()
	s := newNeedsYouServer(t)
	s.source.set(false, dashboard.ErrReadRefused)
	s.source.setRunners(dashboard.ErrRunnersRefused)

	waitForNeedsYou(t, s.url, s.cookie, needsYouCount{Unread: []string{}})
}

func TestNeedsYouRefresh_ReadsAgainAfterAFailure(t *testing.T) {
	t.Parallel()
	s := newNeedsYouServer(t)
	s.source.set(false, errors.New("forge down"))
	waitForNeedsYou(t, s.url, s.cookie, needsYouCount{Unread: allOfGitHubUnread})
	s.source.set(false, nil)

	require.Equal(t, http.StatusNoContent, s.post("/api/v1/needs-you/refresh", ""))

	got, _ := needsYouOf(fetchDashboard(t, s.url, s.cookie))
	assert.Equal(t, needsYouCount{Total: 2, Urgent: 2, Unread: []string{}}, got)
}

func TestNeedsYouRefresh_ReadsTheDashboardAgainAfterAForgeWasUnreachable(t *testing.T) {
	t.Parallel()
	s := newNeedsYouServerOver(t, &needsYouSource{forge: dashboard.ForgeGitHub, down: true})
	waitForNeedsYou(t, s.url, s.cookie, needsYouCount{Unread: append(slices.Clone(allOfGitHubUnread), "main-branches")})
	s.source.setDown(false)

	require.Equal(t, http.StatusNoContent, s.post("/api/v1/needs-you/refresh", ""))

	got, _ := needsYouOf(fetchDashboard(t, s.url, s.cookie))
	assert.NotContains(t, got.Unread, "main-branches")
}

func TestNeedsYouRefresh_KeepsTheLastLinesAfterAFailedRead(t *testing.T) {
	t.Parallel()
	s := newNeedsYouServer(t)
	waitForNeedsYou(t, s.url, s.cookie, needsYouCount{Total: 2, Urgent: 2, Unread: []string{}})
	s.source.set(false, errors.New("forge down"))

	require.Equal(t, http.StatusNoContent, s.post("/api/v1/needs-you/refresh", ""))

	got, _ := needsYouOf(fetchDashboard(t, s.url, s.cookie))
	assert.Equal(t, needsYouCount{Total: 2, Urgent: 2, Unread: allOfGitHubUnread}, got)
}

func TestNeedsYouRefresh_RefusesAnAPIToken(t *testing.T) {
	t.Parallel()
	s := newNeedsYouServer(t)
	token := createAPIToken(t, s.url, s.cookie)

	status, _, _ := doMirrors(t, http.MethodPost, s.url, "/api/v1/needs-you/refresh", nil, token, "")

	assert.Equal(t, http.StatusForbidden, status)
}

func TestDashboard_NeedsYouCountsAnAccessChangeUntilDismissed(t *testing.T) {
	t.Parallel()
	s := newNeedsYouServer(t)
	require.NoError(t, s.store.RecordAccessChange(t.Context(), dashboard.AccessChange{
		ID: "deploy-key-1", Forge: dashboard.ForgeGitHub, Repo: "o/r", Kind: dashboard.AccessDeployKey,
		Subject: "laptop", At: time.Date(2026, 12, 20, 9, 0, 0, 0, time.UTC), URL: "https://github.com/o/r/settings/keys",
	}))
	waitForNeedsYou(t, s.url, s.cookie, needsYouCount{Total: 3, Urgent: 3, Unread: []string{}})

	require.Equal(t, http.StatusNoContent, s.post("/api/v1/access-changes/deploy-key-1/dismiss", ""))

	waitForNeedsYou(t, s.url, s.cookie, needsYouCount{Total: 2, Urgent: 2, Unread: []string{}})
}

// An agent never sees a secret alert or a report, so it doesn't see how many
// lines there are either.
func TestMCP_GetDashboard_LeavesOutNeedsYou(t *testing.T) {
	t.Parallel()
	s := newNeedsYouServer(t)
	waitForNeedsYou(t, s.url, s.cookie, needsYouCount{Total: 2, Urgent: 2, Unread: []string{}})
	session := connectMCP(t, s.url, createAPIToken(t, s.url, s.cookie))

	result, err := session.CallTool(t.Context(), &mcp.CallToolParams{Name: "get_dashboard"})
	require.NoError(t, err)
	content, _ := plainStructured(t, result).(map[string]any)
	_, ok := needsYouOf(content)

	assert.False(t, ok)
}
