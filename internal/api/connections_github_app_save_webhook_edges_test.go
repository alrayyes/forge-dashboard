package api_test

import (
	"net/http"
	"strings"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestGitHubApp_Put_ATrailingSlashOnTheBoardAddressDoesNotDoubleInTheHookURL(t *testing.T) {
	t.Parallel()

	f := newHookFixture(t, boardOrigin+"/")

	f.put(t, saveBodyWithWebhook)

	hooks := f.creator.hookCalls()
	require.Len(t, hooks, 1)
	assert.True(t, strings.HasPrefix(hooks[0].url, boardOrigin+"/api/webhooks/github/"), hooks[0].url)
}

func TestGitHubApp_Put_WithNoAppCreatorTheWebhookReadsNotSet(t *testing.T) {
	t.Parallel()

	srv, _, _, store := newTestServerWithSettingsStore(t, noSources, false, 0, func(d *api.Deps) {
		d.GitHubAppRuntime = &fakeAppRuntime{next: api.GitHubAppInUse{Configured: true, Source: "saved", ID: 222}}
		d.GitHubAppVerifier = &fakeAppVerifier{identity: enteredIdentity()}
		d.PublicOrigin = boardOrigin
	})
	cookie, _, _ := registerViaRealCeremony(t, srv)
	f := hookFixture{saveFixture{srv: srv.URL, cookie: cookie, store: store}, nil}

	change := f.put(t, saveBodyWithWebhook)

	require.NotNil(t, change.Status.App)
	assert.Equal(t, "not_set", change.Status.App.Webhook)
}

func TestGitHubApp_Put_WhenTheBoardCredentialsCannotBeStoredNothingIsSentToGitHub(t *testing.T) {
	t.Parallel()

	creator := &fakeAppCreator{}
	srv, _, _, store, db, _ := newTestServerWithDatabase(t, noSources, false, 0, func(d *api.Deps) {
		d.GitHubAppRuntime = &fakeAppRuntime{next: api.GitHubAppInUse{Configured: true, Source: "saved", ID: 222}}
		d.GitHubAppVerifier = &fakeAppVerifier{identity: enteredIdentity()}
		d.GitHubAppCreator = creator
		d.PublicOrigin = boardOrigin
	})
	cookie, _, _ := registerViaRealCeremony(t, srv)
	f := hookFixture{saveFixture{srv: srv.URL, cookie: cookie, store: store}, creator}

	for _, event := range []string{"INSERT", "UPDATE"} {
		_, err := db.ExecContext(t.Context(), `CREATE TRIGGER refuse_webhook_`+event+` BEFORE `+event+
			` ON settings WHEN NEW.webhook_token <> '' BEGIN SELECT RAISE(ABORT, 'refused'); END`)
		require.NoError(t, err)
	}

	resp := doJSON(t, http.MethodPut, f.srv+appURL, saveBodyWithWebhook, f.cookie)
	defer func() { _ = resp.Body.Close() }()

	require.Equal(t, http.StatusOK, resp.StatusCode)
	assert.Empty(t, creator.hookCalls())
}
