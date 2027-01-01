package api_test

import (
	"context"
	"crypto/rand"
	"crypto/rsa"
	"crypto/x509"
	"encoding/json"
	"encoding/pem"
	"errors"
	"net/http"
	"net/http/httptest"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/github"
	settingspkg "github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const (
	fullyGranted = `{"contents":"write","issues":"write","pull_requests":"write","repository_hooks":"write",` +
		`"actions":"write","checks":"read","statuses":"read","administration":"read","metadata":"read"}`
	noContents = `{"issues":"write","pull_requests":"write","repository_hooks":"write",` +
		`"actions":"write","checks":"read","statuses":"read","administration":"read","metadata":"read"}`
	checksURL = "/api/v1/pull-requests/checks?forge=github&fullName=acme/b&number=1"
)

// refusingGitHub is a GitHub that answers Not Found to every repo read, as it
// does to a token without the permission, and tells the App what installation 7
// accepted. An empty granted makes that answer fail.
type refusingGitHub struct {
	url   string
	reads atomic.Int64
	// slow holds each permission read back, so concurrent ones overlap.
	slow time.Duration
}

func newRefusingGitHub(t *testing.T, granted string) *refusingGitHub {
	t.Helper()

	fake := &refusingGitHub{}
	mux := http.NewServeMux()
	mux.HandleFunc("POST /app/installations/7/access_tokens", func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusCreated)
		_, _ = w.Write([]byte(`{"token":"ghs_fake","expires_at":"2099-01-01T00:00:00Z"}`))
	})
	mux.HandleFunc("GET /app/installations/7", func(w http.ResponseWriter, _ *http.Request) {
		fake.reads.Add(1)
		time.Sleep(fake.slow)
		if granted == "" {
			w.WriteHeader(http.StatusInternalServerError)

			return
		}
		_, _ = w.Write([]byte(`{"permissions":` + granted + `}`))
	})
	mux.HandleFunc("GET /installation/repositories", func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte(`{"total_count":1,"repositories":[{"name":"b","full_name":"acme/b","owner":{"login":"acme"}}]}`))
	})
	mux.HandleFunc("/", func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusNotFound)
		_, _ = w.Write([]byte(`{"message":"Not Found"}`))
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)
	fake.url = srv.URL

	return fake
}

// installationVerifier reads installations from the fake through the real client.
type installationVerifier struct {
	real *github.AppVerifier
}

func (installationVerifier) VerifyClientID(context.Context, string, string) (api.GitHubAppIdentity, error) {
	return api.GitHubAppIdentity{}, errors.New("not asked in this test")
}

func (installationVerifier) Verify(context.Context, int64, string) (api.GitHubAppIdentity, error) {
	return api.GitHubAppIdentity{Permissions: map[string]string{}}, nil
}

func (v installationVerifier) InstallationPermissions(ctx context.Context, appID int64, key string, id int64) (api.InstallationGrant, error) {
	got, err := v.real.InstallationPermissions(ctx, appID, key, id)

	return api.InstallationGrant{Permissions: got.Permissions, SettingsURL: got.SettingsURL}, err //nolint:wrapcheck // a test adapter
}

func testAppKey(t *testing.T) string {
	t.Helper()

	key, err := rsa.GenerateKey(rand.Reader, 2048)
	require.NoError(t, err)

	return string(pem.EncodeToMemory(&pem.Block{Type: "RSA PRIVATE KEY", Bytes: x509.MarshalPKCS1PrivateKey(key)}))
}

// refusedFixture is a board whose one installation, acme's, has listed acme/b
// on the fake.
func refusedFixture(t *testing.T, fake *refusingGitHub, opts ...func(*api.Deps)) (string, *http.Cookie) {
	t.Helper()

	key := testAppKey(t)
	client, err := github.NewAppClient(222, 7, []byte(key), fake.url)
	require.NoError(t, err)
	client.Fetch(t.Context())
	verifier := installationVerifier{real: github.NewAppVerifier(fake.url)}

	srv, _, _, store := newTestServerWithSettingsStore(t,
		func(settingspkg.Credentials) []dashboard.Source { return []dashboard.Source{client} }, false, 0,
		func(d *api.Deps) {
			d.GitHubAppVerifier = verifier
			d.GitHubAppConfigured, d.GitHubAppID = true, 222
			for _, opt := range opts {
				opt(d)
			}
		})
	cookie, _, _ := registerViaRealCeremony(t, srv)
	app := savedApp()
	app.PrivateKeyPEM = key
	require.NoError(t, store.SaveGitHubApp(t.Context(), app))
	require.NoError(t, store.SaveInstallation(t.Context(), settingspkg.Installation{ID: 7, AccountLogin: "acme", Enabled: true}))

	return srv.URL, cookie
}

func readRefused(t *testing.T, srv string, cookie *http.Cookie) (body map[string]string) {
	t.Helper()

	resp := doJSON(t, http.MethodGet, srv+checksURL, "", cookie)
	defer func() { _ = resp.Body.Close() }()

	require.Equal(t, http.StatusNotFound, resp.StatusCode)
	require.NoError(t, json.NewDecoder(resp.Body).Decode(&body))

	return body
}

func TestReadRefused_NamesTheMissingPermissionAndTheAccount(t *testing.T) {
	t.Parallel()

	srv, cookie := refusedFixture(t, newRefusingGitHub(t, noContents))

	body := readRefused(t, srv, cookie)

	assert.Contains(t, body["error"], "the acme installation is missing Contents: needs write access, has no access")
	assert.Equal(t, "installation_permission", body["code"])
}

func TestReadRefused_AnInstallationWithEverythingAddsNothing(t *testing.T) {
	t.Parallel()

	srv, cookie := refusedFixture(t, newRefusingGitHub(t, fullyGranted))

	body := readRefused(t, srv, cookie)

	assert.NotContains(t, body["error"], "installation")
	assert.NotContains(t, body, "code")
}

func TestReadRefused_UnreadablePermissionsSayTheInstallationMayLackOne(t *testing.T) {
	t.Parallel()

	srv, cookie := refusedFixture(t, newRefusingGitHub(t, ""))

	body := readRefused(t, srv, cookie)

	assert.Contains(t, body["error"], "the acme installation may be missing a permission")
	assert.Equal(t, "installation_permission", body["code"])
}

func TestReadRefused_AsksForTheInstallationsPermissionsOncePerWindow(t *testing.T) {
	t.Parallel()

	fake := newRefusingGitHub(t, noContents)
	srv, cookie := refusedFixture(t, fake)

	readRefused(t, srv, cookie)
	readRefused(t, srv, cookie)

	assert.Equal(t, int64(1), fake.reads.Load())
}

// A repo the installation never listed may just be mistyped, so no permission
// is blamed for it.
func TestReadRefused_AnUnlistedRepoIsNotBlamedOnAPermission(t *testing.T) {
	t.Parallel()

	fake := newRefusingGitHub(t, noContents)
	srv, cookie := refusedFixture(t, fake)

	resp := doJSON(t, http.MethodGet, srv+"/api/v1/pull-requests/checks?forge=github&fullName=acme/typo&number=1", "", cookie)
	defer func() { _ = resp.Body.Close() }()

	var body map[string]string
	require.Equal(t, http.StatusNotFound, resp.StatusCode)
	require.NoError(t, json.NewDecoder(resp.Body).Decode(&body))
	assert.NotContains(t, body["error"], "installation")
	assert.NotContains(t, body, "code")
	assert.Zero(t, fake.reads.Load())
}

func TestReadRefused_AFailedPermissionReadIsKeptForTheWindow(t *testing.T) {
	t.Parallel()

	fake := newRefusingGitHub(t, "")
	var later atomic.Int64
	srv, cookie := refusedFixture(t, fake, func(d *api.Deps) {
		d.ManifestNow = func() time.Time { return time.Now().Add(time.Duration(later.Load())) }
	})

	readRefused(t, srv, cookie)
	body := readRefused(t, srv, cookie)

	assert.Equal(t, int64(1), fake.reads.Load())
	assert.Equal(t, "installation_permission", body["code"])

	later.Store(int64(2 * time.Minute))
	readRefused(t, srv, cookie)

	assert.Equal(t, int64(2), fake.reads.Load())
}

func TestReadRefused_ConcurrentColdReadsShareOneAsk(t *testing.T) {
	t.Parallel()

	fake := newRefusingGitHub(t, noContents)
	fake.slow = 500 * time.Millisecond
	srv, cookie := refusedFixture(t, fake)

	statuses := make([]int, 5)
	errs := make([]error, len(statuses))
	var wg sync.WaitGroup
	for i := range statuses {
		req, err := http.NewRequestWithContext(t.Context(), http.MethodGet, srv+checksURL, nil)
		require.NoError(t, err)
		req.AddCookie(cookie)
		wg.Go(func() {
			resp, err := http.DefaultClient.Do(req)
			if err != nil {
				errs[i] = err

				return
			}
			statuses[i], errs[i] = resp.StatusCode, resp.Body.Close()
		})
	}
	wg.Wait()

	for i := range statuses {
		require.NoError(t, errs[i])
		assert.Equal(t, http.StatusNotFound, statuses[i])
	}

	assert.Equal(t, int64(1), fake.reads.Load())
}

// The Branches page reads the list once a minute for a count alone, so such a
// read must not ask GitHub about an installation (#9375).
func TestScheduledWorkflows_ABackgroundReadAsksNoInstallationPermissions(t *testing.T) {
	t.Parallel()

	fake := newRefusingGitHub(t, noContents)
	var deps *api.Deps
	srv, cookie := refusedFixture(t, fake, func(d *api.Deps) { deps = d })
	require.NoError(t, deps.SettingsStore.SaveWorkflowSchedules(t.Context(), dashboard.ForgeGitHub, "acme/b", "h",
		[]dashboard.WorkflowSchedule{{
			File: "a.yml", State: dashboard.WorkflowActive, Dispatchable: true,
			Schedules: []dashboard.CronLine{{Cron: "0 3 * * *"}},
		}}, scheduleReadAt))
	require.NoError(t, deps.SettingsStore.SaveScheduledLastRun(
		t.Context(), dashboard.ForgeGitHub, "acme/b", "a.yml", nil, scheduleReadAt))

	list := func(background bool) int {
		req, err := http.NewRequestWithContext(t.Context(), http.MethodGet, srv+"/api/v1/scheduled-workflows", nil)
		require.NoError(t, err)
		req.AddCookie(cookie)
		if background {
			req.Header.Set("X-Background-Read", "true")
		}
		resp, err := testClient(t).Do(req)
		require.NoError(t, err)
		defer func() { _ = resp.Body.Close() }()
		require.Equal(t, http.StatusOK, resp.StatusCode)
		var got struct {
			Workflows []json.RawMessage `json:"workflows"`
		}
		require.NoError(t, json.NewDecoder(resp.Body).Decode(&got))

		return len(got.Workflows)
	}

	require.Eventually(t, func() bool { return list(true) == 1 }, pollBudget, 10*time.Millisecond)
	assert.Zero(t, fake.reads.Load())

	// A read someone asked for still fills runByHand.
	require.Equal(t, 1, list(false))
	assert.Equal(t, int64(1), fake.reads.Load())
}
