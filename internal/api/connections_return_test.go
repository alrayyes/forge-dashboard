package api_test

import (
	"encoding/json"
	"net/http"
	"net/url"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// signInFlow is one forge's sign-in as the browser drives it.
type signInFlow struct {
	// start posts body to the start endpoint and answers what came back.
	start func(t *testing.T, body string) (int, map[string]any)
	// callback is the browser coming back from the forge with query.
	callback func(t *testing.T, query string) *http.Response
	// arm gives the fake forge the PKCE challenge of a started attempt.
	arm func(challenge string)
	// stored is how many token pairs are on file.
	stored func(t *testing.T) int
	// body is a start request that asks for returnTo, a raw JSON value, or
	// says nothing about it when empty.
	body func(returnTo string) string
}

func startWith(t *testing.T, endpoint, body string, cookie *http.Cookie) (int, map[string]any) {
	t.Helper()

	resp := doJSON(t, http.MethodPost, endpoint, body, cookie)
	defer func() { _ = resp.Body.Close() }()
	var out map[string]any
	require.NoError(t, json.NewDecoder(resp.Body).Decode(&out))

	return resp.StatusCode, out
}

func forgejoSignInFlow(t *testing.T) signInFlow {
	t.Helper()

	c := newConnFixture(t, true)

	return signInFlow{
		start: func(t *testing.T, body string) (int, map[string]any) {
			t.Helper()

			return startWith(t, c.srv.URL+"/api/v1/connections/forgejo", body, c.cookie)
		},
		callback: c.callback,
		arm: func(challenge string) {
			c.forge.mu.Lock()
			defer c.forge.mu.Unlock()
			c.forge.challenge = challenge
		},
		stored: c.storedRows,
		body: func(returnTo string) string {
			if returnTo == "" {
				return `{"instanceUrl":"` + c.forge.server.URL + `","clientId":"client-id"}`
			}

			return `{"instanceUrl":"` + c.forge.server.URL + `","clientId":"client-id","returnTo":` + returnTo + `}`
		},
	}
}

func githubSignInFlow(t *testing.T) signInFlow {
	t.Helper()

	c := newGHConnFixture(t, true)

	return signInFlow{
		start: func(t *testing.T, body string) (int, map[string]any) {
			t.Helper()

			return startWith(t, c.srv.URL+"/api/v1/connections/github", body, c.cookie)
		},
		callback: c.callback,
		arm: func(challenge string) {
			c.gh.mu.Lock()
			defer c.gh.mu.Unlock()
			c.gh.challenge = challenge
		},
		stored: c.rows,
		body: func(returnTo string) string {
			if returnTo == "" {
				return `{}`
			}

			return `{"returnTo":` + returnTo + `}`
		},
	}
}

func signInFlows() map[string]func(*testing.T) signInFlow {
	return map[string]func(*testing.T) signInFlow{"forgejo": forgejoSignInFlow, "github": githubSignInFlow}
}

// begin starts a sign-in with body and returns its state, ready for a query.
func (f signInFlow) begin(t *testing.T, body string) string {
	t.Helper()

	status, out := f.start(t, body)
	require.Equal(t, http.StatusOK, status, "%v", out)
	q := authorizeURL(t, out).Query()
	f.arm(q.Get("code_challenge"))

	return url.QueryEscape(q.Get("state"))
}

func (f signInFlow) location(t *testing.T, query string) string {
	t.Helper()

	resp := f.callback(t, query)
	defer func() { _ = resp.Body.Close() }()

	return resp.Header.Get("Location")
}

func TestSignIn_ComesBackToThePageItStartedFrom(t *testing.T) {
	t.Parallel()

	for forge, newFlow := range signInFlows() {
		settingsError := func(code string) string {
			return "/settings.html?error=" + code + "&forge=" + forge + "#connections"
		}
		accountError := func(code string) string {
			return "/account.html?error=" + code + "&forge=" + forge
		}
		cases := map[string]struct {
			returnTo, query, want string
		}{
			"account, signed in":             {`"account"`, "code=good-code", "/account.html"},
			"account, denied":                {`"account"`, "error=access_denied", accountError("access_denied")},
			"account, no code":               {`"account"`, "nothing=here", accountError("invalid_state")},
			"account, refused code":          {`"account"`, "code=bad-code", accountError("exchange_failed")},
			"nothing asked, signed in":       {"", "code=good-code", "/setup"},
			"nothing asked, denied":          {"", "error=access_denied", "/setup?error=access_denied"},
			"setup, signed in":               {`"setup"`, "code=good-code", "/setup"},
			"setup, refused code":            {`"setup"`, "code=bad-code", "/setup?error=exchange_failed"},
			"settings, signed in":            {`"settings"`, "code=good-code", "/settings.html#connections"},
			"settings, denied":               {`"settings"`, "error=access_denied", settingsError("access_denied")},
			"settings, no code":              {`"settings"`, "nothing=here", settingsError("invalid_state")},
			"settings, refused code":         {`"settings"`, "code=bad-code", settingsError("exchange_failed")},
			"the callback cannot ask for it": {"", "code=good-code&returnTo=settings", "/setup"},
			"the callback cannot move it": {
				`"settings"`, "code=good-code&returnTo=setup", "/settings.html#connections",
			},
			"the forge's error text is not passed on": {
				`"settings"`, "error=https%3A%2F%2Fevil.example", settingsError("access_denied"),
			},
		}

		for name, tt := range cases {
			t.Run(forge+"/"+name, func(t *testing.T) {
				t.Parallel()

				f := newFlow(t)
				state := f.begin(t, f.body(tt.returnTo))

				assert.Equal(t, tt.want, f.location(t, tt.query+"&state="+state))
			})
		}
	}
}

// A denied consent or a missing code reads where to go back to, and must not
// leave the state usable afterwards.
func TestSignIn_AnAbandonedAttemptCannotBeReplayed(t *testing.T) {
	t.Parallel()

	for forge, newFlow := range signInFlows() {
		for name, abandon := range map[string]string{"denied": "error=access_denied", "no code": "nothing=here"} {
			t.Run(forge+"/"+name, func(t *testing.T) {
				t.Parallel()

				f := newFlow(t)
				state := f.begin(t, f.body(`"settings"`))
				f.location(t, abandon+"&state="+state)

				replayed := f.location(t, "code=good-code&state="+state)

				t.Run("is an unknown state, so setup", func(t *testing.T) {
					assert.Equal(t, "/setup?error=invalid_state", replayed)
				})
				t.Run("stores nothing", func(t *testing.T) {
					assert.Zero(t, f.stored(t))
				})
			})
		}
	}
}

func TestSignIn_AnUnknownStateGoesToSetup(t *testing.T) {
	t.Parallel()

	for forge, newFlow := range signInFlows() {
		for name, tt := range map[string]struct{ query, code string }{
			"with a code": {"code=good-code&state=nope", "invalid_state"},
			"denied":      {"error=access_denied&state=nope", "access_denied"},
			"no state":    {"code=good-code", "invalid_state"},
		} {
			t.Run(forge+"/"+name, func(t *testing.T) {
				t.Parallel()

				f := newFlow(t)
				f.begin(t, f.body(`"settings"`))

				assert.Equal(t, "/setup?error="+tt.code, f.location(t, tt.query+"&returnTo=settings"))
			})
		}
	}
}

func TestSignInStart_RefusesAReturnTargetOutsideTheList(t *testing.T) {
	t.Parallel()

	for forge, newFlow := range signInFlows() {
		for name, returnTo := range map[string]string{
			"another site":    `"https://evil.example"`,
			"scheme relative": `"//evil.example"`,
			"a path":          `"/settings.html"`,
			"an empty string": `""`,
			"another case":    `"Settings"`,
		} {
			t.Run(forge+"/"+name, func(t *testing.T) {
				t.Parallel()

				f := newFlow(t)
				status, out := f.start(t, f.body(returnTo))

				t.Run("is a 400", func(t *testing.T) {
					assert.Equal(t, http.StatusBadRequest, status)
				})
				t.Run("naming the field", func(t *testing.T) {
					assert.Equal(t, "returnTo", out["field"])
				})
				t.Run("with nowhere to go", func(t *testing.T) {
					assert.NotContains(t, out, "authorizeUrl")
				})
			})
		}
	}
}

func TestGitHubConnectionsStart_TakesAnOptionalBody(t *testing.T) {
	t.Parallel()

	c := newGHConnFixture(t, true)

	for name, tt := range map[string]struct {
		body string
		want int
	}{
		"none":     {"", http.StatusOK},
		"empty":    {"{}", http.StatusOK},
		"not JSON": {"returnTo=settings", http.StatusBadRequest},
		"cut off":  {`{"returnTo":"settings"`, http.StatusBadRequest},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			status, _ := startWith(t, c.srv.URL+"/api/v1/connections/github", tt.body, c.cookie)

			assert.Equal(t, tt.want, status)
		})
	}
}

// A public client's attempt is started by another path than the server's.
func TestSignIn_APublicForgejoClientComesBackToSettings(t *testing.T) {
	t.Parallel()

	c := newPublicConnFixture(t)
	status, out := startWith(t, c.srv.URL+"/api/v1/connections/forgejo",
		`{"instanceUrl":"`+c.forge.server.URL+`","clientId":"owners-client","returnTo":"settings"}`, c.cookie)
	require.Equal(t, http.StatusOK, status, "%v", out)

	resp := c.callback(t, "code=good-code&state="+consent(t, c.forge, out))
	defer func() { _ = resp.Body.Close() }()

	assert.Equal(t, "/settings.html#connections", resp.Header.Get("Location"))
}

// The settings are read before the code exchange; a failure there still knows
// where the sign-in started, and uses the attempt up.
func TestSignIn_UnreadableSettingsUseTheAttemptUp(t *testing.T) {
	t.Parallel()

	c := newConnFixture(t, true)
	status, _ := putSettings(t, c.srv.URL, `{"forgejoUrl":"https://pasted.test"}`, c.cookie)
	require.Equal(t, http.StatusOK, status)
	status, out := startWith(t, c.srv.URL+"/api/v1/connections/forgejo",
		`{"instanceUrl":"`+c.forge.server.URL+`","clientId":"client-id","returnTo":"settings"}`, c.cookie)
	require.Equal(t, http.StatusOK, status, "%v", out)
	query := "code=good-code&state=" + consent(t, c.forge, out)
	exec(t, c, `UPDATE settings SET hide_dependency_dashboard = 'not-encrypted'`)

	first := c.callback(t, query)
	defer func() { _ = first.Body.Close() }()
	exec(t, c, `UPDATE settings SET hide_dependency_dashboard = 0`)
	second := c.callback(t, query)
	defer func() { _ = second.Body.Close() }()

	t.Run("back to settings", func(t *testing.T) {
		assert.Equal(t, "/settings.html?error=save_failed&forge=forgejo#connections", first.Header.Get("Location"))
	})
	t.Run("not replayable", func(t *testing.T) {
		assert.Equal(t, "/setup?error=invalid_state", second.Header.Get("Location"))
	})
}
