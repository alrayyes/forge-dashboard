package api_test

import (
	"encoding/json"
	"errors"
	"net/http"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const replacementURL = appURL + "/replacement"

var errGitHubDown = errors.New("github is down")

type replacementFixture struct {
	url      string
	cookie   *http.Cookie
	runtime  *fakeAppRuntime
	verifier *fakeAppVerifier
}

func newReplacementFixture(t *testing.T, ownerType string) replacementFixture {
	t.Helper()

	verifier := &fakeAppVerifier{identity: api.GitHubAppIdentity{Slug: "saved-app", Owner: "octo", OwnerType: ownerType}}
	runtime := &fakeAppRuntime{now: api.GitHubAppInUse{Configured: true, ID: 222, ClientID: "Iv1.saved", Slug: "saved-app"}}
	srv, _, _, store := newTestServerWithSettingsStore(t, noSources, false, 0, func(d *api.Deps) {
		d.GitHubAppRuntime = runtime
		d.GitHubAppVerifier = verifier
		d.PublicOrigin = testOrigin
	})
	cookie, _, _ := registerViaRealCeremony(t, srv)
	require.NoError(t, store.SaveGitHubApp(t.Context(), savedApp()))

	return replacementFixture{url: srv.URL, cookie: cookie, runtime: runtime, verifier: verifier}
}

type replacementAnswer struct {
	status      int
	code        string
	replacement *api.GitHubAppReplacement
}

// send reads the replacement from a status or from a change that holds one.
func (f replacementFixture) send(t *testing.T, method, path string) replacementAnswer {
	t.Helper()

	resp := doJSON(t, method, f.url+path, "", f.cookie)
	defer func() { _ = resp.Body.Close() }()
	var body struct {
		Code        string                    `json:"code"`
		Replacement *api.GitHubAppReplacement `json:"replacement"`
		Status      *api.GitHubAppStatus      `json:"status"`
	}
	require.NoError(t, json.NewDecoder(resp.Body).Decode(&body))
	got := replacementAnswer{status: resp.StatusCode, code: body.Code, replacement: body.Replacement}
	if body.Status != nil {
		got.replacement = body.Status.Replacement
	}

	return got
}

func (f replacementFixture) ownerIs(accountType string, err error) {
	f.verifier.mu.Lock()
	defer f.verifier.mu.Unlock()
	f.verifier.accountType, f.verifier.accountErr = accountType, err
}

func (f replacementFixture) githubSays(err error) {
	f.verifier.mu.Lock()
	defer f.verifier.mu.Unlock()
	f.verifier.err = err
}

func TestGitHubAppReplacement_IsNullUntilStarted(t *testing.T) {
	t.Parallel()
	f := newReplacementFixture(t, "User")

	got := f.send(t, http.MethodGet, appURL)

	assert.Equal(t, http.StatusOK, got.status)
	assert.Nil(t, got.replacement)
}

func TestGitHubAppReplacement_StartIsKeptAndSaysWhereToDelete(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		ownerType string
		want      api.GitHubAppReplacement
	}{
		{"User", api.GitHubAppReplacement{
			Owner: "octo", OwnerType: "User",
			DeleteURL: "https://github.com/settings/apps/saved-app/advanced",
			AppsURL:   "https://github.com/settings/apps",
		}},
		{"Organization", api.GitHubAppReplacement{
			Owner: "octo", OwnerType: "Organization",
			DeleteURL: "https://github.com/organizations/octo/settings/apps/saved-app/advanced",
			AppsURL:   "https://github.com/organizations/octo/settings/apps",
		}},
	} {
		t.Run(tc.ownerType, func(t *testing.T) {
			t.Parallel()
			f := newReplacementFixture(t, tc.ownerType)

			started := f.send(t, http.MethodPost, replacementURL)
			// A reload reads it back, with GitHub unable to say anything.
			f.githubSays(api.ErrGitHubAppUnreachable)
			read := f.send(t, http.MethodGet, appURL)

			assert.Equal(t, http.StatusOK, started.status)
			assert.Equal(t, &tc.want, started.replacement)
			assert.Equal(t, &tc.want, read.replacement)
		})
	}
}

func TestGitHubAppReplacement_StartAsksWhoTheOwnerIsWhenTheAppCannotSay(t *testing.T) {
	t.Parallel()
	for name, err := range map[string]error{
		"key rejected":  api.ErrGitHubAppKeyRejected,
		"app not known": errors.Join(api.ErrGitHubAppUnreachable, api.ErrGitHubAppUnknown),
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			f := newReplacementFixture(t, "Organization")
			f.githubSays(err)

			f.ownerIs("", errGitHubDown)
			unknown := f.send(t, http.MethodPost, replacementURL)
			f.ownerIs("Organization", nil)
			retried := f.send(t, http.MethodPost, replacementURL)

			assert.Equal(t, replacementAnswer{status: http.StatusBadGateway, code: "github_unreachable"}, unknown)
			assert.Equal(t, http.StatusOK, retried.status)
			require.NotNil(t, retried.replacement)
			assert.Equal(t, "Organization", retried.replacement.OwnerType)
		})
	}
}

func TestGitHubAppReplacement_SaysWhenGitHubNoLongerHasTheAppBeforeTheCheck(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		err     error
		missing bool
	}{
		"still there":     {nil, false},
		"cannot be asked": {api.ErrGitHubAppUnreachable, false},
		"key rejected":    {api.ErrGitHubAppKeyRejected, true},
		"app not known":   {errors.Join(api.ErrGitHubAppUnreachable, api.ErrGitHubAppUnknown), true},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			f := newReplacementFixture(t, "User")
			f.send(t, http.MethodPost, replacementURL)
			f.githubSays(tc.err)

			read := f.send(t, http.MethodGet, appURL)

			require.NotNil(t, read.replacement)
			assert.Equal(t, tc.missing, read.replacement.OldAppMissing)
			assert.False(t, read.replacement.OldAppGone)
			assert.Zero(t, f.runtime.callCount(), "a read switches nothing")
		})
	}
}

func TestGitHubAppReplacement_CheckGoesOnOnlyWhenGitHubNoLongerHasTheApp(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		err    error
		status int
		code   string
		gone   bool
	}{
		"still there":      {nil, http.StatusConflict, "old_app_exists", false},
		"cannot be asked":  {api.ErrGitHubAppUnreachable, http.StatusBadGateway, "github_unreachable", false},
		"other failure":    {errGitHubDown, http.StatusBadGateway, "github_unreachable", false},
		"key rejected":     {api.ErrGitHubAppKeyRejected, http.StatusOK, "", true},
		"app not known":    {errors.Join(api.ErrGitHubAppUnreachable, api.ErrGitHubAppUnknown), http.StatusOK, "", true},
		"key not readable": {api.ErrGitHubAppKeyInvalid, http.StatusBadGateway, "github_unreachable", false},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			f := newReplacementFixture(t, "User")
			f.send(t, http.MethodPost, replacementURL)
			f.githubSays(tc.err)

			got := f.send(t, http.MethodPost, replacementURL+"/check")
			read := f.send(t, http.MethodGet, appURL)

			assert.Equal(t, tc.status, got.status)
			assert.Equal(t, tc.code, got.code)
			require.NotNil(t, read.replacement)
			assert.Equal(t, tc.gone, read.replacement.OldAppGone)
			assert.Equal(t, tc.gone, f.runtime.callCount() == 1, "the app is dropped only once it is gone")
		})
	}
}

func TestGitHubAppReplacement_GitHubIsNotAskedAboutAnAppThatIsGone(t *testing.T) {
	t.Parallel()
	f := newReplacementFixture(t, "User")
	f.send(t, http.MethodPost, replacementURL)
	f.githubSays(api.ErrGitHubAppKeyRejected)
	f.send(t, http.MethodPost, replacementURL+"/check")
	before := f.verifier.callCount()

	f.send(t, http.MethodGet, appURL)

	assert.Equal(t, before, f.verifier.callCount())
}

func TestGitHubAppReplacement_AFailedSwitchKeepsTheOldAppThere(t *testing.T) {
	t.Parallel()
	f := newReplacementFixture(t, "User")
	f.send(t, http.MethodPost, replacementURL)
	f.githubSays(api.ErrGitHubAppKeyRejected)
	f.runtime.err = errGitHubDown

	got := f.send(t, http.MethodPost, replacementURL+"/check")
	read := f.send(t, http.MethodGet, appURL)

	assert.Equal(t, http.StatusInternalServerError, got.status)
	require.NotNil(t, read.replacement)
	assert.False(t, read.replacement.OldAppGone)
}

func TestGitHubAppReplacement_CheckWithNothingStartedIsRefused(t *testing.T) {
	t.Parallel()
	f := newReplacementFixture(t, "User")
	f.githubSays(api.ErrGitHubAppKeyRejected)

	got := f.send(t, http.MethodPost, replacementURL+"/check")

	assert.Equal(t, http.StatusConflict, got.status)
	assert.Zero(t, f.runtime.callCount())
}

func TestGitHubAppReplacement_CancelOnlyWhileTheOldAppIsThere(t *testing.T) {
	t.Parallel()
	f := newReplacementFixture(t, "User")
	f.send(t, http.MethodPost, replacementURL)

	cancelled := f.send(t, http.MethodDelete, replacementURL)
	f.send(t, http.MethodPost, replacementURL)
	f.githubSays(api.ErrGitHubAppKeyRejected)
	f.send(t, http.MethodPost, replacementURL+"/check")
	tooLate := f.send(t, http.MethodDelete, replacementURL)

	assert.Equal(t, http.StatusOK, cancelled.status)
	assert.Nil(t, cancelled.replacement)
	assert.Equal(t, http.StatusConflict, tooLate.status)
}

func TestGitHubAppReplacement_RefusedWhileGitHubIsTheOnlyWayIn(t *testing.T) {
	t.Parallel()
	c, runtime, session := appFixture(t)
	require.NoError(t, c.store.SaveGitHubApp(t.Context(), savedApp()))

	got := refusalOf(t, http.MethodPost, c.srv.URL+replacementURL, "", session)

	assert.Equal(t, lastWayIn, got)
	assert.Zero(t, runtime.calls)
	saved, _, err := c.store.GitHubApp(t.Context())
	require.NoError(t, err)
	assert.Zero(t, saved.Replacing)
}

func TestGitHubAppReplacement_NeedsTheOwnersSession(t *testing.T) {
	t.Parallel()
	f := newReplacementFixture(t, "User")
	f.cookie = nil

	for _, call := range []struct{ method, path string }{
		{http.MethodPost, replacementURL},
		{http.MethodDelete, replacementURL},
		{http.MethodPost, replacementURL + "/check"},
	} {
		assert.Equal(t, http.StatusUnauthorized, f.send(t, call.method, call.path).status, call.method+" "+call.path)
	}
}
