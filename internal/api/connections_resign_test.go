package api_test

import (
	"encoding/json"
	"net/http"
	"net/url"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// consent is the browser's side of the consent page a start answered with body:
// it returns the state, and arms forge with the PKCE challenge.
func consent(t *testing.T, forge *fakeForgejoInstance, body map[string]any) string {
	t.Helper()

	u := authorizeURL(t, body)
	forge.mu.Lock()
	defer forge.mu.Unlock()
	forge.challenge = u.Query().Get("code_challenge")

	return url.QueryEscape(u.Query().Get("state"))
}

func authorizeURL(t *testing.T, body map[string]any) *url.URL {
	t.Helper()

	authorize, ok := body["authorizeUrl"].(string)
	require.True(t, ok, "%v", body)
	u, err := url.Parse(authorize)
	require.NoError(t, err)

	return u
}

// signIn starts against forge naming clientID and approves it.
func (c *connFixture) signIn(t *testing.T, forge *fakeForgejoInstance, clientID string) {
	t.Helper()

	resp := doJSON(t, http.MethodPost, c.srv.URL+"/api/v1/connections/forgejo",
		`{"instanceUrl":"`+forge.server.URL+`","clientId":"`+clientID+`"}`, c.cookie)
	defer func() { _ = resp.Body.Close() }()
	var body map[string]any
	require.NoError(t, json.NewDecoder(resp.Body).Decode(&body))

	back := c.callback(t, "code=good-code&state="+consent(t, forge, body))
	defer func() { _ = back.Body.Close() }()
	require.Equal(t, "/setup", back.Header.Get("Location"))
}

// linkState is what a sign-in stores.
type linkState struct {
	instance, access, refresh, clientID string
	settingsURL, settingsUser           string
}

func (c *connFixture) linkState(t *testing.T) linkState {
	t.Helper()

	instance, token, err := c.store.OAuthToken(t.Context(), "forgejo")
	require.NoError(t, err)
	clientID, err := c.store.OAuthClientID(t.Context(), "forgejo")
	require.NoError(t, err)

	s := linkState{instance: instance, access: token.AccessToken, refresh: token.RefreshToken, clientID: clientID}
	require.NoError(t, c.db.QueryRowContext(t.Context(), `SELECT forgejo_url, forgejo_account FROM settings`).
		Scan(&s.settingsURL, &s.settingsUser))

	return s
}

// refreshStored expires the stored access token and asks the link for a new
// one, as the next poll after it ran out would.
func (c *connFixture) refreshStored(t *testing.T) error {
	t.Helper()

	instance, token, err := c.store.OAuthToken(t.Context(), "forgejo")
	require.NoError(t, err)
	token.Expiry = time.Now().Add(-time.Minute)
	require.NoError(t, c.store.SaveOAuthToken(t.Context(), "forgejo", instance, token))

	bearer, ok := c.conn.Bearer(t.Context(), instance)
	require.True(t, ok)
	_, err = bearer()

	return err
}

func exec(t *testing.T, c *connFixture, stmt string) {
	t.Helper()

	_, err := c.db.ExecContext(t.Context(), stmt)
	require.NoError(t, err)
}

func TestConnections_SigningInAgainReplacesThePair(t *testing.T) {
	t.Parallel()

	c := newConnFixture(t, true)
	c.connect(t)
	c.connect(t)
	after := c.linkState(t)

	t.Run("the new access token is stored", func(t *testing.T) {
		assert.Equal(t, pairToken(connAccessTok, 2), after.access)
	})
	t.Run("with its refresh token", func(t *testing.T) {
		assert.Equal(t, pairToken(connRefreshTk, 2), after.refresh)
	})
	t.Run("as the only pair", func(t *testing.T) {
		assert.Equal(t, 1, c.storedRows(t))
	})
	t.Run("and it refreshes", func(t *testing.T) {
		assert.NoError(t, c.refreshStored(t))
	})
}

type failedAttempt struct {
	// breakStore and repair surround the callback.
	breakStore, repair string
	query              func(state string) string
	code               string
	// client is the one the attempt names. An attempt that gets as far as the
	// code exchange uses another than the link's: Forgejo retires a client's
	// refresh token when it exchanges that client's next code.
	client string
}

func approved(state string) string { return "code=good-code&state=" + state }

func failedAttempts() map[string]failedAttempt {
	trigger := func(table string) string {
		return `CREATE TRIGGER full BEFORE INSERT ON ` + table + ` BEGIN SELECT RAISE(ABORT, 'disk full'); END`
	}
	const drop = `DROP TRIGGER full`

	return map[string]failedAttempt{
		"consent denied": {query: func(s string) string { return "error=access_denied&state=" + s }, code: "access_denied", client: "owners-client"},
		"unknown state":  {query: func(string) string { return "code=good-code&state=nope" }, code: "invalid_state", client: "owners-client"},
		"refused code":   {query: func(s string) string { return "code=bad-code&state=" + s }, code: "exchange_failed", client: "owners-client"},
		"the token save fails": {
			breakStore: trigger("oauth_tokens"), repair: drop, query: approved, code: "save_failed", client: "another-client",
		},
		"the client id save fails": {
			breakStore: trigger("oauth_clients"), repair: drop, query: approved, code: "save_failed", client: "another-client",
		},
		"the settings save fails": {
			breakStore: trigger("settings"), repair: drop, query: approved, code: "save_failed", client: "another-client",
		},
		// Found out before the exchange, so even the link's own client is safe.
		"the settings can't be read": {
			breakStore: `UPDATE settings SET hide_dependency_dashboard = 'not-encrypted'`,
			repair:     `UPDATE settings SET hide_dependency_dashboard = 0`,
			query:      approved, code: "save_failed", client: "owners-client",
		},
	}
}

func TestConnections_AFailedSignInAgainLeavesTheOldLinkWorking(t *testing.T) {
	t.Parallel()

	for name, tt := range failedAttempts() {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			c := newPublicConnFixture(t)
			c.signIn(t, c.forge, "owners-client")
			before := c.linkState(t)
			status, body := c.startPublic(t, tt.client)
			require.Equal(t, http.StatusOK, status, "%v", body)
			state := consent(t, c.forge, body)
			if tt.breakStore != "" {
				exec(t, c, tt.breakStore)
			}

			resp := c.callback(t, tt.query(state))
			defer func() { _ = resp.Body.Close() }()
			if tt.repair != "" {
				exec(t, c, tt.repair)
			}

			t.Run("says why", func(t *testing.T) {
				assert.Equal(t, tt.code, setupErrorOf(t, resp))
			})
			t.Run("changes nothing stored", func(t *testing.T) {
				assert.Equal(t, before, c.linkState(t))
			})
			t.Run("the old pair still refreshes under its own client", func(t *testing.T) {
				require.NoError(t, c.refreshStored(t))
				forms := c.forge.received()
				assert.Equal(t, "owners-client", forms[len(forms)-1].Get("client_id"))
			})
		})
	}
}

func TestConnections_AFirstSignInThatCannotReadTheSettingsStoresNothing(t *testing.T) {
	t.Parallel()

	c := newConnFixture(t, true)
	status, _ := putSettings(t, c.srv.URL, `{"forgejoUrl":"https://pasted.test"}`, c.cookie)
	require.Equal(t, http.StatusOK, status)
	state := c.begin(t)
	exec(t, c, `UPDATE settings SET hide_dependency_dashboard = 'not-encrypted'`)

	resp := c.callback(t, "code=good-code&state="+url.QueryEscape(state))
	defer func() { _ = resp.Body.Close() }()

	assert.Zero(t, c.storedRows(t))
}

// A first sign-in has no earlier link to keep: one that fails leaves nothing,
// least of all a client id with no pair to refresh.
func TestConnections_AFailedFirstSignInStoresNothing(t *testing.T) {
	t.Parallel()

	for name, tt := range failedAttempts() {
		// A first sign-in has no settings row yet to be unreadable.
		if name == "the settings can't be read" {
			continue
		}

		t.Run(name, func(t *testing.T) {
			t.Parallel()

			c := newPublicConnFixture(t)
			status, body := c.startPublic(t, "owners-client")
			require.Equal(t, http.StatusOK, status, "%v", body)
			state := consent(t, c.forge, body)
			if tt.breakStore != "" {
				exec(t, c, tt.breakStore)
			}

			resp := c.callback(t, tt.query(state))
			defer func() { _ = resp.Body.Close() }()

			t.Run("says why", func(t *testing.T) {
				assert.Equal(t, tt.code, setupErrorOf(t, resp))
			})
			t.Run("no pair", func(t *testing.T) {
				assert.Zero(t, c.storedRows(t))
			})
			t.Run("no client id", func(t *testing.T) {
				assert.Zero(t, c.storedClientIDs(t))
			})
		})
	}
}

// The public client's id must not follow the link onto the server's client: a
// refresh would then name the old client, with no secret.
func TestConnections_MovingFromAPublicClientToTheServersForgetsTheClientID(t *testing.T) {
	t.Parallel()

	c := newConnFixture(t, true)
	c.signIn(t, c.forge, "owners-client")
	other := newFakeForgejoInstance(t)

	c.signIn(t, other, "")

	t.Run("no client id is stored", func(t *testing.T) {
		assert.Zero(t, c.storedClientIDs(t))
	})
	t.Run("the new link refreshes as the server's client", func(t *testing.T) {
		require.NoError(t, c.refreshStored(t))
		forms := other.received()
		assert.Equal(t, "client-id", forms[len(forms)-1].Get("client_id"))
	})
}

func TestConnectionsStart_SigningInAgainReusesTheStoredClientID(t *testing.T) {
	t.Parallel()

	c := newPublicConnFixture(t)
	c.signIn(t, c.forge, "owners-client")

	for name, instance := range map[string]string{
		"the same address": c.forge.server.URL,
		"a trailing slash": c.forge.server.URL + "/",
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			status, body := c.start(t, instance)

			require.Equal(t, http.StatusOK, status, "%v", body)
			assert.Equal(t, "owners-client", authorizeURL(t, body).Query().Get("client_id"))
		})
	}
}

func TestConnections_SigningInAgainWithNoClientIDKeepsTheStoredOne(t *testing.T) {
	t.Parallel()

	c := newPublicConnFixture(t)
	c.signIn(t, c.forge, "owners-client")

	c.signIn(t, c.forge, "")

	assert.Equal(t, "owners-client", c.linkState(t).clientID)
}

func TestConnectionsStart_AnotherInstanceNeverGetsTheStoredClientID(t *testing.T) {
	t.Parallel()

	c := newPublicConnFixture(t)
	c.signIn(t, c.forge, "owners-client")

	status, body := c.start(t, "https://other.example.com")

	t.Run("is refused", func(t *testing.T) {
		assert.Equal(t, http.StatusBadRequest, status)
	})
	t.Run("naming the client id", func(t *testing.T) {
		assert.Equal(t, "clientId", body["field"])
	})
}

func TestConnectionsStart_AnotherInstanceUsesTheServersClient(t *testing.T) {
	t.Parallel()

	c := newConnFixture(t, true)
	c.signIn(t, c.forge, "owners-client")

	status, body := c.start(t, "https://other.example.com")

	require.Equal(t, http.StatusOK, status, "%v", body)
	assert.Equal(t, "client-id", authorizeURL(t, body).Query().Get("client_id"))
}

func TestConnections_SigningInToAnotherInstanceMovesTheLink(t *testing.T) {
	t.Parallel()

	c := newPublicConnFixture(t)
	c.signIn(t, c.forge, "owners-client")
	old := c.linkState(t)
	other := newFakeForgejoInstance(t)

	c.signIn(t, other, "other-client")
	moved := c.linkState(t)

	t.Run("the pair is the new instance's", func(t *testing.T) {
		assert.Equal(t, other.server.URL, moved.instance)
	})
	t.Run("so are the settings", func(t *testing.T) {
		assert.Equal(t, other.server.URL, moved.settingsURL)
	})
	t.Run("and the client id", func(t *testing.T) {
		assert.Equal(t, "other-client", moved.clientID)
	})
	t.Run("nothing of the old link is sent there", func(t *testing.T) {
		for _, form := range other.received() {
			assert.NotContains(t, form.Encode(), old.refresh)
			assert.NotContains(t, form.Encode(), "owners-client")
		}
	})
}

func (c *ghConnFixture) storedPair(t *testing.T) string {
	t.Helper()

	_, token, err := c.store.OAuthToken(t.Context(), "github")
	require.NoError(t, err)

	return token.AccessToken + " " + token.RefreshToken
}

func TestGitHubConnections_SigningInAgainReplacesThePair(t *testing.T) {
	t.Parallel()

	c := newGHConnFixture(t, true)
	c.connect(t)
	builds := c.builds.Load()

	c.connect(t)

	t.Run("the new pair is stored", func(t *testing.T) {
		assert.Equal(t, pairToken(ghAccessTok, 2)+" "+pairToken(ghRefreshTok, 2), c.storedPair(t))
	})
	t.Run("as the only one", func(t *testing.T) {
		assert.Equal(t, 1, c.rows(t))
	})
	t.Run("and the sources are rebuilt", func(t *testing.T) {
		assert.Greater(t, c.builds.Load(), builds)
	})
}

func TestGitHubConnections_AFailedSignInAgainLeavesTheOldPair(t *testing.T) {
	t.Parallel()

	for name, tt := range failedAttempts() {
		// GitHub has no stored client id, and its link writes no settings.
		if name == "the client id save fails" || name == "the settings save fails" || name == "the settings can't be read" {
			continue
		}

		t.Run(name, func(t *testing.T) {
			t.Parallel()

			c := newGHConnFixture(t, true)
			c.connect(t)
			before := c.storedPair(t)
			state := url.QueryEscape(c.begin(t))
			if tt.breakStore != "" {
				_, err := c.db.ExecContext(t.Context(), tt.breakStore)
				require.NoError(t, err)
			}

			resp := c.callback(t, tt.query(state))
			defer func() { _ = resp.Body.Close() }()

			t.Run("says why", func(t *testing.T) {
				assert.Equal(t, tt.code, setupErrorOf(t, resp))
			})
			t.Run("leaves the pair", func(t *testing.T) {
				assert.Equal(t, before, c.storedPair(t))
			})
		})
	}
}
