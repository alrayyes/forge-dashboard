package api_test

import (
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const (
	threeScopes  = "write:repository write:issue read:user"
	fourScopes   = threeScopes + " read:notification"
	grantRefused = "error=server_error&error_description=a+grant+exists+with+different+scope&state="
)

// startScope starts a sign-in and returns the scopes it asks the forge for and
// its state.
func (c *connFixture) startScope(t *testing.T, turnOn bool) (scope, state string) {
	t.Helper()

	body := `{"instanceUrl":"` + c.forge.server.URL + `","clientId":"client-id","turnOnNotifications":` + strconv.FormatBool(turnOn) + `}`
	resp := doJSON(t, http.MethodPost, c.srv.URL+"/api/v1/connections/forgejo", body, c.cookie)
	defer func() { _ = resp.Body.Close() }()

	var out map[string]any
	require.NoError(t, readJSON(resp, &out))
	require.Equal(t, http.StatusOK, resp.StatusCode, "%v", out)

	return authorizeURL(t, out).Query().Get("scope"), consent(t, c.forge, out)
}

func (c *connFixture) approve(t *testing.T, state string) {
	t.Helper()

	resp := c.callback(t, "code=good-code&state="+state)
	defer func() { _ = resp.Body.Close() }()
	require.Equal(t, "/setup", resp.Header.Get("Location"))
}

func (c *connFixture) notificationsOn(t *testing.T) bool {
	t.Helper()

	resp := doJSON(t, http.MethodGet, c.srv.URL+"/api/v1/settings", "", c.cookie)
	defer func() { _ = resp.Body.Close() }()

	var out map[string]any
	require.NoError(t, readJSON(resp, &out))
	on, _ := out["forgejoNotifications"].(bool)

	return on
}

func (c *connFixture) turnOn(t *testing.T, body string) int {
	t.Helper()

	resp := doJSON(t, http.MethodPut, c.srv.URL+"/api/v1/connections/forgejo/notifications", body, c.cookie)
	defer func() { _ = resp.Body.Close() }()

	return resp.StatusCode
}

func (c *connFixture) rejectLink(t *testing.T) {
	t.Helper()

	require.NoError(t, c.store.MarkOAuthNeedsSignIn(t.Context(), "forgejo"))
}

func TestConnectionsNotifications_AFirstConnectionAsksForThreeScopes(t *testing.T) {
	t.Parallel()

	c := newConnFixture(t, true)
	scope, state := c.startScope(t, false)
	c.approve(t, state)

	assert.Equal(t, threeScopes, scope)
	assert.False(t, c.notificationsOn(t))
}

func TestConnectionsNotifications_AGrantedScopeIsAskedForAgain(t *testing.T) {
	t.Parallel()

	c := newConnFixture(t, true)
	scope, state := c.startScope(t, true)
	require.Equal(t, fourScopes, scope)
	c.approve(t, state)

	assert.True(t, c.notificationsOn(t))

	require.Equal(t, http.StatusNoContent, c.disconnect(t))
	assert.False(t, c.notificationsOn(t), "nothing is read with no connection")

	again, _ := c.startScope(t, false)
	assert.Equal(t, fourScopes, again)
}

func TestConnectionsNotifications_TurningOnAsksOnceTheForgeRejectsTheLink(t *testing.T) {
	t.Parallel()

	c := newConnFixture(t, true)
	c.connect(t)
	require.Equal(t, http.StatusNoContent, c.turnOn(t, `{"turnOn":true}`))

	healthy, _ := c.startScope(t, false)
	assert.Equal(t, threeScopes, healthy)

	c.rejectLink(t)

	rejected, _ := c.startScope(t, false)
	assert.Equal(t, fourScopes, rejected)
}

func TestConnectionsNotifications_TurnOnNeedsASessionAndAForgejo(t *testing.T) {
	t.Parallel()

	c := newConnFixture(t, true)

	assert.Equal(t, http.StatusBadRequest, c.turnOn(t, `{"turnOn":true}`), "no instance to turn it on for")
	assert.Equal(t, http.StatusBadRequest, c.turnOn(t, `nope`))

	resp := doJSON(t, http.MethodPut, c.srv.URL+"/api/v1/connections/forgejo/notifications", `{"turnOn":true}`, nil)
	defer func() { _ = resp.Body.Close() }()
	assert.Equal(t, http.StatusUnauthorized, resp.StatusCode)
}

func TestConnectionsNotifications_AnExistingGrantHasItsOwnErrorCode(t *testing.T) {
	t.Parallel()

	c := newConnFixture(t, true)
	c.connect(t)
	_, state := c.startScope(t, true)

	resp := c.callback(t, grantRefused+state)
	defer func() { _ = resp.Body.Close() }()

	assert.Equal(t, "grant_exists", setupErrorOf(t, resp))
}

func TestConnectionsNotifications_AnotherServerErrorIsStillADenial(t *testing.T) {
	t.Parallel()

	c := newConnFixture(t, true)
	_, state := c.startScope(t, false)

	resp := c.callback(t, "error=server_error&error_description=broken&state="+state)
	defer func() { _ = resp.Body.Close() }()

	assert.Equal(t, "access_denied", setupErrorOf(t, resp))
}

func TestConnectionsNotifications_SetupShowsTheScopesTheSignInAsksFor(t *testing.T) {
	t.Parallel()

	c := newConnFixture(t, true)
	_, state := c.startScope(t, true)
	c.approve(t, state)

	resp := doJSON(t, http.MethodGet, c.srv.URL+"/api/v1/setup", "", c.cookie)
	defer func() { _ = resp.Body.Close() }()

	var out map[string]any
	require.NoError(t, readJSON(resp, &out))
	forgejo, _ := out["forgejo"].(map[string]any)

	assert.Equal(t, []any{"write:repository", "write:issue", "read:user", "read:notification"}, forgejo["scopes"])
}

// A link can need a new sign-in while the forge still holds its grant. Asking
// for four scopes then is refused for ever unless the turn-on is dropped.
func TestConnectionsNotifications_ARefusedTurnOnOfARejectedLinkIsDropped(t *testing.T) {
	t.Parallel()

	c := newConnFixture(t, true)
	c.connect(t)
	require.Equal(t, http.StatusNoContent, c.turnOn(t, `{"turnOn":true}`))
	c.rejectLink(t)
	_, state := c.startScope(t, false)
	resp := c.callback(t, grantRefused+state)
	defer func() { _ = resp.Body.Close() }()

	again, _ := c.startScope(t, false)

	assert.Equal(t, threeScopes, again)
}

// Step 2 before step 1: the link is fine, so what was started is kept.
func TestConnectionsNotifications_ARefusalOnAHealthyLinkKeepsTheTurnOn(t *testing.T) {
	t.Parallel()

	c := newConnFixture(t, true)
	c.connect(t)
	require.Equal(t, http.StatusNoContent, c.turnOn(t, `{"turnOn":true}`))
	_, state := c.startScope(t, true)
	resp := c.callback(t, grantRefused+state)
	defer func() { _ = resp.Body.Close() }()
	c.rejectLink(t)

	again, _ := c.startScope(t, false)

	assert.Equal(t, fourScopes, again)
}

func TestConnectionsNotifications_SignInWithForgejoNamesAnExistingGrant(t *testing.T) {
	t.Parallel()

	c := newConnFixture(t, true)
	c.connect(t)
	require.Equal(t, http.StatusNoContent, putSignIn(t, c.srv.URL, "forgejo", `{"enabled":true}`, c.cookie))
	_, got := postLoginBegin(t, c.srv.URL, "forgejo", `{}`)
	u, err := url.Parse(got["url"])
	require.NoError(t, err, "%v", got)

	resp := c.callback(t, grantRefused+url.QueryEscape(u.Query().Get("state")))
	defer func() { _ = resp.Body.Close() }()

	assert.Equal(t, "/login.html?error=grant_exists&forge=forgejo", resp.Header.Get("Location"))
}

// Only the browser that started a sign-in knows its state, so a callback that
// names none of them changes nothing.
func TestConnectionsNotifications_ARefusalForNoAttemptChangesNothing(t *testing.T) {
	t.Parallel()

	c := newConnFixture(t, true)
	c.connect(t)
	require.Equal(t, http.StatusNoContent, c.turnOn(t, `{"turnOn":true}`))
	c.rejectLink(t)

	resp := c.callback(t, grantRefused+"made-up")
	defer func() { _ = resp.Body.Close() }()

	assert.Equal(t, "access_denied", setupErrorOf(t, resp))
	again, _ := c.startScope(t, false)
	assert.Equal(t, fourScopes, again)
}

func TestConnectionsNotifications_ARefusedScopeSetIsNotAskedForAgain(t *testing.T) {
	t.Parallel()

	c := newConnFixture(t, true)
	_, state := c.startScope(t, true)
	c.approve(t, state)
	require.Equal(t, http.StatusNoContent, c.disconnect(t))
	_, state = c.startScope(t, false)
	resp := c.callback(t, grantRefused+state)
	defer func() { _ = resp.Body.Close() }()

	again, _ := c.startScope(t, false)

	assert.Equal(t, threeScopes, again)
}

func TestConnectionsNotifications_AnAPITokenCannotTurnThemOnByStartingASignIn(t *testing.T) {
	t.Parallel()

	c := newConnFixture(t, true)
	token := createAPIToken(t, c.srv.URL, c.cookie)
	start := func(turnOn string) int {
		body := `{"instanceUrl":"` + c.forge.server.URL + `","clientId":"client-id","turnOnNotifications":` + turnOn + `}`
		req, err := http.NewRequest(http.MethodPost, c.srv.URL+"/api/v1/connections/forgejo", strings.NewReader(body))
		require.NoError(t, err)
		req.Header.Set("Authorization", "Bearer "+token)
		resp, err := testClient(t).Do(req)
		require.NoError(t, err)
		defer func() { _ = resp.Body.Close() }()

		return resp.StatusCode
	}

	assert.Equal(t, http.StatusForbidden, start("true"))
	assert.Equal(t, http.StatusForbidden, start("false"))
}

// Anyone can begin a sign-in to the dashboard, so a refusal for one records
// nothing: what the next sign-in asks for stays as it was.
func TestConnectionsNotifications_ALoginRefusalRecordsNothing(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct {
		withCookie bool
		next       string
	}{
		"without the cookie": {next: fourScopes},
		"with the cookie":    {withCookie: true, next: fourScopes},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			c := newConnFixture(t, true)
			c.connect(t)
			optIn(t, c.store, "forgejo")
			require.Equal(t, http.StatusNoContent, c.turnOn(t, `{"turnOn":true}`))
			c.rejectLink(t)
			begun, body := postLoginBegin(t, c.srv.URL, "forgejo", `{}`)
			require.Equal(t, http.StatusOK, begun.StatusCode, "%v", body)
			u, err := url.Parse(body["url"])
			require.NoError(t, err)
			require.NotEmpty(t, u.Query().Get("state"))

			req, err := http.NewRequest(http.MethodGet, c.srv.URL+"/api/v1/connections/forgejo/callback?"+grantRefused+u.Query().Get("state"), nil)
			require.NoError(t, err)
			if tc.withCookie {
				for _, cookie := range begun.Cookies() {
					req.AddCookie(cookie)
				}
			}
			client := testClient(t)
			client.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
			resp, err := client.Do(req)
			require.NoError(t, err)
			defer func() { _ = resp.Body.Close() }()
			require.Equal(t, http.StatusSeeOther, resp.StatusCode)

			scope, _ := c.startScope(t, false)
			assert.Equal(t, tc.next, scope)
		})
	}
}
