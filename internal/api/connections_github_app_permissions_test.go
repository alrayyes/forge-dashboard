package api_test

import (
	"net/http"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func permissionsFixture(t *testing.T, verifier *fakeAppVerifier) (string, *http.Cookie) {
	t.Helper()

	srv, _, _, store := newTestServerWithSettingsStore(t, noSources, false, 0, func(d *api.Deps) {
		d.GitHubAppVerifier = verifier
	})
	cookie, _, _ := registerViaRealCeremony(t, srv)
	require.NoError(t, store.SaveGitHubApp(t.Context(), savedApp()))

	return srv.URL, cookie
}

func TestGitHubApp_NamesEachMissingPermissionWithItsLevel(t *testing.T) {
	t.Parallel()

	verifier := &fakeAppVerifier{identity: api.GitHubAppIdentity{Permissions: map[string]string{
		"contents": "read", "issues": "write", "pull_requests": "write", "repository_hooks": "write",
		"actions": "write", "checks": "read", "statuses": "read", "metadata": "read",
	}}}
	srv, cookie := permissionsFixture(t, verifier)

	got, _ := getApp(t, srv, cookie)

	require.NotNil(t, got.App)
	assert.Equal(t, []api.GitHubAppPermission{
		{Name: "contents", Required: "write", Granted: "read", Optional: false},
		{Name: "workflows", Required: "write", Granted: "none", Optional: true},
		{Name: "administration", Required: "read", Granted: "none", Optional: false},
		{Name: "vulnerability_alerts", Required: "read", Granted: "none", Optional: true},
	}, got.App.MissingPermissions)
}

func TestGitHubApp_AFullyPermittedAppHasAnEmptyMissingList(t *testing.T) {
	t.Parallel()

	verifier := &fakeAppVerifier{identity: api.GitHubAppIdentity{Permissions: map[string]string{
		"contents": "write", "issues": "write", "pull_requests": "write", "repository_hooks": "write",
		"actions": "write", "workflows": "write", "checks": "write", "statuses": "read",
		"administration": "read", "vulnerability_alerts": "read", "metadata": "read",
	}}}
	srv, cookie := permissionsFixture(t, verifier)

	_, raw := getApp(t, srv, cookie)

	assert.Contains(t, raw, `"missingPermissions":[]`)
}

func TestGitHubApp_WhenGitHubCannotBeAsked_PermissionsAreUnchecked(t *testing.T) {
	t.Parallel()

	srv, cookie := permissionsFixture(t, &fakeAppVerifier{err: api.ErrGitHubAppUnreachable})

	got, _ := getApp(t, srv, cookie)

	require.NotNil(t, got.App)
	assert.Nil(t, got.App.MissingPermissions)
}
