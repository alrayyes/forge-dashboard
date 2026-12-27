package api_test

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"sync/atomic"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/api"
	settingspkg "github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const unacceptedURL = appURL + "/unaccepted"

// boardPermissions is everything the board asks of an app but deployments,
// which the app itself never got.
func boardPermissions(without ...string) map[string]string {
	all := map[string]string{
		"contents": "write", "issues": "write", "pull_requests": "write", "repository_hooks": "write",
		"actions": "write", "workflows": "write", "checks": "read", "statuses": "read", "administration": "read",
		"vulnerability_alerts": "read", "secret_scanning_alerts": "read", "repository_advisories": "read",
		"security_events": "read", "metadata": "read",
		"organization_administration": "read", "organization_plan": "read", "organization_personal_access_tokens": "read", "plan": "read",
	}
	for _, name := range without {
		delete(all, name)
	}

	return all
}

func unacceptedVerifier() *fakeAppVerifier {
	return &fakeAppVerifier{
		identity: api.GitHubAppIdentity{Permissions: boardPermissions()},
		accepted: map[int64]map[string]string{
			100: boardPermissions(),
			200: boardPermissions("secret_scanning_alerts", "contents"),
			300: boardPermissions("security_events"),
			400: boardPermissions("security_events"),
		},
	}
}

func inUse(verifier api.GitHubAppVerifier) func(*api.Deps) {
	return func(d *api.Deps) {
		d.GitHubAppVerifier = verifier
		d.GitHubAppConfigured, d.GitHubAppID = true, savedApp().ID
	}
}

func saveInstallations(t *testing.T, store *settingspkg.Store, rows ...settingspkg.Installation) {
	t.Helper()

	require.NoError(t, store.SaveGitHubApp(t.Context(), savedApp()))
	for _, row := range rows {
		require.NoError(t, store.SaveInstallation(t.Context(), row))
	}
}

func unacceptedFixture(t *testing.T, verifier api.GitHubAppVerifier, opts ...func(*api.Deps)) (string, *http.Cookie, *settingspkg.Store) {
	t.Helper()

	srv, _, _, store := newTestServerWithSettingsStore(t, noSources, false, 0, append(opts, inUse(verifier))...)
	cookie, _, _ := registerViaRealCeremony(t, srv)
	saveInstallations(t, store,
		settingspkg.Installation{ID: 100, AccountLogin: "me", Enabled: true},
		settingspkg.Installation{ID: 200, AccountLogin: "acme", Enabled: true},
	)

	return srv.URL, cookie, store
}

func getUnaccepted(t *testing.T, srv string, cookie *http.Cookie) []api.GitHubAppUnacceptedAccount {
	t.Helper()

	resp := doJSON(t, http.MethodGet, srv+unacceptedURL, "", cookie)
	defer func() { _ = resp.Body.Close() }()
	require.Equal(t, http.StatusOK, resp.StatusCode)

	var got api.GitHubAppUnaccepted
	require.NoError(t, json.NewDecoder(resp.Body).Decode(&got))

	return got.Accounts
}

func TestGitHubAppUnaccepted_ListsWhatEachAccountHasNotAccepted(t *testing.T) {
	t.Parallel()

	srv, cookie, _ := unacceptedFixture(t, unacceptedVerifier())

	assert.Equal(t, []api.GitHubAppUnacceptedAccount{{
		Forge:   "github",
		Account: "acme",
		URL:     "https://github.com/apps/saved-app/installations/new",
		Permissions: []api.GitHubAppUnacceptedPermission{
			{Name: "contents", Required: "write"},
			{Name: "secret_scanning_alerts", Required: "read"},
		},
	}}, getUnaccepted(t, srv, cookie))
}

// The level matters for deployments: read is one thing to accept, write another.
// A person's account can't hold organization permissions, so there is nothing
// for it to accept.
func TestGitHubAppUnaccepted_APersonOwesNoOrganizationPermission(t *testing.T) {
	t.Parallel()

	person := api.InstallationGrant{Permissions: boardPermissions("organization_administration", "organization_plan"), AccountType: "User"}
	verifier := grantVerifier{
		fakeAppVerifier: &fakeAppVerifier{identity: api.GitHubAppIdentity{Permissions: boardPermissions()}},
		grants:          map[int64]api.InstallationGrant{100: person, 200: person},
	}
	srv, cookie, _ := unacceptedFixture(t, verifier)

	assert.Empty(t, getUnaccepted(t, srv, cookie))
}

func TestGitHubAppUnaccepted_NamesTheDeploymentsLevelTheAppHolds(t *testing.T) {
	t.Parallel()

	with := func(level string) map[string]string {
		granted := boardPermissions()
		if level != "" {
			granted["deployments"] = level
		}

		return granted
	}

	for name, tc := range map[string]struct{ app, installation, want string }{
		"write, installation has read":    {"write", "read", "write"},
		"write, installation has nothing": {"write", "", "write"},
		"read, installation has nothing":  {"read", "", "read"},
		"read, installation has read":     {"read", "read", ""},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			verifier := &fakeAppVerifier{
				identity: api.GitHubAppIdentity{Permissions: with(tc.app)},
				accepted: map[int64]map[string]string{100: with(tc.app), 200: with(tc.installation)},
			}
			srv, cookie, _ := unacceptedFixture(t, verifier)

			var got []api.GitHubAppUnacceptedPermission
			for _, account := range getUnaccepted(t, srv, cookie) {
				got = append(got, account.Permissions...)
			}

			var want []api.GitHubAppUnacceptedPermission
			if tc.want != "" {
				want = []api.GitHubAppUnacceptedPermission{{Name: "deployments", Required: tc.want}}
			}
			assert.Equal(t, want, got)
		})
	}
}

func TestGitHubAppUnaccepted_LeavesOutSuspendedHiddenAndUnreadableInstallations(t *testing.T) {
	t.Parallel()

	verifier := unacceptedVerifier()
	verifier.instErr = errors.New("github is down") // what installation 500 gets
	srv, cookie, store := unacceptedFixture(t, verifier)
	require.NoError(t, store.SaveInstallation(t.Context(), settingspkg.Installation{ID: 300, AccountLogin: "off", Status: settingspkg.InstallationSuspended}))
	require.NoError(t, store.SaveInstallation(t.Context(), settingspkg.Installation{ID: 400, AccountLogin: "hidden", Enabled: true}))
	_, err := store.SetInstallationHidden(t.Context(), 400, true)
	require.NoError(t, err)
	require.NoError(t, store.SaveInstallation(t.Context(), settingspkg.Installation{ID: 500, AccountLogin: "unread", Enabled: true}))

	got := getUnaccepted(t, srv, cookie)

	require.Len(t, got, 1)
	assert.Equal(t, "acme", got[0].Account)
}

func TestGitHubAppUnaccepted_AsksGitHubOncePerHour(t *testing.T) {
	t.Parallel()

	verifier := unacceptedVerifier()
	clock := &manifestClock{now: time.Date(2026, 12, 24, 10, 0, 0, 0, time.UTC)}
	srv, cookie, _ := unacceptedFixture(t, verifier, func(d *api.Deps) { d.ManifestNow = clock.Now })

	getUnaccepted(t, srv, cookie)
	clock.advance(59 * time.Minute)
	getUnaccepted(t, srv, cookie)

	assert.Equal(t, 1, verifier.callCount())
	assert.Equal(t, 2, verifier.installationCallCount())

	clock.advance(2 * time.Minute)
	getUnaccepted(t, srv, cookie)

	assert.Equal(t, 2, verifier.callCount())
	assert.Equal(t, 4, verifier.installationCallCount())
}

func TestGitHubAppUnaccepted_IsReadAgainAfterSettingsReadTheApp(t *testing.T) {
	t.Parallel()

	verifier := unacceptedVerifier()
	srv, cookie, _ := unacceptedFixture(t, verifier)
	require.Len(t, getUnaccepted(t, srv, cookie), 1)

	verifier.mu.Lock()
	verifier.accepted[200] = boardPermissions()
	verifier.mu.Unlock()
	getApp(t, srv, cookie) // Check again

	assert.Empty(t, getUnaccepted(t, srv, cookie))
}

func TestGitHubAppUnaccepted_IsReadAgainAfterAnInstallationDelivery(t *testing.T) {
	t.Parallel()

	verifier := unacceptedVerifier()
	h := newInstallationHook(t, false, inUse(verifier))
	saveInstallations(t, h.store, settingspkg.Installation{ID: 200, AccountLogin: "acme", Enabled: true})
	require.Len(t, getUnaccepted(t, h.srv, h.conn.cookie), 1)

	verifier.mu.Lock()
	verifier.accepted[200] = boardPermissions()
	verifier.mu.Unlock()
	h.deliver(t, "installation", hookBody("new_permissions_accepted", 200, "acme"))

	assert.Empty(t, getUnaccepted(t, h.srv, h.conn.cookie))
}

func TestGitHubAppUnaccepted_WithNoAppInUse_IsEmptyAndAsksNothing(t *testing.T) {
	t.Parallel()

	verifier := unacceptedVerifier()
	srv, _, _, store := newTestServerWithSettingsStore(t, noSources, false, 0, func(d *api.Deps) { d.GitHubAppVerifier = verifier })
	cookie, _, _ := registerViaRealCeremony(t, srv)
	saveInstallations(t, store, settingspkg.Installation{ID: 200, AccountLogin: "acme", Enabled: true})

	assert.Empty(t, getUnaccepted(t, srv.URL, cookie))
	assert.Zero(t, verifier.installationCallCount())
}

func TestGitHubAppUnaccepted_NeedsTheOwnersSession(t *testing.T) {
	t.Parallel()

	srv := newTestServer(t)
	cookie, _, _ := registerViaRealCeremony(t, srv)
	token := createTestAPIToken(t, srv.URL, cookie)

	anon := doJSON(t, http.MethodGet, srv.URL+unacceptedURL, "", nil)
	_ = anon.Body.Close()
	assert.Equal(t, http.StatusUnauthorized, anon.StatusCode)

	resp := doWithBearer(t, http.MethodGet, srv.URL+unacceptedURL, "", token)
	_ = resp.Body.Close()
	assert.Equal(t, http.StatusForbidden, resp.StatusCode)
}

// grantVerifier answers each installation's grant in full, account type
// included.
type grantVerifier struct {
	*fakeAppVerifier
	grants map[int64]api.InstallationGrant
	down   *atomic.Bool
}

func (v grantVerifier) InstallationPermissions(_ context.Context, _ int64, _ string, id int64) (api.InstallationGrant, error) {
	grant, ok := v.grants[id]
	if !ok || v.down != nil && v.down.Load() {
		return api.InstallationGrant{}, api.ErrGitHubAppUnreachable
	}

	return grant, nil
}
