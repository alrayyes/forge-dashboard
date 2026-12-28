package api_test

import (
	"context"
	"database/sql"
	"encoding/json"
	"net/http"
	"path/filepath"
	"sync"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/alrayyes/forge-dashboard/internal/dbdsn"
	settingspkg "github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// fakeAppVerifier answers what GitHub's GET /app would for the key it is given.
type fakeAppVerifier struct {
	mu       sync.Mutex
	identity api.GitHubAppIdentity
	err      error
	calls    int
	// accepted is what each installation has accepted, by installation ID; one
	// missing from it answers instErr.
	accepted map[int64]map[string]string
	instErr  error
	// pages is each installation's settings page, by installation ID.
	pages map[int64]string
	// instCalls counts the reads of installations.
	instCalls int
	// accountType answers who an owner is, or accountErr.
	accountType string
	accountErr  error
}

func (f *fakeAppVerifier) AccountType(_ context.Context, _ string) (string, error) {
	f.mu.Lock()
	defer f.mu.Unlock()

	return f.accountType, f.accountErr
}

func (f *fakeAppVerifier) installationCallCount() int {
	f.mu.Lock()
	defer f.mu.Unlock()

	return f.instCalls
}

func (f *fakeAppVerifier) InstallationPermissions(_ context.Context, _ int64, _ string, id int64) (api.InstallationGrant, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.instCalls++

	got, ok := f.accepted[id]
	if !ok {
		return api.InstallationGrant{}, f.instErr
	}

	return api.InstallationGrant{Permissions: got, SettingsURL: f.pages[id]}, nil
}

func (f *fakeAppVerifier) Verify(_ context.Context, appID int64, _ string) (api.GitHubAppIdentity, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.calls++
	if f.err != nil {
		return api.GitHubAppIdentity{}, f.err
	}
	id := f.identity
	id.ID = appID

	return id, nil
}

// VerifyClientID answers as GitHub does when the client ID signs: the App ID
// comes from the answer.
func (f *fakeAppVerifier) VerifyClientID(_ context.Context, _, _ string) (api.GitHubAppIdentity, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.calls++
	if f.err != nil {
		return api.GitHubAppIdentity{}, f.err
	}

	return f.identity, nil
}

func (f *fakeAppVerifier) callCount() int {
	f.mu.Lock()
	defer f.mu.Unlock()

	return f.calls
}

const saveBody = `{"appId":222,"clientId":"Iv1.entered","clientSecret":"ENTERED-CLIENT-SECRET","privateKey":"ENTERED-PRIVATE-KEY"}`

func enteredIdentity() api.GitHubAppIdentity {
	return api.GitHubAppIdentity{ClientID: "Iv1.entered", Slug: "entered-app", Name: "Entered app", Owner: "octo"}
}

type saveFixture struct {
	srv    string
	cookie *http.Cookie
	store  *settingspkg.Store
}

func newSaveFixture(t *testing.T, verifier *fakeAppVerifier, runtime *fakeAppRuntime) saveFixture {
	t.Helper()

	srv, _, _, store := newTestServerWithSettingsStore(t, noSources, false, 0, func(d *api.Deps) {
		d.GitHubAppRuntime = runtime
		d.GitHubAppVerifier = verifier
	})
	cookie, _, _ := registerViaRealCeremony(t, srv)

	return saveFixture{srv: srv.URL, cookie: cookie, store: store}
}

func TestGitHubApp_Put_NeedsTheOwnersSession(t *testing.T) {
	t.Parallel()

	srv := newTestServer(t)
	cookie, _, _ := registerViaRealCeremony(t, srv)
	token := createTestAPIToken(t, srv.URL, cookie)

	anon := doJSON(t, http.MethodPut, srv.URL+appURL, saveBody, nil)
	_ = anon.Body.Close()
	assert.Equal(t, http.StatusUnauthorized, anon.StatusCode)

	resp := doWithBearer(t, http.MethodPut, srv.URL+appURL, saveBody, token)
	_ = resp.Body.Close()
	assert.Equal(t, http.StatusForbidden, resp.StatusCode)
}

func TestGitHubApp_Put_SavesTheCheckedAppEncryptedAndAppliesItAtOnce(t *testing.T) {
	t.Parallel()

	runtime := &fakeAppRuntime{next: api.GitHubAppInUse{Configured: true, ID: 222, ClientID: "Iv1.entered", Slug: "entered-app"}}
	f := newSaveFixture(t, &fakeAppVerifier{identity: enteredIdentity()}, runtime)

	resp := doJSON(t, http.MethodPut, f.srv+appURL, saveBody, f.cookie)
	defer func() { _ = resp.Body.Close() }()
	require.Equal(t, http.StatusOK, resp.StatusCode)

	raw := readAll(t, resp)
	for _, secret := range []string{"ENTERED-CLIENT-SECRET", "ENTERED-PRIVATE-KEY"} {
		assert.NotContains(t, raw, secret)
	}

	var change api.GitHubAppChange
	require.NoError(t, json.Unmarshal([]byte(raw), &change))
	require.NotNil(t, change.Status.App)
	assert.True(t, change.Status.App.Active)
	assert.Equal(t, "entered-app", change.Status.App.Slug)
	assert.Equal(t, "Entered app", change.Status.App.Name)
	assert.Equal(t, "octo", change.Status.App.Owner)

	saved, found, err := f.store.GitHubApp(t.Context())
	require.NoError(t, err)
	require.True(t, found)
	assert.Equal(t, "ENTERED-CLIENT-SECRET", saved.ClientSecret)
	assert.Equal(t, "ENTERED-PRIVATE-KEY", saved.PrivateKeyPEM)
	assert.Equal(t, 1, runtime.callCount())
}

func TestGitHubApp_Put_ReportsWhatChangingTheAppRemoved(t *testing.T) {
	t.Parallel()

	revoked := false
	runtime := &fakeAppRuntime{
		now:     api.GitHubAppInUse{Configured: true, ID: 111},
		next:    api.GitHubAppInUse{Configured: true, ID: 222},
		applied: api.GitHubAppApplied{SignInRemoved: true, Revoked: &revoked},
	}
	f := newSaveFixture(t, &fakeAppVerifier{identity: enteredIdentity()}, runtime)

	resp := doJSON(t, http.MethodPut, f.srv+appURL, saveBody, f.cookie)
	defer func() { _ = resp.Body.Close() }()
	require.Equal(t, http.StatusOK, resp.StatusCode)

	var change api.GitHubAppChange
	require.NoError(t, readJSON(resp, &change))
	assert.True(t, change.SignInRemoved)
	require.NotNil(t, change.Revoked)
	assert.False(t, *change.Revoked)
}

func TestGitHubApp_Put_SavingTheSameAppAgainKeepsItsWebhookSecret(t *testing.T) {
	t.Parallel()

	runtime := &fakeAppRuntime{next: api.GitHubAppInUse{Configured: true, ID: 222}}
	f := newSaveFixture(t, &fakeAppVerifier{identity: enteredIdentity()}, runtime)
	first := savedApp()
	first.WebhookSecret = "KEPT-WEBHOOK-SECRET"
	require.NoError(t, f.store.SaveGitHubApp(t.Context(), first))

	resp := doJSON(t, http.MethodPut, f.srv+appURL, saveBody, f.cookie)
	defer func() { _ = resp.Body.Close() }()
	require.Equal(t, http.StatusOK, resp.StatusCode)

	saved, _, err := f.store.GitHubApp(t.Context())
	require.NoError(t, err)
	assert.Equal(t, "KEPT-WEBHOOK-SECRET", saved.WebhookSecret)
	assert.Equal(t, "ENTERED-CLIENT-SECRET", saved.ClientSecret)
}

func TestGitHubApp_Put_ARefusedAppChangesNothing(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name     string
		body     string
		verifier *fakeAppVerifier
		status   int
		field    string
		mentions []string
		verifies int
	}{
		{
			name: "a key that is not the app's", body: saveBody, status: http.StatusBadRequest,
			verifier: &fakeAppVerifier{err: api.ErrGitHubAppKeyRejected}, field: "privateKey",
			mentions: []string{"privateKey", "appId"}, verifies: 1,
		},
		{
			name: "a key that is not a key", body: saveBody, status: http.StatusBadRequest,
			verifier: &fakeAppVerifier{err: api.ErrGitHubAppKeyInvalid}, field: "privateKey",
			mentions: []string{"privateKey"}, verifies: 1,
		},
		{
			name: "a client ID that is not the app's", body: `{"appId":222,"clientId":"Iv1.other","clientSecret":"s","privateKey":"k"}`,
			status: http.StatusBadRequest, verifier: &fakeAppVerifier{identity: enteredIdentity()}, field: "clientId",
			mentions: []string{"clientId"}, verifies: 1,
		},
		{
			name: "GitHub unreachable", body: saveBody, status: http.StatusBadGateway,
			verifier: &fakeAppVerifier{err: api.ErrGitHubAppUnreachable}, mentions: []string{"GitHub"}, verifies: 1,
		},
		{
			name: "missing fields", body: `{"appId":0,"clientId":"","clientSecret":"","privateKey":""}`, status: http.StatusBadRequest,
			verifier: &fakeAppVerifier{identity: enteredIdentity()}, field: "appId",
			mentions: []string{"appId", "clientId", "clientSecret", "privateKey"},
		},
		{
			name: "not JSON", body: `nope`, status: http.StatusBadRequest, verifier: &fakeAppVerifier{},
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			runtime := &fakeAppRuntime{}
			f := newSaveFixture(t, tc.verifier, runtime)

			resp := doJSON(t, http.MethodPut, f.srv+appURL, tc.body, f.cookie)
			defer func() { _ = resp.Body.Close() }()
			require.Equal(t, tc.status, resp.StatusCode)

			var body struct{ Error, Field string }
			require.NoError(t, readJSON(resp, &body))
			assert.Equal(t, tc.field, body.Field)
			for _, m := range tc.mentions {
				assert.Contains(t, body.Error, m)
			}

			_, found, err := f.store.GitHubApp(t.Context())
			require.NoError(t, err)
			assert.False(t, found, "nothing is saved")
			assert.Zero(t, runtime.callCount(), "nothing is applied")
			assert.Equal(t, tc.verifies, tc.verifier.callCount())
		})
	}
}

func TestGitHubApp_Put_WithoutAnEncryptionKeyIsAConflict(t *testing.T) {
	t.Parallel()

	db, err := sql.Open("sqlite", dbdsn.For(filepath.Join(t.TempDir(), "plain.db")))
	require.NoError(t, err)
	t.Cleanup(func() { _ = db.Close() })
	// A fresh database of its own with a nil-cipher store, outside the server
	// helper that copies the shared template, so it calls Init itself.
	plain := settingspkg.NewStore(db, nil)
	require.NoError(t, plain.Init(t.Context()))

	verifier := &fakeAppVerifier{identity: enteredIdentity()}
	srv, _, _, _ := newTestServerWithSettingsStore(t, noSources, false, 0, func(d *api.Deps) {
		d.SettingsStore = plain
		d.GitHubAppVerifier = verifier
	})
	cookie, _, _ := registerViaRealCeremony(t, srv)

	resp := doJSON(t, http.MethodPut, srv.URL+appURL, saveBody, cookie)
	defer func() { _ = resp.Body.Close() }()

	require.Equal(t, http.StatusConflict, resp.StatusCode)
	var body struct{ Error string }
	require.NoError(t, readJSON(resp, &body))
	assert.Contains(t, body.Error, "ENCRYPTION_KEY")
	assert.Zero(t, verifier.callCount())
}

// A failure after the app was stored can't promise nothing was done: the
// answer says the change may be in effect, and the same request repeats safely.
func TestGitHubApp_Put_AFailureToApplyAdmitsTheAppMayBeSaved(t *testing.T) {
	t.Parallel()

	runtime := &fakeAppRuntime{err: assert.AnError, next: api.GitHubAppInUse{Configured: true, ID: 222}}
	f := newSaveFixture(t, &fakeAppVerifier{identity: enteredIdentity()}, runtime)

	resp := doJSON(t, http.MethodPut, f.srv+appURL, saveBody, f.cookie)
	defer func() { _ = resp.Body.Close() }()

	require.Equal(t, http.StatusInternalServerError, resp.StatusCode)
	var body struct{ Error string }
	require.NoError(t, readJSON(resp, &body))
	assert.Contains(t, body.Error, "may")
	assert.Contains(t, body.Error, "again")
	assert.NotContains(t, body.Error, "nothing was")
	assert.NotContains(t, body.Error, assert.AnError.Error())

	runtime.mu.Lock()
	runtime.err = nil
	runtime.mu.Unlock()
	retry := doJSON(t, http.MethodPut, f.srv+appURL, saveBody, f.cookie)
	defer func() { _ = retry.Body.Close() }()
	assert.Equal(t, http.StatusOK, retry.StatusCode)
}
