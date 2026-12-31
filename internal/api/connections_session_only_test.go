package api_test

import (
	"net/http"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const sessionOnlyBody = `{"error":"this endpoint is for a signed-in browser session, not an API token"}`

func assertNeedsASession(t *testing.T, resp *http.Response) {
	t.Helper()
	defer func() { _ = resp.Body.Close() }()

	require.Equal(t, http.StatusForbidden, resp.StatusCode)
	assert.JSONEq(t, sessionOnlyBody, readAll(t, resp))
}

func TestConnectionRoutes_APIToken_NeedsASession(t *testing.T) {
	t.Parallel()

	tests := map[string]struct{ method, path, body string }{
		"start GitHub":       {method: http.MethodPost, path: "/api/v1/connections/github"},
		"disconnect GitHub":  {method: http.MethodDelete, path: "/api/v1/connections/github"},
		"GitHub callback":    {method: http.MethodGet, path: "/api/v1/connections/github/callback?code=c&state=s"},
		"App installed":      {method: http.MethodGet, path: "/api/v1/connections/github/installed?installation_id=100"},
		"start Forgejo":      {method: http.MethodPost, path: "/api/v1/connections/forgejo", body: `{"instanceUrl":"https://git.example.com","clientId":"client-id"}`},
		"disconnect Forgejo": {method: http.MethodDelete, path: "/api/v1/connections/forgejo"},
		"Forgejo callback":   {method: http.MethodGet, path: "/api/v1/connections/forgejo/callback?code=c&state=s"},
	}
	for name, tc := range tests {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			c := newGHConnFixture(t, true)
			c.connect(t)
			token := createTestAPIToken(t, c.srv.URL, c.cookie)

			assertNeedsASession(t, doWithBearer(t, tc.method, c.srv.URL+tc.path, tc.body, token)) //nolint:bodyclose // closed in assertNeedsASession

			_, _, err := c.store.LinkedAccount(t.Context(), "github")
			assert.NoError(t, err)
		})
	}
}

func TestInstallationShowOnBoard_APIToken_NeedsASession(t *testing.T) {
	t.Parallel()

	c := signedInWithTwo(t)
	token := createTestAPIToken(t, c.srv.URL, c.cookie)
	// The first use of a token records when it was last used.
	_ = doWithBearer(t, http.MethodGet, c.srv.URL+"/api/v1/setup", "", token).Body.Close()
	before := bodyOf(t, c.srv.URL+"/api/v1/setup", c.cookie)

	assertNeedsASession(t, doWithBearer(t, http.MethodPut, //nolint:bodyclose // closed in assertNeedsASession
		c.srv.URL+"/api/v1/settings/installations/100", `{"showOnBoard":false}`, token))

	assert.Equal(t, before, bodyOf(t, c.srv.URL+"/api/v1/setup", c.cookie))
}
