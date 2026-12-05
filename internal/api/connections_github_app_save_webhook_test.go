package api_test

import (
	"errors"
	"net/http"
	"strings"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const saveBodyWithWebhook = `{"appId":222,"clientId":"Iv1.entered","clientSecret":"ENTERED-CLIENT-SECRET","privateKey":"ENTERED-PRIVATE-KEY","webhook":true}`

type hookFixture struct {
	saveFixture

	creator *fakeAppCreator
}

func newHookFixture(t *testing.T, origin string) hookFixture {
	t.Helper()

	creator := &fakeAppCreator{}
	runtime := &fakeAppRuntime{next: api.GitHubAppInUse{Configured: true, Source: "saved", ID: 222}}

	srv, _, _, store := newTestServerWithSettingsStore(t, noSources, false, 0, func(d *api.Deps) {
		d.GitHubAppRuntime = runtime
		d.GitHubAppVerifier = &fakeAppVerifier{identity: enteredIdentity()}
		d.GitHubAppCreator = creator
		d.PublicOrigin = origin
	})
	cookie, _, _ := registerViaRealCeremony(t, srv)

	return hookFixture{saveFixture{srv: srv.URL, cookie: cookie, store: store}, creator}
}

func (f hookFixture) put(t *testing.T, body string) api.GitHubAppChange {
	t.Helper()

	resp := doJSON(t, http.MethodPut, f.srv+appURL, body, f.cookie)
	defer func() { _ = resp.Body.Close() }()
	require.Equal(t, http.StatusOK, resp.StatusCode)

	var change api.GitHubAppChange
	require.NoError(t, readJSON(resp, &change))

	return change
}

func TestGitHubApp_Put_WebhookPointsTheAppsWebhookAtTheBoard(t *testing.T) {
	t.Parallel()

	f := newHookFixture(t, boardOrigin)

	change := f.put(t, saveBodyWithWebhook)

	hooks := f.creator.hookCalls()
	require.Len(t, hooks, 1)
	assert.EqualValues(t, 222, hooks[0].appID)
	assert.Equal(t, "ENTERED-PRIVATE-KEY", hooks[0].key)
	assert.True(t, strings.HasPrefix(hooks[0].url, boardOrigin+"/api/webhooks/github/"), hooks[0].url)
	assert.NotEmpty(t, hooks[0].secretSet)
	require.NotNil(t, change.Status.App)
	assert.Equal(t, "set", change.Status.App.Webhook)
}

func TestGitHubApp_Put_WebhookStoresTheSecretItSent(t *testing.T) {
	t.Parallel()

	f := newHookFixture(t, boardOrigin)

	f.put(t, saveBodyWithWebhook)

	saved, _, err := f.store.GitHubApp(t.Context())
	require.NoError(t, err)
	assert.Equal(t, f.creator.hookCalls()[0].secretSet, saved.WebhookSecret)
}

func TestGitHubApp_Put_AFailedWebhookLeavesTheAppSavedAndNotSet(t *testing.T) {
	t.Parallel()

	f := newHookFixture(t, boardOrigin)
	f.creator.hookErr = errors.New("github said no")

	change := f.put(t, saveBodyWithWebhook)

	require.NotNil(t, change.Status.App)
	assert.Equal(t, "not_set", change.Status.App.Webhook)
	assert.EqualValues(t, 222, change.Status.App.AppID)
}

func TestGitHubApp_Put_ARepeatAfterAFailureSetsTheWebhook(t *testing.T) {
	t.Parallel()

	f := newHookFixture(t, boardOrigin)
	f.creator.hookErr = errors.New("github said no")
	f.put(t, saveBodyWithWebhook)
	f.creator.hookErr = nil

	change := f.put(t, saveBodyWithWebhook)

	require.NotNil(t, change.Status.App)
	assert.Equal(t, "set", change.Status.App.Webhook)
}

func TestGitHubApp_Put_WithoutTheBoxNothingIsSentToGitHub(t *testing.T) {
	t.Parallel()

	f := newHookFixture(t, boardOrigin)

	change := f.put(t, saveBody)

	assert.Empty(t, f.creator.hookCalls())
	require.NotNil(t, change.Status.App)
	assert.Equal(t, "unmanaged", change.Status.App.Webhook)
}

func TestGitHubApp_Put_ANonPublicAddressSendsNothingAndReportsNotSet(t *testing.T) {
	t.Parallel()

	f := newHookFixture(t, "http://localhost:8080")

	change := f.put(t, saveBodyWithWebhook)

	assert.Empty(t, f.creator.hookCalls())
	require.NotNil(t, change.Status.App)
	assert.Equal(t, "not_set", change.Status.App.Webhook)
}

func TestGitHubApp_Put_SavingAgainWithoutTheBoxKeepsTheWebhook(t *testing.T) {
	t.Parallel()

	f := newHookFixture(t, boardOrigin)
	f.put(t, saveBodyWithWebhook)

	change := f.put(t, saveBody)

	require.Len(t, f.creator.hookCalls(), 1)
	require.NotNil(t, change.Status.App)
	assert.Equal(t, "set", change.Status.App.Webhook)
}

func TestGitHubApp_Put_AnotherAppDoesNotInheritTheWebhook(t *testing.T) {
	t.Parallel()

	f := newHookFixture(t, boardOrigin)
	other := savedApp()
	other.ID = 999
	other.WebhookRequested = true
	other.WebhookSecret = "OTHER-APPS-SECRET"
	require.NoError(t, f.store.SaveGitHubApp(t.Context(), other))

	change := f.put(t, saveBody)

	require.NotNil(t, change.Status.App)
	assert.Equal(t, "unmanaged", change.Status.App.Webhook)
}
