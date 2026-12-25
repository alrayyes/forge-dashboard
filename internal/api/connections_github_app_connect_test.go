package api_test

import (
	"net/http"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const connectBody = `{"clientId":"Iv1.entered","privateKey":"ENTERED-PRIVATE-KEY"}`

func connectIdentity(appID int64) api.GitHubAppIdentity {
	id := enteredIdentity()
	id.ID = appID

	return id
}

func newConnectFixture(t *testing.T, verifier *fakeAppVerifier) hookFixture {
	t.Helper()

	creator := &fakeAppCreator{}
	runtime := &fakeAppRuntime{next: api.GitHubAppInUse{Configured: true, ID: 222}}

	srv, _, _, store := newTestServerWithSettingsStore(t, noSources, false, 0, func(d *api.Deps) {
		d.GitHubAppRuntime = runtime
		d.GitHubAppVerifier = verifier
		d.GitHubAppCreator = creator
		d.PublicOrigin = boardOrigin
	})
	cookie, _, _ := registerViaRealCeremony(t, srv)

	return hookFixture{saveFixture{srv: srv.URL, cookie: cookie, store: store}, creator}
}

func TestGitHubApp_Put_ClientIDAndKeyAloneReadTheAppIDAndSetTheWebhook(t *testing.T) {
	t.Parallel()

	f := newConnectFixture(t, &fakeAppVerifier{identity: connectIdentity(222)})

	change := f.put(t, connectBody)

	require.NotNil(t, change.Status.App)
	assert.EqualValues(t, 222, change.Status.App.AppID)
	assert.Equal(t, "entered-app", change.Status.App.Slug)
	assert.Equal(t, "set", change.Status.App.Webhook)

	saved, found, err := f.store.GitHubApp(t.Context())
	require.NoError(t, err)
	require.True(t, found)
	assert.EqualValues(t, 222, saved.ID)
	assert.Empty(t, saved.ClientSecret)
	require.Len(t, f.creator.hookCalls(), 1)
	assert.NotEmpty(t, saved.WebhookSecret)
	assert.Equal(t, f.creator.hookCalls()[0].secretSet, saved.WebhookSecret)
}

func TestGitHubApp_Put_ClientIDAndKeyAloneNeverAnswerTheWebhookSecret(t *testing.T) {
	t.Parallel()

	f := newConnectFixture(t, &fakeAppVerifier{identity: connectIdentity(222)})

	resp := doJSON(t, http.MethodPut, f.srv+appURL, connectBody, f.cookie)
	defer func() { _ = resp.Body.Close() }()
	require.Equal(t, http.StatusOK, resp.StatusCode)

	raw := readAll(t, resp)
	require.Len(t, f.creator.hookCalls(), 1)
	assert.NotContains(t, raw, f.creator.hookCalls()[0].secretSet)
	assert.NotContains(t, raw, "ENTERED-PRIVATE-KEY")
}

func TestGitHubApp_Put_ClientIDAndKeyWithWebhookFalseLeaveGitHubAlone(t *testing.T) {
	t.Parallel()

	f := newConnectFixture(t, &fakeAppVerifier{identity: connectIdentity(222)})

	f.put(t, `{"clientId":"Iv1.entered","privateKey":"k","webhook":false}`)

	assert.Empty(t, f.creator.hookCalls())
}

func TestGitHubApp_Put_ClientIDAndKeyKeepTheSameAppsClientSecret(t *testing.T) {
	t.Parallel()

	f := newConnectFixture(t, &fakeAppVerifier{identity: connectIdentity(222)})
	require.NoError(t, f.store.SaveGitHubApp(t.Context(), settings.GitHubApp{ID: 222, ClientID: "Iv1.entered", ClientSecret: "OLD-SECRET", PrivateKeyPEM: "old"}))

	f.put(t, connectBody)

	saved, _, err := f.store.GitHubApp(t.Context())
	require.NoError(t, err)
	assert.Equal(t, "OLD-SECRET", saved.ClientSecret)
}

func TestGitHubApp_Put_ClientIDAndKeyDropAnotherAppsClientSecret(t *testing.T) {
	t.Parallel()

	f := newConnectFixture(t, &fakeAppVerifier{identity: connectIdentity(222)})
	require.NoError(t, f.store.SaveGitHubApp(t.Context(), settings.GitHubApp{ID: 111, ClientID: "Iv1.old", ClientSecret: "OLD-SECRET", PrivateKeyPEM: "old"}))

	f.put(t, connectBody)

	saved, _, err := f.store.GitHubApp(t.Context())
	require.NoError(t, err)
	assert.Empty(t, saved.ClientSecret)
}

func TestGitHubApp_Put_ClientIDAndKeyRefusals(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name     string
		body     string
		verifier *fakeAppVerifier
		status   int
		field    string
		mentions string
	}{
		{
			"a key GitHub refuses", connectBody,
			&fakeAppVerifier{err: api.ErrGitHubAppKeyRejected}, http.StatusBadRequest, "privateKey", "clientId",
		},
		{
			"a client ID that is not the app's", `{"clientId":"222","privateKey":"k"}`,
			&fakeAppVerifier{identity: connectIdentity(222)}, http.StatusBadRequest, "clientId", "clientId",
		},
		{
			"an answer with no App ID", connectBody,
			&fakeAppVerifier{identity: connectIdentity(0)}, http.StatusBadGateway, "", "nothing was saved",
		},
		{
			"neither field", `{}`,
			&fakeAppVerifier{identity: connectIdentity(222)}, http.StatusBadRequest, "clientId", "privateKey",
		},
		{
			"a blank client secret", `{"clientId":"Iv1.entered","clientSecret":"","privateKey":"k"}`,
			&fakeAppVerifier{identity: connectIdentity(222)}, http.StatusBadRequest, "clientSecret", "clientSecret",
		},
		{
			"an App ID of zero", `{"appId":0,"clientId":"Iv1.entered","privateKey":"k"}`,
			&fakeAppVerifier{identity: connectIdentity(222)}, http.StatusBadRequest, "appId", "appId",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			f := newConnectFixture(t, tc.verifier)

			resp := doJSON(t, http.MethodPut, f.srv+appURL, tc.body, f.cookie)
			defer func() { _ = resp.Body.Close() }()
			require.Equal(t, tc.status, resp.StatusCode)

			var body struct {
				Error string `json:"error"`
				Field string `json:"field"`
			}
			require.NoError(t, readJSON(resp, &body))
			assert.Equal(t, tc.field, body.Field)
			assert.Contains(t, body.Error, tc.mentions)

			_, found, err := f.store.GitHubApp(t.Context())
			require.NoError(t, err)
			assert.False(t, found)
		})
	}
}
