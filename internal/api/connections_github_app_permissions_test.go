package api_test

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func permissionsFixture(t *testing.T, verifier api.GitHubAppVerifier, opts ...func(*api.Deps)) (string, *http.Cookie) {
	t.Helper()

	srv, _, _, store := newTestServerWithSettingsStore(t, noSources, false, 0, func(d *api.Deps) {
		d.GitHubAppVerifier = verifier

		for _, opt := range opts {
			opt(d)
		}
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
		{Name: "secret_scanning_alerts", Required: "read", Granted: "none", Optional: true},
		{Name: "repository_advisories", Required: "read", Granted: "none", Optional: true},
		{Name: "security_events", Required: "read", Granted: "none", Optional: true},
		{Name: "organization_personal_access_tokens", Required: "read", Granted: "none", Optional: true},
		{Name: "deployments", Required: "read", Granted: "none", Optional: true},
		{Name: "organization_administration", Required: "read", Granted: "none", Optional: true},
		{Name: "organization_plan", Required: "read", Granted: "none", Optional: true},
		{Name: "plan", Required: "read", Granted: "none", Optional: true},
	}, got.App.MissingPermissions)
}

func TestGitHubApp_AFullyPermittedAppHasAnEmptyMissingList(t *testing.T) {
	t.Parallel()

	verifier := &fakeAppVerifier{identity: api.GitHubAppIdentity{Permissions: map[string]string{
		"contents": "write", "issues": "write", "pull_requests": "write", "repository_hooks": "write",
		"actions": "write", "workflows": "write", "checks": "write", "statuses": "read",
		"administration": "read", "vulnerability_alerts": "read", "secret_scanning_alerts": "read", "repository_advisories": "read", "security_events": "read", "deployments": "write", "metadata": "read",
		"organization_administration": "read", "organization_plan": "read", "organization_personal_access_tokens": "read", "plan": "read",
	}}}
	srv, cookie := permissionsFixture(t, verifier)

	_, raw := getApp(t, srv, cookie)

	assert.Contains(t, raw, `"missingPermissions":[]`)
}

// Writing deployments only approves them: an App with read keeps what it has,
// and the level above is an optional extra, never a gap in what's required.
func TestGitHubApp_ReadOnDeployments_OffersWriteAsOptional(t *testing.T) {
	t.Parallel()

	verifier := &fakeAppVerifier{identity: api.GitHubAppIdentity{Permissions: map[string]string{
		"contents": "write", "issues": "write", "pull_requests": "write", "repository_hooks": "write",
		"actions": "write", "workflows": "write", "checks": "read", "statuses": "read",
		"administration": "read", "vulnerability_alerts": "read", "secret_scanning_alerts": "read", "repository_advisories": "read", "security_events": "read", "deployments": "read", "metadata": "read",
		"organization_administration": "read", "organization_plan": "read", "organization_personal_access_tokens": "read", "plan": "read",
	}}}
	srv, cookie := permissionsFixture(t, verifier)

	got, _ := getApp(t, srv, cookie)

	require.NotNil(t, got.App)
	assert.Equal(t, []api.GitHubAppPermission{
		{Name: "deployments", Required: "write", Granted: "read", Optional: true},
	}, got.App.MissingPermissions)
}

func TestGitHubApp_WhenGitHubCannotBeAsked_PermissionsAreUnchecked(t *testing.T) {
	t.Parallel()

	srv, cookie := permissionsFixture(t, &fakeAppVerifier{err: api.ErrGitHubAppUnreachable})

	got, _ := getApp(t, srv, cookie)

	require.NotNil(t, got.App)
	assert.Nil(t, got.App.MissingPermissions)
}

// hangingVerifier answers nothing until the context it is handed is done, like
// a GitHub that never replies.
type hangingVerifier struct{}

func (hangingVerifier) VerifyClientID(context.Context, string, string) (api.GitHubAppIdentity, error) {
	return api.GitHubAppIdentity{}, errors.New("not asked in this test")
}

func (hangingVerifier) Verify(ctx context.Context, _ int64, _ string) (api.GitHubAppIdentity, error) {
	<-ctx.Done()

	return api.GitHubAppIdentity{}, api.ErrGitHubAppUnreachable
}

func TestGitHubApp_WhenGitHubIsSlow_PermissionsAreUncheckedWithinTheBound(t *testing.T) {
	t.Parallel()

	srv, cookie := permissionsFixture(t, hangingVerifier{}, func(d *api.Deps) {
		d.PermissionCheckTimeout = 50 * time.Millisecond
	})

	req, err := http.NewRequestWithContext(t.Context(), http.MethodGet, srv+appURL, nil)
	require.NoError(t, err)
	req.AddCookie(cookie)

	client := &http.Client{Timeout: 4 * time.Second}
	started := time.Now()

	resp, err := client.Do(req)
	require.NoError(t, err, "the status read is answered, not held on GitHub")

	defer func() { _ = resp.Body.Close() }()

	var got api.GitHubAppStatus

	require.Equal(t, http.StatusOK, resp.StatusCode)
	require.NoError(t, json.NewDecoder(resp.Body).Decode(&got))
	require.NotNil(t, got.App)
	assert.Nil(t, got.App.MissingPermissions)
	assert.Less(t, time.Since(started), time.Second)
}

func TestGitHubApp_Put_AnswersWithTheMissingPermissions(t *testing.T) {
	t.Parallel()

	verifier := &fakeAppVerifier{identity: enteredIdentity()}
	runtime := &fakeAppRuntime{}
	f := newSaveFixture(t, verifier, runtime)
	runtime.store = f.store

	resp := doJSON(t, http.MethodPut, f.srv+appURL, saveBody, f.cookie)
	defer func() { _ = resp.Body.Close() }()

	require.Equal(t, http.StatusOK, resp.StatusCode)

	var got api.GitHubAppChange

	require.NoError(t, json.Unmarshal([]byte(readAll(t, resp)), &got))
	require.NotNil(t, got.Status.App)
	assert.NotEmpty(t, got.Status.App.MissingPermissions, "an app granted nothing is told what it lacks")
}

func TestGitHubApp_WhenGitHubIsDownForSeveralReads_ThePermissionWarningIsLoggedOnce(t *testing.T) {
	srv, cookie := permissionsFixture(t, &fakeAppVerifier{err: api.ErrGitHubAppUnreachable})

	logs := logsOf(t, func() {
		for range 3 {
			getApp(t, srv, cookie)
		}
	})

	assert.Equal(t, 1, strings.Count(logs, "could not read the app's permissions"))
}

func TestGitHubApp_WhenGitHubRecovers_ANewOutageWarnsAgain(t *testing.T) {
	verifier := &fakeAppVerifier{err: api.ErrGitHubAppUnreachable}
	srv, cookie := permissionsFixture(t, verifier)

	logs := logsOf(t, func() {
		getApp(t, srv, cookie)

		verifier.mu.Lock()
		verifier.err = nil
		verifier.mu.Unlock()
		getApp(t, srv, cookie)

		verifier.mu.Lock()
		verifier.err = api.ErrGitHubAppUnreachable
		verifier.mu.Unlock()
		getApp(t, srv, cookie)
	})

	assert.Equal(t, 2, strings.Count(logs, "could not read the app's permissions"))
}

func TestGitHubApp_WhenTheWarningWindowElapses_AStillFailingReadWarnsAgain(t *testing.T) {
	var clock atomic.Int64

	clock.Store(1000)

	srv, cookie := permissionsFixture(t, &fakeAppVerifier{err: api.ErrGitHubAppUnreachable}, func(d *api.Deps) {
		d.ManifestNow = func() time.Time { return time.Unix(clock.Load(), 0) }
	})

	warnings := func(at int64) int {
		clock.Store(at)

		return strings.Count(logsOf(t, func() { getApp(t, srv, cookie) }), "could not read the app's permissions")
	}

	assert.Equal(t, 1, warnings(1000), "the first failure warns")
	assert.Equal(t, 0, warnings(1059), "inside the minute it stays quiet")
	assert.Equal(t, 1, warnings(1060), "once the minute is up it warns again")
	assert.Equal(t, 0, warnings(1119), "and the window restarts from that warning")
}

func TestGitHubApp_NamesWhatEachInstallationHasNotAccepted(t *testing.T) {
	t.Parallel()

	all := map[string]string{
		"contents": "write", "issues": "write", "pull_requests": "write", "repository_hooks": "write",
		"actions": "write", "workflows": "write", "checks": "read", "statuses": "read",
		"administration": "read", "vulnerability_alerts": "read", "secret_scanning_alerts": "read", "repository_advisories": "read", "security_events": "read", "deployments": "write", "metadata": "read",
		"organization_administration": "read", "organization_plan": "read", "organization_personal_access_tokens": "read", "plan": "read",
	}
	held := map[string]string{
		"contents": "write", "issues": "write", "pull_requests": "write",
		"repository_hooks": "write", "actions": "write", "workflows": "write", "checks": "read",
		"statuses": "read", "metadata": "read",
	} // the org has not accepted administration or alerts
	verifier := &fakeAppVerifier{
		identity: api.GitHubAppIdentity{Permissions: all},
		accepted: map[int64]map[string]string{1: all, 2: held},
	}
	srv, _, _, store := newTestServerWithSettingsStore(t, noSources, false, 0, func(d *api.Deps) { d.GitHubAppVerifier = verifier })
	cookie, _, _ := registerViaRealCeremony(t, srv)
	require.NoError(t, store.SaveGitHubApp(t.Context(), savedApp()))
	require.NoError(t, store.SaveInstallation(t.Context(), settings.Installation{ID: 1, AccountLogin: "me", Enabled: true}))
	require.NoError(t, store.SaveInstallation(t.Context(), settings.Installation{ID: 2, AccountLogin: "acme", Enabled: true}))

	got, _ := getApp(t, srv.URL, cookie)

	require.NotNil(t, got.App)
	require.Len(t, got.App.Installations, 2)
	assert.Empty(t, got.App.Installations[0].MissingPermissions)
	assert.Equal(t, "acme", got.App.Installations[1].AccountLogin)
	assert.Equal(t, []api.GitHubAppPermission{
		{Name: "administration", Required: "read", Granted: "none", Optional: false},
		{Name: "vulnerability_alerts", Required: "read", Granted: "none", Optional: true},
		{Name: "secret_scanning_alerts", Required: "read", Granted: "none", Optional: true},
		{Name: "repository_advisories", Required: "read", Granted: "none", Optional: true},
		{Name: "security_events", Required: "read", Granted: "none", Optional: true},
		{Name: "organization_personal_access_tokens", Required: "read", Granted: "none", Optional: true},
		{Name: "deployments", Required: "read", Granted: "none", Optional: true},
		{Name: "organization_administration", Required: "read", Granted: "none", Optional: true},
		{Name: "organization_plan", Required: "read", Granted: "none", Optional: true},
	}, got.App.Installations[1].MissingPermissions)
}

func TestGitHubApp_APersonsInstallationLacksNoOrganizationPermission(t *testing.T) {
	t.Parallel()

	person := api.InstallationGrant{Permissions: boardPermissions("organization_administration", "organization_plan", "organization_personal_access_tokens"), AccountType: "User"}
	verifier := grantVerifier{
		fakeAppVerifier: &fakeAppVerifier{identity: api.GitHubAppIdentity{Permissions: boardPermissions()}},
		grants:          map[int64]api.InstallationGrant{1: person},
	}
	srv, _, _, store := newTestServerWithSettingsStore(t, noSources, false, 0, func(d *api.Deps) { d.GitHubAppVerifier = verifier })
	cookie, _, _ := registerViaRealCeremony(t, srv)
	require.NoError(t, store.SaveGitHubApp(t.Context(), savedApp()))
	require.NoError(t, store.SaveInstallation(t.Context(), settings.Installation{ID: 1, AccountLogin: "me", Enabled: true}))

	got, _ := getApp(t, srv.URL, cookie)

	require.NotNil(t, got.App)
	require.Len(t, got.App.Installations, 1)
	for _, p := range got.App.Installations[0].MissingPermissions {
		assert.NotContains(t, p.Name, "organization_")
	}
}

func TestGitHubApp_LinksToThePermissionsPageOfTheAppsOwner(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name, slug, owner, ownerType, want string
	}{
		{"a person", "demo-app", "acme", "User", "https://github.com/settings/apps/demo-app/permissions"},
		{"an organization", "demo-app", "acme", "Organization", "https://github.com/organizations/acme/settings/apps/demo-app/permissions"},
		{"an owner GitHub did not describe", "demo-app", "acme", "", ""},
		{"no slug", "", "acme", "User", ""},
		{"an organization GitHub did not name", "demo-app", "", "Organization", ""},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			verifier := &fakeAppVerifier{identity: api.GitHubAppIdentity{Owner: tc.owner, OwnerType: tc.ownerType}}
			srv, _, _, store := newTestServerWithSettingsStore(t, noSources, false, 0, func(d *api.Deps) { d.GitHubAppVerifier = verifier })
			cookie, _, _ := registerViaRealCeremony(t, srv)
			app := savedApp()
			app.Slug = tc.slug
			require.NoError(t, store.SaveGitHubApp(t.Context(), app))

			got, _ := getApp(t, srv.URL, cookie)

			require.NotNil(t, got.App)
			assert.Equal(t, tc.want, got.App.PermissionsURL)
		})
	}
}

func TestGitHubApp_LinksToEachInstallationsSettingsPage(t *testing.T) {
	t.Parallel()

	const page = "https://github.com/organizations/acme/settings/installations/2"
	verifier := &fakeAppVerifier{
		identity: api.GitHubAppIdentity{Permissions: map[string]string{}},
		accepted: map[int64]map[string]string{2: {}},
		pages:    map[int64]string{2: page},
	}
	srv, _, _, store := newTestServerWithSettingsStore(t, noSources, false, 0, func(d *api.Deps) { d.GitHubAppVerifier = verifier })
	cookie, _, _ := registerViaRealCeremony(t, srv)
	require.NoError(t, store.SaveGitHubApp(t.Context(), savedApp()))
	require.NoError(t, store.SaveInstallation(t.Context(), settings.Installation{ID: 2, AccountLogin: "acme", Enabled: true}))

	got, _ := getApp(t, srv.URL, cookie)

	require.NotNil(t, got.App)
	require.Len(t, got.App.Installations, 1)
	assert.Equal(t, page, got.App.Installations[0].SettingsURL)
}

func TestGitHubApp_InstallationIsUnknownWhenItCannotBeRead(t *testing.T) {
	t.Parallel()

	// Installation 5 can't be read.
	verifier := &fakeAppVerifier{
		identity: api.GitHubAppIdentity{Permissions: map[string]string{}},
		instErr:  api.ErrGitHubAppUnreachable,
	}
	srv, _, _, store := newTestServerWithSettingsStore(t, noSources, false, 0, func(d *api.Deps) { d.GitHubAppVerifier = verifier })
	cookie, _, _ := registerViaRealCeremony(t, srv)
	require.NoError(t, store.SaveGitHubApp(t.Context(), savedApp()))
	require.NoError(t, store.SaveInstallation(t.Context(), settings.Installation{ID: 5, AccountLogin: "acme", Enabled: true}))

	got, _ := getApp(t, srv.URL, cookie)

	require.NotNil(t, got.App)
	require.Len(t, got.App.Installations, 1)
	assert.Nil(t, got.App.Installations[0].MissingPermissions, "unreadable is null, not an empty list")
}
