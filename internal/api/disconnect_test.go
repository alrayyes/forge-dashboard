package api_test

import (
	"context"
	"net/http"
	"net/http/httptest"
	"net/url"
	"sync"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	settingspkg "github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// hold stops a fake forge's handler half way, so a test can disconnect while
// the request is in flight. A nil hold stops nothing.
type hold struct {
	entered  chan struct{}
	released chan struct{}
	enter    sync.Once
	release  sync.Once
}

func newHold(t *testing.T) *hold {
	t.Helper()

	h := &hold{entered: make(chan struct{}), released: make(chan struct{})}
	// Runs before the fake's server closes, which would wait for the handler.
	t.Cleanup(h.letGo)

	return h
}

func (h *hold) wait() {
	if h == nil {
		return
	}
	h.enter.Do(func() { close(h.entered) })
	<-h.released
}

func (h *hold) letGo() { h.release.Do(func() { close(h.released) }) }

// during sends a GET that h stops half way, runs meanwhile, then lets it finish
// and returns where it redirected to.
func during(t *testing.T, h *hold, cookie *http.Cookie, target string, meanwhile func()) string {
	t.Helper()

	req, err := http.NewRequest(http.MethodGet, target, nil)
	require.NoError(t, err)
	req.AddCookie(cookie)
	client := testClient(t)
	client.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }

	location := make(chan string, 1)
	go func() {
		resp, err := client.Do(req)
		if err != nil {
			location <- err.Error()

			return
		}
		_ = resp.Body.Close()
		location <- resp.Header.Get("Location")
	}()

	select {
	case <-h.entered:
	case got := <-location:
		require.FailNow(t, "the request finished before the fake was reached", got)
	}
	meanwhile()
	h.letGo()

	return <-location
}

func deleteConnection(t *testing.T, srv *httptest.Server, cookie *http.Cookie, forge string) int {
	t.Helper()

	resp := doJSON(t, http.MethodDelete, srv.URL+"/api/v1/connections/"+forge, "", cookie)
	defer func() { _ = resp.Body.Close() }()

	return resp.StatusCode
}

func TestConnectionsDelete_WithOnlyAPastedToken_RemovesIt(t *testing.T) {
	t.Parallel()

	c := newConnFixture(t, true)
	status, _ := putSettings(t, c.srv.URL,
		`{"forgejoUrl":"https://git.example.com","forgejoToken":"pasted","forgejoUsername":"alice"}`, c.cookie)
	require.Equal(t, http.StatusOK, status)

	require.Equal(t, http.StatusNoContent, c.disconnect(t))

	got := getSettings(t, c.srv.URL, c.cookie)
	assert.False(t, got.ForgejoTokenSet)
	assert.Empty(t, got.ForgejoURL)
	assert.Empty(t, got.ForgejoUsername)
}

func TestConnectionsDelete_WithNoClientConfiguredAnyMore_RemovesTheClientIDToo(t *testing.T) {
	t.Parallel()

	c := newConnFixture(t, false)
	_, err := c.db.ExecContext(t.Context(), `INSERT INTO oauth_clients (forge, client_id) VALUES ('forgejo', 'old-client')`)
	require.NoError(t, err)
	_, err = c.db.ExecContext(t.Context(), `INSERT INTO oauth_tokens (forge, token, updated_at) VALUES ('forgejo', 'x', CURRENT_TIMESTAMP)`)
	require.NoError(t, err)

	require.Equal(t, http.StatusNoContent, c.disconnect(t))

	id, err := c.store.OAuthClientID(t.Context(), "forgejo")
	require.NoError(t, err)
	assert.Empty(t, id)
	assert.Zero(t, c.storedRows(t))
}

func TestGitHubConnectionsDelete_WithOnlyAPastedToken_RemovesIt(t *testing.T) {
	t.Parallel()

	c := newGHConnFixture(t, false)
	status, _ := putSettings(t, c.srv.URL, `{"githubToken":"pasted","githubUsername":"octocat"}`, c.cookie)
	require.Equal(t, http.StatusOK, status)

	require.Equal(t, http.StatusNoContent, ghDisconnect(t, c))

	got := getSettings(t, c.srv.URL, c.cookie)
	assert.False(t, got.GitHubTokenSet)
	assert.Empty(t, got.GitHubUsername)
}

func TestGitHubConnectionsDelete_WithOnlyAnInstallation_RemovesEveryOne(t *testing.T) {
	t.Parallel()

	c := newGHConnFixture(t, false)
	require.NoError(t, c.store.Set(t.Context(), settingspkg.Credentials{GitHubAppInstallationID: 100}))
	require.NoError(t, c.store.SaveInstallation(t.Context(), settingspkg.Installation{ID: 100, AccountLogin: "octocat"}))
	require.NoError(t, c.store.SaveInstallation(t.Context(), settingspkg.Installation{ID: 200, AccountLogin: "acme-org"}))

	require.Equal(t, http.StatusNoContent, ghDisconnect(t, c))

	assert.Empty(t, c.installationRows(t))
	got, err := c.store.Get(t.Context())
	require.NoError(t, err)
	assert.Zero(t, got.GitHubAppInstallationID)
}

func TestGitHubConnectionsDelete_WhenGitHubRefusesTheRevocation_StillRemovesEverything(t *testing.T) {
	t.Parallel()

	c := newGHConnFixture(t, true)
	c.connect(t)
	status, _ := putSettings(t, c.srv.URL, `{"githubToken":"pasted","githubUsername":"octocat"}`, c.cookie)
	require.Equal(t, http.StatusOK, status)
	require.NoError(t, c.store.SaveInstallation(t.Context(), settingspkg.Installation{ID: 100, AccountLogin: "octocat"}))
	c.gh.mu.Lock()
	c.gh.grantCode = http.StatusInternalServerError
	c.gh.mu.Unlock()

	require.Equal(t, http.StatusOK, ghDisconnect(t, c))

	got := getSettings(t, c.srv.URL, c.cookie)
	assert.False(t, got.GitHubTokenSet)
	assert.Empty(t, got.GitHubUsername)
	assert.Empty(t, c.installationRows(t))
	assert.Zero(t, c.rows(t))
}

// forgeSource is one forge's source with one open issue.
type forgeSource struct{ forge dashboard.Forge }

func (s forgeSource) Forge() dashboard.Forge { return s.forge }

func (s forgeSource) Fetch(context.Context) dashboard.Result {
	return dashboard.Result{
		Health: dashboard.ForgeHealth{Forge: s.forge, Reachable: true, RepoCount: 1},
		Issues: []dashboard.Issue{{Forge: s.forge, Repo: "a/b", Number: 1, Title: "open"}},
	}
}

func boardForges(t *testing.T, srv *httptest.Server, cookie *http.Cookie) []string {
	t.Helper()

	resp := doJSON(t, http.MethodGet, srv.URL+"/api/v1/dashboard", "", cookie)
	defer func() { _ = resp.Body.Close() }()
	require.Equal(t, http.StatusOK, resp.StatusCode)
	var body struct {
		Forges []struct {
			Forge string `json:"forge"`
		} `json:"forges"`
		Issues []struct {
			Forge string `json:"forge"`
		} `json:"issues"`
	}
	require.NoError(t, readJSON(resp, &body))

	var out []string
	for _, f := range body.Forges {
		out = append(out, "health:"+f.Forge)
	}
	for _, i := range body.Issues {
		out = append(out, "issue:"+i.Forge)
	}

	return out
}

func TestConnectionsDelete_TheBoardStopsShowingThatForgeDownToTheLastOne(t *testing.T) {
	t.Parallel()

	srv, _, _, _, _, _ := newTestServerWithDatabase(t, func(c settingspkg.Credentials) []dashboard.Source {
		var sources []dashboard.Source
		if c.GitHubToken != "" {
			sources = append(sources, forgeSource{dashboard.ForgeGitHub})
		}
		if c.ForgejoToken != "" {
			sources = append(sources, forgeSource{dashboard.ForgeForgejo})
		}

		return sources
	}, false, 5*time.Second)
	cookie, _, _ := registerViaRealCeremony(t, srv)
	status, _ := putSettings(t, srv.URL,
		`{"githubToken":"gh","forgejoUrl":"https://git.example.com","forgejoToken":"fj","forgejoUsername":"alice"}`, cookie)
	require.Equal(t, http.StatusOK, status)
	require.Eventually(t, func() bool { return len(boardForges(t, srv, cookie)) == 4 }, pollBudget, 10*time.Millisecond)

	require.Equal(t, http.StatusNoContent, deleteConnection(t, srv, cookie, "github"))

	require.Eventually(t, func() bool {
		return assert.ObjectsAreEqual([]string{"health:forgejo", "issue:forgejo"}, boardForges(t, srv, cookie))
	}, pollBudget, 10*time.Millisecond, "the other forge stays")

	require.Equal(t, http.StatusNoContent, deleteConnection(t, srv, cookie, "forgejo"))

	assert.Empty(t, boardForges(t, srv, cookie), "the last forge leaves an empty board")
}

func TestConnectionsDelete_DropsASignInStartedBeforeIt(t *testing.T) {
	t.Parallel()

	c := newConnFixture(t, true)
	state := c.begin(t)
	require.Equal(t, http.StatusNoContent, c.disconnect(t))

	resp := c.callback(t, "code=good-code&state="+url.QueryEscape(state))
	defer func() { _ = resp.Body.Close() }()

	assert.Equal(t, "invalid_state", setupErrorOf(t, resp))
	assert.Zero(t, c.storedRows(t))
	assert.Empty(t, getSettings(t, c.srv.URL, c.cookie).ForgejoURL)
}

func TestGitHubConnectionsDelete_DropsASignInStartedBeforeIt(t *testing.T) {
	t.Parallel()

	c := newGHConnFixture(t, true)
	state := c.begin(t)
	require.Equal(t, http.StatusNoContent, ghDisconnect(t, c))

	resp := c.callback(t, "code=good-code&state="+url.QueryEscape(state))
	defer func() { _ = resp.Body.Close() }()

	assert.Equal(t, "invalid_state", setupErrorOf(t, resp))
	assert.Zero(t, c.rows(t))
}

func TestConnectionsDelete_AnExchangeAlreadyInFlightSavesNothing(t *testing.T) {
	t.Parallel()

	c := newConnFixture(t, true)
	state := c.begin(t)
	h := newHold(t)
	c.forge.holdExchange.Store(h)

	location := during(t, h, c.cookie,
		c.srv.URL+"/api/v1/connections/forgejo/callback?code=good-code&state="+url.QueryEscape(state),
		func() { require.Equal(t, http.StatusNoContent, c.disconnect(t)) })

	assert.Equal(t, "/setup?error=invalid_state", location)
	assert.Zero(t, c.storedRows(t))
	assert.Empty(t, getSettings(t, c.srv.URL, c.cookie).ForgejoURL)
}

func TestGitHubConnectionsDelete_AnExchangeAlreadyInFlightSavesNothing(t *testing.T) {
	t.Parallel()

	c := newGHConnFixture(t, true)
	state := c.begin(t)
	h := newHold(t)
	c.gh.holdExchange.Store(h)

	location := during(t, h, c.cookie,
		c.srv.URL+"/api/v1/connections/github/callback?code=good-code&state="+url.QueryEscape(state),
		func() { require.Equal(t, http.StatusNoContent, ghDisconnect(t, c)) })

	assert.Equal(t, "/setup?error=invalid_state", location)
	assert.Zero(t, c.rows(t))
}

func TestGitHubInstalled_ADisconnectWhileItIsBeingCheckedStoresNothing(t *testing.T) {
	t.Parallel()

	c := newGHConnFixture(t, true)
	c.connect(t)
	h := newHold(t)
	c.gh.holdInstallations.Store(h)

	location := during(t, h, c.cookie,
		c.srv.URL+"/api/v1/connections/github/installed?installation_id=100&setup_action=install",
		func() { require.Equal(t, http.StatusNoContent, ghDisconnect(t, c)) })

	assert.Equal(t, "/setup?error=not_connected", location)
	assert.Empty(t, c.installationRows(t))
}

func TestInstallationWebhook_Created_ADisconnectWhileItIsBeingCheckedStoresNothing(t *testing.T) {
	t.Parallel()

	h := newInstallationHook(t, true)
	held := newHold(t)
	h.conn.gh.holdInstallations.Store(held)

	// Built here: require must not run on the delivering goroutine.
	req := h.request(t, "installation", hookBody("created", 200, "x"))
	client := testClient(t)
	status := make(chan int, 1)
	go func() {
		resp, err := client.Do(req)
		if err != nil {
			status <- 0

			return
		}
		_ = resp.Body.Close()
		status <- resp.StatusCode
	}()
	<-held.entered
	require.Equal(t, http.StatusNoContent, ghDisconnect(t, h.conn))
	held.letGo()

	assert.Equal(t, http.StatusNoContent, <-status)
	assert.Empty(t, h.installations(t))
}
