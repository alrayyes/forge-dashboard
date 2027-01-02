package api_test

import (
	"net/http"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	settingspkg "github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestDashboardRefresh_RequiresASession(t *testing.T) {
	t.Parallel()

	srv := newTestServer(t)
	resp, err := testClient(t).Post(srv.URL+"/api/v1/dashboard/refresh", "", nil)
	require.NoError(t, err)
	defer func() { _ = resp.Body.Close() }()

	assert.Equal(t, http.StatusUnauthorized, resp.StatusCode)
}

func TestDashboardRefresh_NoBackgroundRefreshYet_Returns404(t *testing.T) {
	t.Parallel()

	srv := newTestServer(t)
	sessionCookie, _, _ := registerViaRealCeremony(t, srv)

	req, err := http.NewRequest(http.MethodPost, srv.URL+"/api/v1/dashboard/refresh", nil)
	require.NoError(t, err)
	req.AddCookie(sessionCookie)
	resp, err := testClient(t).Do(req)
	require.NoError(t, err)
	defer func() { _ = resp.Body.Close() }()

	assert.Equal(t, http.StatusNotFound, resp.StatusCode)
}

// waitForFirstRefresh blocks until the refresh that saving a token started in
// the background has finished. A forced refresh that lands while it is still
// running answers with the current snapshot and the cooldown, and does not
// fetch, so a test about what a forced refresh does must wait first.
func waitForFirstRefresh(t *testing.T, service *dashboard.Service) {
	t.Helper()
	require.Eventually(t, service.FirstRefreshDone, pollBudget, 5*time.Millisecond, "the first refresh should finish")
}

func TestDashboardRefresh_ReturnsTheFreshSnapshot(t *testing.T) {
	t.Parallel()

	const secretToken = "sekrit-token" // #nosec G101 -- a fake test fixture, not a real credential
	wantHealth := dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true, RepoCount: 3}
	// The source is built again when the board's background reads look up a
	// forge, so it holds its own copy, which the assertions below don't touch.
	sourceHealth := wantHealth

	buildSources := func(c settingspkg.Credentials) []dashboard.Source {
		if c.ForgejoURL != "https://"+secretToken+".test" {
			return nil
		}

		return []dashboard.Source{&fakeConfiguredSource{health: sourceHealth}}
	}

	srv, service, _ := newTestServerWithSourcesAndService(t, buildSources)
	sessionCookie, _, _ := registerViaRealCeremony(t, srv)

	putReq, err := http.NewRequest(http.MethodPut, srv.URL+"/api/v1/settings", strings.NewReader(`{"forgejoUrl":"https://`+secretToken+`.test"}`))
	require.NoError(t, err)
	putReq.AddCookie(sessionCookie)
	putReq.Header.Set("Content-Type", "application/json")
	putResp, err := testClient(t).Do(putReq)
	require.NoError(t, err)
	defer func() { _ = putResp.Body.Close() }()
	require.Equal(t, http.StatusOK, putResp.StatusCode)

	waitForFirstRefresh(t, service)

	refreshReq, err := http.NewRequest(http.MethodPost, srv.URL+"/api/v1/dashboard/refresh", nil)
	require.NoError(t, err)
	refreshReq.AddCookie(sessionCookie)
	refreshResp, err := testClient(t).Do(refreshReq)
	require.NoError(t, err)
	defer func() { _ = refreshResp.Body.Close() }()
	require.Equal(t, http.StatusOK, refreshResp.StatusCode)

	var snap servedBoard
	require.NoError(t, readJSON(refreshResp, &snap))
	require.Len(t, snap.Forges, 1)
	// The answer adds what the forge can do; the rest is what the source reported.
	// The server-side fields don't travel.
	wantHealth.Capabilities, _ = dashboard.CapabilitiesOf(dashboard.ForgeGitHub)
	wantHealth.Capabilities.BotLoginSuffix = ""
	wantHealth.Capabilities.ChecksViaWebhook = false
	wantHealth.Capabilities.RunsViaWebhook = false
	wantHealth.Capabilities.DetailsViaWebhook = false
	wantHealth.Capabilities.MilestonesViaWebhook = false
	wantHealth.Capabilities.DependabotCommands = false
	wantHealth.Capabilities.IssueCloseReasons = false
	wantHealth.Capabilities.BotProfilePages = nil
	wantHealth.Capabilities.ImageHosts = nil
	wantHealth.Capabilities.AvatarHosts = nil
	wantHealth.Capabilities.SignedAttachmentPrefix = ""
	wantHealth.Capabilities.RawFileURL = ""
	wantHealth.Capabilities.RepoFileURL = ""
	wantHealth.Capabilities.RateLimitDocsURL = ""
	wantHealth.Capabilities.IssueRefSyntax = ""
	wantHealth.Capabilities.PullRequestPathSegment = ""
	assert.Equal(t, wantHealth, snap.Forges[0])
}

// A refresh inside the cooldown answers with the current snapshot and says
// how long to wait, instead of fetching or refusing (#809).
func TestDashboardRefresh_InsideTheCooldown_AnswersWithRetryAfter(t *testing.T) {
	t.Parallel()

	const secretToken = "sekrit-token" // #nosec G101 -- a fake test fixture, not a real credential
	srv, service, _ := newTestServerWithSourcesAndService(t, func(c settingspkg.Credentials) []dashboard.Source {
		if c.ForgejoURL != "https://"+secretToken+".test" {
			return nil
		}

		return []dashboard.Source{&fakeConfiguredSource{health: dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true}}}
	})
	// Long enough that a loaded CPU can't push the second call past it.
	const cooldown = time.Minute
	service.SetForceRefreshCooldown(cooldown)
	sessionCookie, _, _ := registerViaRealCeremony(t, srv)
	putResp := doJSON(t, http.MethodPut, srv.URL+"/api/v1/settings", `{"forgejoUrl":"https://`+secretToken+`.test"}`, sessionCookie)
	_ = putResp.Body.Close()
	require.Equal(t, http.StatusOK, putResp.StatusCode)
	waitForFirstRefresh(t, service)

	refresh := func() (status int, retryAfter string) {
		resp := doJSON(t, http.MethodPost, srv.URL+"/api/v1/dashboard/refresh", "", sessionCookie)
		defer func() { _ = resp.Body.Close() }()

		return resp.StatusCode, resp.Header.Get("Retry-After")
	}

	_, firstRetryAfter := refresh()
	secondStatus, secondRetryAfter := refresh()

	assert.Empty(t, firstRetryAfter, "the call that fetched")
	assert.Equal(t, http.StatusOK, secondStatus)
	retryAfter, err := strconv.Atoi(secondRetryAfter)
	require.NoError(t, err)
	assert.Positive(t, retryAfter)
	assert.LessOrEqual(t, retryAfter, int(cooldown.Seconds()))
}
