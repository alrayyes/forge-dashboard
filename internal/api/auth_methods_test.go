package api_test

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/api"
	settingspkg "github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"golang.org/x/oauth2"
)

func getMethods(t *testing.T, baseURL string) (http.Header, string) {
	t.Helper()

	resp, err := testClient(t).Get(baseURL + "/api/v1/auth/methods")
	require.NoError(t, err)
	defer func() { _ = resp.Body.Close() }()
	raw, err := io.ReadAll(resp.Body)
	require.NoError(t, err)

	require.Equal(t, http.StatusOK, resp.StatusCode)

	return resp.Header, string(raw)
}

func optedInEverywhere(d *api.Deps) {
	d.SignInOptIn = func(context.Context, string) bool { return true }
}

func linkForge(t *testing.T, store *settingspkg.Store, forge string, id int64) {
	t.Helper()

	tok := &oauth2.Token{AccessToken: "a", RefreshToken: "r", Expiry: time.Now().Add(time.Hour)}
	require.NoError(t, store.SaveOAuthAccount(t.Context(), forge, "https://"+forge+".example", id, tok))
}

func TestAuthMethods_FreshInstance_OffersRegistrationOnly(t *testing.T) {
	t.Parallel()
	srv := newTestServer(t)

	_, body := getMethods(t, srv.URL)

	assert.JSONEq(t, `{"passkey":false,"registrationOpen":true,"oauth":[]}`, body)
}

func TestAuthMethods_IsNeverCached(t *testing.T) {
	t.Parallel()
	srv := newTestServer(t)

	header, _ := getMethods(t, srv.URL)

	assert.Equal(t, "no-store", header.Get("Cache-Control"))
}

func TestAuthMethods_AfterARegistration_ReportsThePasskey(t *testing.T) {
	t.Parallel()
	srv := newTestServer(t)
	registerViaRealCeremony(t, srv)

	_, body := getMethods(t, srv.URL)

	assert.JSONEq(t, `{"passkey":true,"registrationOpen":false,"oauth":[]}`, body)
}

func TestAuthMethods_LinkedButNoOptInStorageYet_ListsNoForge(t *testing.T) {
	t.Parallel()
	srv, _, _, store := newTestServerWithSettingsStore(t, noSources, false, 0)
	registerViaRealCeremony(t, srv)
	linkForge(t, store, "github", 42)

	_, body := getMethods(t, srv.URL)

	assert.JSONEq(t, `{"passkey":true,"registrationOpen":false,"oauth":[]}`, body)
}

func TestAuthMethods_LinkedAndOptedIn_ListsTheForgeWithItsLabelAndIcon(t *testing.T) {
	t.Parallel()
	srv, _, _, store := newTestServerWithSettingsStore(t, noSources, false, 0, optedInEverywhere)
	registerViaRealCeremony(t, srv)
	linkForge(t, store, "github", 42)
	linkForge(t, store, "forgejo", 7)

	_, body := getMethods(t, srv.URL)

	assert.JSONEq(t, `{"passkey":true,"registrationOpen":false,"oauth":[
		{"forge":"github","label":"GitHub","icon":"github"},
		{"forge":"forgejo","label":"Forgejo","icon":"forgejo"}]}`, body)
}

func TestAuthMethods_OptedInButNeverLinked_ListsNoForge(t *testing.T) {
	t.Parallel()
	srv, _, _, store := newTestServerWithSettingsStore(t, noSources, false, 0, optedInEverywhere)
	registerViaRealCeremony(t, srv)
	linkForge(t, store, "github", 42)

	_, body := getMethods(t, srv.URL)

	assert.JSONEq(t, `{"passkey":true,"registrationOpen":false,"oauth":[
		{"forge":"github","label":"GitHub","icon":"github"}]}`, body)
}

func TestAuthMethods_LinkWithoutARecordedAccountId_ListsNoForge(t *testing.T) {
	t.Parallel()
	srv, _, _, store := newTestServerWithSettingsStore(t, noSources, false, 0, optedInEverywhere)
	registerViaRealCeremony(t, srv)
	linkForge(t, store, "github", 0)

	_, body := getMethods(t, srv.URL)

	assert.JSONEq(t, `{"passkey":true,"registrationOpen":false,"oauth":[]}`, body)
}

func TestAuthMethods_RegistrationOpen_ListsNoForgeEvenWhenLinkedAndOptedIn(t *testing.T) {
	t.Parallel()
	srv, _, _, store := newTestServerWithSettingsStore(t, noSources, false, 0, optedInEverywhere)
	linkForge(t, store, "github", 42)

	_, body := getMethods(t, srv.URL)

	assert.JSONEq(t, `{"passkey":false,"registrationOpen":true,"oauth":[]}`, body)
}

func TestAuthMethods_NeverRevealsTheLinkedAccount(t *testing.T) {
	t.Parallel()
	srv, _, _, store := newTestServerWithSettingsStore(t, noSources, false, 0, optedInEverywhere)
	registerViaRealCeremony(t, srv)
	linkForge(t, store, "forgejo", 987654)

	_, body := getMethods(t, srv.URL)

	var got struct {
		OAuth []map[string]any `json:"oauth"`
	}
	require.NoError(t, json.Unmarshal([]byte(body), &got))
	require.Len(t, got.OAuth, 1)
	assert.Len(t, got.OAuth[0], 3, "only forge, label and icon")
	assert.NotContains(t, body, "987654")
	assert.NotContains(t, body, "forgejo.example")
}

func TestAuthMethods_OnlyOneForgeOptedIn_ListsOnlyThatForge(t *testing.T) {
	t.Parallel()
	onlyGitHub := func(d *api.Deps) {
		d.SignInOptIn = func(_ context.Context, forge string) bool { return forge == "github" }
	}
	srv, _, _, store := newTestServerWithSettingsStore(t, noSources, false, 0, onlyGitHub)
	registerViaRealCeremony(t, srv)
	linkForge(t, store, "github", 42)
	linkForge(t, store, "forgejo", 7)

	_, body := getMethods(t, srv.URL)

	assert.JSONEq(t, `{"passkey":true,"registrationOpen":false,"oauth":[
		{"forge":"github","label":"GitHub","icon":"github"}]}`, body)
}
