package api_test

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/api"
	authpkg "github.com/alrayyes/forge-dashboard/internal/auth"
	"github.com/alrayyes/forge-dashboard/internal/oauth"
	settingspkg "github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// storeRuntime is the running board's App: it reads the saved one and switches
// sign-ins to it, as the real runtime does.
type storeRuntime struct {
	store  *settingspkg.Store
	github *oauth.GitHub

	mu   sync.Mutex
	cur  api.GitHubAppInUse
	fail error
	// unreadable is a saved App that couldn't be opened when last read.
	unreadable bool
}

func (r *storeRuntime) Current() api.GitHubAppInUse {
	r.mu.Lock()
	defer r.mu.Unlock()

	return r.cur
}

func (r *storeRuntime) Apply(ctx context.Context) (api.GitHubAppApplied, error) {
	if r.fail != nil {
		return api.GitHubAppApplied{}, r.fail
	}
	app, found, err := r.store.GitHubApp(ctx)
	if err != nil || !found {
		return api.GitHubAppApplied{}, fmt.Errorf("read the saved app: %w", err)
	}
	// As the real runtime does: what an unreadable App granted goes.
	if r.unreadable {
		if err := r.store.ForgetGitHubAppGrants(ctx, app.ID); err != nil {
			return api.GitHubAppApplied{}, fmt.Errorf("forget the old grants: %w", err)
		}
		r.unreadable = false
	}
	r.github.Reconfigure(app.ClientID, app.ClientSecret)

	r.mu.Lock()
	defer r.mu.Unlock()
	r.cur = api.GitHubAppInUse{Configured: true, ID: app.ID, ClientID: app.ClientID, Slug: app.Slug}

	return api.GitHubAppApplied{}, nil
}

func (r *storeRuntime) Remove(ctx context.Context) (api.GitHubAppApplied, error) {
	if err := r.store.DeleteGitHubApp(ctx); err != nil {
		return api.GitHubAppApplied{}, fmt.Errorf("delete the saved app: %w", err)
	}

	return api.GitHubAppApplied{}, nil
}

type githubHoldBoard struct {
	*holdBoard
	gh       *fakeGitHubHost
	creator  *fakeAppCreator
	verifier *fakeAppVerifier
	runtime  *storeRuntime
}

func newGitHubHoldBoard(t *testing.T) *githubHoldBoard {
	t.Helper()

	g := &githubHoldBoard{
		gh: newFakeGitHubHost(t),
		creator: &fakeAppCreator{app: api.CreatedGitHubApp{ //nolint:gosec // fake values the tests look for
			ID: 333, ClientID: "Iv1.made", Slug: "made-app", Name: "Made app", Owner: "octo",
			ClientSecret: "MADE-CLIENT-SECRET", PrivateKeyPEM: "MADE-PRIVATE-KEY",
		}},
		verifier: &fakeAppVerifier{identity: enteredIdentity()},
	}
	g.holdBoard = newHoldBoard(t, func(d *api.Deps) {
		d.GitHubOAuth = oauth.NewGitHubAt(t.Context(), "", "", ghConnRedirect, d.SettingsStore,
			oauth.GitHubURLs{Web: g.gh.server.URL, API: g.gh.server.URL})
		g.runtime = &storeRuntime{store: d.SettingsStore, github: d.GitHubOAuth}
		d.GitHubAppRuntime = g.runtime
		d.GitHubAppCreator = g.creator
		d.GitHubAppVerifier = g.verifier
		d.PublicOrigin = boardOrigin
		d.SetupDialAllow = func(net.IP) bool { return true }
	})

	return g
}

func (g *githubHoldBoard) take(t *testing.T) *http.Cookie {
	t.Helper()

	resp, body := g.send(t, http.MethodPost, "/api/v1/auth/setup-hold", `{"forge":"github"}`)
	require.Equal(t, http.StatusOK, resp.StatusCode, body)

	return holdCookie(t, resp)
}

func (g *githubHoldBoard) release(t *testing.T, hold *http.Cookie) {
	t.Helper()

	resp, body := g.send(t, http.MethodDelete, "/api/v1/auth/setup-hold", "", hold)
	require.Equal(t, http.StatusNoContent, resp.StatusCode, body)
}

func (g *githubHoldBoard) startManifest(t *testing.T, hold *http.Cookie) string {
	t.Helper()

	resp, body := g.send(t, http.MethodPost, manifestURL, `{"webhook":false}`, hold)
	require.Equal(t, http.StatusOK, resp.StatusCode, body)
	var got startedManifest
	require.NoError(t, json.Unmarshal([]byte(body), &got))

	return stateOf(t, got.PostURL)
}

// saveBodyWithHook is saveBody asking for a webhook.
var saveBodyWithHook = strings.TrimSuffix(saveBody, "}") + `,"webhook":true}`

// enterOrCreate gives the hold an App that asked for a webhook.
var enterOrCreate = map[string]func(*testing.T, *githubHoldBoard, *http.Cookie){
	"entered": func(t *testing.T, g *githubHoldBoard, hold *http.Cookie) {
		t.Helper()

		resp, body := g.send(t, http.MethodPut, "/api/v1/connections/github/app", saveBodyWithHook, hold)
		require.Equal(t, http.StatusOK, resp.StatusCode, body)
	},
	"created": func(t *testing.T, g *githubHoldBoard, hold *http.Cookie) {
		t.Helper()

		resp, body := g.send(t, http.MethodPost, manifestURL, `{"webhook":true}`, hold)
		require.Equal(t, http.StatusOK, resp.StatusCode, body)
		var got startedManifest
		require.NoError(t, json.Unmarshal([]byte(body), &got))
		require.Equal(t, http.StatusSeeOther, g.created(t, stateOf(t, got.PostURL), hold).StatusCode)
	},
}

func (g *githubHoldBoard) webhookRows(t *testing.T) int {
	t.Helper()

	var n int
	require.NoError(t, g.db.QueryRowContext(t.Context(),
		`SELECT COUNT(*) FROM settings WHERE webhook_token != '' OR webhook_secret != ''`).Scan(&n))

	return n
}

func TestSetupHoldGitHub_NoWebhookUntilTheBoardIsClaimed(t *testing.T) {
	t.Parallel()
	for name, give := range enterOrCreate {
		for end, stop := range map[string]func(*testing.T, *githubHoldBoard, *http.Cookie){
			"released": func(t *testing.T, g *githubHoldBoard, hold *http.Cookie) { t.Helper(); g.release(t, hold) },
			"lapsed":   func(t *testing.T, g *githubHoldBoard, _ *http.Cookie) { t.Helper(); g.lapse(t) },
		} {
			t.Run(name+" then "+end, func(t *testing.T) {
				t.Parallel()
				g := newGitHubHoldBoard(t)
				hold := g.take(t)

				give(t, g, hold)
				stop(t, g, hold)

				assert.Empty(t, g.creator.hookCalls())
				assert.Zero(t, g.webhookRows(t))
			})
		}
	}
}

func TestSetupHoldGitHub_TheWebhookIsSetOnceTheBoardIsClaimed(t *testing.T) {
	t.Parallel()
	for name, give := range enterOrCreate {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			g := newGitHubHoldBoard(t)
			hold := g.take(t)
			give(t, g, hold)

			resp := g.finish(t, goodCode(g.signIn(t, hold)), hold)

			assert.Equal(t, "/setup", resp.Header.Get("Location"))
			require.Len(t, g.creator.hookCalls(), 1)
			app, found := g.savedApp(t)
			require.True(t, found)
			assert.NotEmpty(t, app.WebhookSecret)
		})
	}
}

func TestSetupHoldGitHub_AWebhookGitHubRefusesStillLeavesTheBoardClaimed(t *testing.T) {
	t.Parallel()
	g := newGitHubHoldBoard(t)
	g.creator.hookErr = errors.New("refused")
	hold := g.take(t)
	enterOrCreate["entered"](t, g, hold)

	resp := g.finish(t, goodCode(g.signIn(t, hold)), hold)

	assert.Equal(t, "/setup?webhook=not_set", resp.Header.Get("Location"))
	assert.True(t, g.owned(t))
}

// The manifest goes through the visitor's browser, so it names no address the
// board takes deliveries on.
func TestSetupHoldGitHub_TheManifestNamesNoWebhookAddressOfTheBoards(t *testing.T) {
	t.Parallel()
	g := newGitHubHoldBoard(t)
	hold := g.take(t)

	_, body := g.send(t, http.MethodPost, manifestURL, `{"webhook":true}`, hold)

	assert.Contains(t, body, boardOrigin+"/api/webhooks/github/pending")
	assert.Zero(t, g.webhookRows(t))
}

func (g *githubHoldBoard) breakSavedApp(t *testing.T) {
	t.Helper()

	_, err := g.db.ExecContext(t.Context(), `UPDATE github_app SET client_secret = 'unreadable'`)
	require.NoError(t, err)
	// What a server that started on it would hold.
	g.runtime.unreadable, g.runtime.cur = true, api.GitHubAppInUse{}
	g.runtime.github.Reconfigure("", "")
}

// A reset board keeps the last owner's link, which is no way in once its App
// can't be read.
func TestSetupHoldGitHub_AResetBoardsUnreadableAppIsReplaced(t *testing.T) {
	t.Parallel()
	g := newGitHubHoldBoard(t)
	first := g.take(t)
	g.enter(t, first)
	g.finish(t, goodCode(g.signIn(t, first)), first)
	require.True(t, g.owned(t))
	_, err := g.db.ExecContext(t.Context(), `DELETE FROM users`)
	require.NoError(t, err)
	g.breakSavedApp(t)
	hold := g.take(t)

	enterOrCreate["created"](t, g, hold)
	g.finish(t, goodCode(g.signIn(t, hold)), hold)

	assert.True(t, g.owned(t))
	app, found := g.savedApp(t)
	require.True(t, found)
	assert.Equal(t, int64(333), app.ID)
}

func TestSetupHoldGitHub_AnAppIsEnteredWithoutItsAppID(t *testing.T) {
	t.Parallel()
	g := newGitHubHoldBoard(t)
	g.verifier.identity.ID = 222
	hold := g.take(t)

	resp, body := g.send(t, http.MethodPut, "/api/v1/connections/github/app",
		`{"clientId":"Iv1.entered","clientSecret":"S","privateKey":"K"}`, hold)
	require.Equal(t, http.StatusOK, resp.StatusCode, body)
	g.finish(t, goodCode(g.signIn(t, hold)), hold)

	app, found := g.savedApp(t)
	require.True(t, found)
	assert.Equal(t, int64(222), app.ID)
	// Without an App ID a webhook is wanted unless refused.
	assert.True(t, app.WebhookRequested)
	assert.Len(t, g.creator.hookCalls(), 1)
}

// The holder is here to sign in, which takes the client secret.
func TestSetupHoldGitHub_AnAppWithoutItsClientSecretIsRefused(t *testing.T) {
	t.Parallel()
	g := newGitHubHoldBoard(t)
	hold := g.take(t)

	resp, body := g.send(t, http.MethodPut, "/api/v1/connections/github/app",
		`{"clientId":"Iv1.entered","privateKey":"K"}`, hold)

	assert.Equal(t, http.StatusBadRequest, resp.StatusCode, body)
	assert.Contains(t, body, `"field":"clientSecret"`)
	assert.Zero(t, g.verifier.callCount())
}

// An App saved under another key can't be used, so the holder can give one.
func TestSetupHoldGitHub_AnAppThatCannotBeReadIsReplaced(t *testing.T) {
	t.Parallel()
	for name, give := range enterOrCreate {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			g := newGitHubHoldBoard(t)
			require.NoError(t, g.settings.SaveGitHubApp(t.Context(), settingspkg.GitHubApp{
				ID: 99, ClientID: "Iv1.before", Slug: "before-app", ClientSecret: "s", PrivateKeyPEM: "k",
			}))
			g.breakSavedApp(t)
			hold := g.take(t)

			give(t, g, hold)
			g.finish(t, goodCode(g.signIn(t, hold)), hold)

			assert.True(t, g.owned(t))
			app, found := g.savedApp(t)
			require.True(t, found)
			assert.NotEqual(t, int64(99), app.ID)
		})
	}
}

func (g *githubHoldBoard) created(t *testing.T, state string, cookies ...*http.Cookie) codeReply {
	t.Helper()

	resp, _ := g.send(t, http.MethodGet, createdURL+"?code=made&state="+url.QueryEscape(state), "", cookies...)

	return resp
}

func (g *githubHoldBoard) enter(t *testing.T, hold *http.Cookie) {
	t.Helper()

	resp, body := g.send(t, http.MethodPut, "/api/v1/connections/github/app", saveBody, hold)
	require.Equal(t, http.StatusOK, resp.StatusCode, body)
}

// signIn starts the sign-in and returns its state.
func (g *githubHoldBoard) signIn(t *testing.T, hold *http.Cookie) string {
	t.Helper()

	resp, body := g.send(t, http.MethodPost, "/api/v1/connections/github", "", hold)
	require.Equal(t, http.StatusOK, resp.StatusCode, body)
	var out struct {
		AuthorizeURL string `json:"authorizeUrl"`
	}
	require.NoError(t, json.Unmarshal([]byte(body), &out))
	u, err := url.Parse(out.AuthorizeURL)
	require.NoError(t, err)
	g.gh.mu.Lock()
	g.gh.challenge = u.Query().Get("code_challenge")
	g.gh.mu.Unlock()

	return u.Query().Get("state")
}

func (g *githubHoldBoard) finish(t *testing.T, query string, cookies ...*http.Cookie) codeReply {
	t.Helper()

	resp, _ := g.send(t, http.MethodGet, "/api/v1/connections/github/callback?"+query, "", cookies...)

	return resp
}

func (g *githubHoldBoard) savedApp(t *testing.T) (settingspkg.GitHubApp, bool) {
	t.Helper()

	app, found, err := g.settings.GitHubApp(t.Context())
	require.NoError(t, err)

	return app, found
}

func TestSetupHoldGitHub_StartHoldsSetup(t *testing.T) {
	t.Parallel()
	g := newGitHubHoldBoard(t)

	hold := g.take(t)

	_, status := g.send(t, http.MethodGet, "/api/v1/auth/registration-status", "", hold)
	assert.Contains(t, status, `"holding":"github"`)
}

func TestSetupHoldGitHub_LimitsHowOftenOneAddressStartsOne(t *testing.T) {
	t.Parallel()
	g := newGitHubHoldBoard(t)
	for range api.SetupHoldTries {
		g.release(t, g.take(t))
	}

	refused, body := g.send(t, http.MethodPost, "/api/v1/auth/setup-hold", `{"forge":"github"}`)

	assert.Equal(t, http.StatusTooManyRequests, refused.StatusCode, body)
	assert.NotEmpty(t, refused.Header.Get("Retry-After"))
}

func TestSetupHoldGitHub_CreatedAppIsKeptAsideUntilTheSignIn(t *testing.T) {
	t.Parallel()
	g := newGitHubHoldBoard(t)
	hold := g.take(t)

	resp := g.created(t, g.startManifest(t, hold), hold)

	require.Equal(t, http.StatusSeeOther, resp.StatusCode)
	assert.Equal(t, "/setup", resp.Header.Get("Location"))
	_, found := g.savedApp(t)
	assert.False(t, found)
	_, app := g.send(t, http.MethodGet, "/api/v1/connections/github/app", "", hold)
	assert.Contains(t, app, `"slug":"made-app"`)
	assert.NotContains(t, app, "MADE-CLIENT-SECRET")
	assert.NotContains(t, app, "MADE-PRIVATE-KEY")
	_, view := g.send(t, http.MethodGet, "/api/v1/setup", "", hold)
	assert.Contains(t, view, `"configured":true`)
}

func TestSetupHoldGitHub_SignInMakesItsAccountTheOwner(t *testing.T) {
	t.Parallel()
	g := newGitHubHoldBoard(t)
	hold := g.take(t)
	g.enter(t, hold)

	resp := g.finish(t, goodCode(g.signIn(t, hold)), hold)

	require.True(t, g.owned(t))
	session := sessionCookieOf(t, resp)
	app, found := g.savedApp(t)
	require.True(t, found)
	assert.Equal(t, int64(222), app.ID)
	_, view := g.send(t, http.MethodGet, "/api/v1/setup", "", session)
	assert.Contains(t, view, "octocat")
	assert.Contains(t, view, "acme-org")
	_, status := g.send(t, http.MethodGet, "/api/v1/auth/registration-status", "")
	assert.Contains(t, status, `"open":false`)
	enabled, err := g.settings.SignInEnabled(t.Context(), "github")
	require.NoError(t, err)
	assert.True(t, enabled)
}

func TestSetupHoldGitHub_CancelledLeavesTheBoardUnowned(t *testing.T) {
	t.Parallel()
	g := newGitHubHoldBoard(t)
	hold := g.take(t)
	g.enter(t, hold)

	resp := g.finish(t, "error=access_denied&state="+g.signIn(t, hold), hold)

	assert.Equal(t, "/setup?error=access_denied", resp.Header.Get("Location"))
	assert.False(t, g.owned(t))
	_, found := g.savedApp(t)
	assert.False(t, found)
	g.signIn(t, hold)
}

func TestSetupHoldGitHub_WhatWasEnteredGoesWithTheHold(t *testing.T) {
	t.Parallel()
	for name, end := range map[string]func(*testing.T, *githubHoldBoard, *http.Cookie){
		"released": func(t *testing.T, g *githubHoldBoard, hold *http.Cookie) { t.Helper(); g.release(t, hold) },
		"lapsed":   func(t *testing.T, g *githubHoldBoard, _ *http.Cookie) { t.Helper(); g.lapse(t) },
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			g := newGitHubHoldBoard(t)
			hold := g.take(t)
			g.enter(t, hold)
			attempt := g.signIn(t, hold)
			end(t, g, hold)

			g.finish(t, goodCode(attempt), hold)
			next := g.take(t)
			g.finish(t, goodCode(attempt), next)

			assert.False(t, g.owned(t))
			_, found := g.savedApp(t)
			assert.False(t, found)
			_, view := g.send(t, http.MethodGet, "/api/v1/setup", "", next)
			assert.Contains(t, view, `"configured":false`)
		})
	}
}

func TestSetupHoldGitHub_AppCreationBelongsToItsHold(t *testing.T) {
	t.Parallel()
	g := newGitHubHoldBoard(t)
	first := g.take(t)
	state := g.startManifest(t, first)
	g.release(t, first)
	next := g.take(t)

	for _, cookies := range [][]*http.Cookie{{next}, {first}, nil} {
		g.created(t, state, cookies...)
	}

	assert.Empty(t, g.creator.convertCalls())
}

func TestSetupHoldGitHub_HoldsNoSecondApp(t *testing.T) {
	t.Parallel()
	g := newGitHubHoldBoard(t)
	hold := g.take(t)
	state := g.startManifest(t, hold)
	g.enter(t, hold)

	put, putBody := g.send(t, http.MethodPut, "/api/v1/connections/github/app", saveBody, hold)
	start, startBody := g.send(t, http.MethodPost, manifestURL, `{"webhook":false}`, hold)
	g.created(t, state, hold)
	remove, removeBody := g.send(t, http.MethodDelete, "/api/v1/connections/github/app", "", hold)

	assert.Equal(t, http.StatusConflict, put.StatusCode, putBody)
	assert.Equal(t, http.StatusConflict, start.StatusCode, startBody)
	assert.Equal(t, http.StatusUnauthorized, remove.StatusCode, removeBody)
	_, app := g.send(t, http.MethodGet, "/api/v1/connections/github/app", "", hold)
	assert.Contains(t, app, `"slug":"entered-app"`)
}

func TestSetupHoldGitHub_AnAppSavedBeforeIsUsedAndKept(t *testing.T) {
	t.Parallel()
	g := newGitHubHoldBoard(t)
	require.NoError(t, g.settings.SaveGitHubApp(t.Context(), settingspkg.GitHubApp{
		ID: 99, ClientID: "Iv1.before", Slug: "before-app", ClientSecret: "s", PrivateKeyPEM: "k",
	}))
	hold := g.take(t)

	put, putBody := g.send(t, http.MethodPut, "/api/v1/connections/github/app", saveBody, hold)
	start, startBody := g.send(t, http.MethodPost, manifestURL, `{"webhook":false}`, hold)
	g.release(t, hold)

	assert.Equal(t, http.StatusConflict, put.StatusCode, putBody)
	assert.Equal(t, http.StatusConflict, start.StatusCode, startBody)
	app, found := g.savedApp(t)
	require.True(t, found)
	assert.Equal(t, int64(99), app.ID)
}

func TestSetupHoldGitHub_FailedClaimLeavesNoOwnerAndNoApp(t *testing.T) {
	t.Parallel()
	g := newGitHubHoldBoard(t)
	hold := g.take(t)
	g.enter(t, hold)
	g.runtime.fail = errors.New("no switch")

	resp := g.finish(t, goodCode(g.signIn(t, hold)), hold)

	assert.Contains(t, resp.Header.Get("Location"), "/setup?error=")
	assert.False(t, g.owned(t))
	_, found := g.savedApp(t)
	assert.False(t, found)
	g.signIn(t, hold)
}

// A board reset to no owner still has its App: the holder signs in with it.
func TestSetupHoldGitHub_ResetBoardSignsInWithItsApp(t *testing.T) {
	t.Parallel()
	g := newGitHubHoldBoard(t)
	require.NoError(t, g.settings.SaveGitHubApp(t.Context(), settingspkg.GitHubApp{
		ID: 99, ClientID: "Iv1.before", Slug: "before-app", ClientSecret: "s", PrivateKeyPEM: "k",
	}))
	_, err := g.runtime.Apply(t.Context())
	require.NoError(t, err)
	hold := g.take(t)

	g.finish(t, goodCode(g.signIn(t, hold)), hold)

	assert.True(t, g.owned(t))
	app, found := g.savedApp(t)
	require.True(t, found)
	assert.Equal(t, int64(99), app.ID)
}

// A cookie that names no hold reaches nothing.
func TestSetupHoldGitHub_OnlyItsOwnBrowserReachesTheApp(t *testing.T) {
	t.Parallel()
	g := newGitHubHoldBoard(t)
	g.take(t)

	resp, body := g.send(t, http.MethodPut, "/api/v1/connections/github/app", saveBody,
		&http.Cookie{Name: authpkg.HoldCookieName, Value: "guess", Secure: true, HttpOnly: true, SameSite: http.SameSiteLaxMode})

	assert.Equal(t, http.StatusUnauthorized, resp.StatusCode, body)
	assert.Zero(t, g.verifier.callCount())
}
