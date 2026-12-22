package api_test

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"sync"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// fakeRunnerSource follows one repository whose one runner is offline.
type fakeRunnerSource struct{ fakeSecretSource }

func (f *fakeRunnerSource) ReadRunners(_ context.Context, _, _ string) ([]dashboard.Runner, error) {
	return []dashboard.Runner{{ID: "7", Name: "demo-runner-1"}}, nil
}

// runnerClock moves on a minute at each read, so each page load is a new read.
type runnerClock struct {
	mu  sync.Mutex
	now time.Time
}

func (c *runnerClock) tick() time.Time {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.now = c.now.Add(2 * time.Minute)

	return c.now
}

func getOfflineRunners(t *testing.T, srvURL string, cookie *http.Cookie, token string) (int, string, string) {
	t.Helper()
	req, err := http.NewRequest(http.MethodGet, srvURL+"/api/v1/offline-runners", nil)
	require.NoError(t, err)
	if cookie != nil {
		req.AddCookie(cookie)
	}
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	resp, err := testClient(t).Do(req)
	require.NoError(t, err)
	defer func() { _ = resp.Body.Close() }()
	body, err := io.ReadAll(resp.Body)
	require.NoError(t, err)

	return resp.StatusCode, resp.Header.Get("Cache-Control"), string(body)
}

type offlineRunnersBody struct {
	Runners []struct {
		Forge        string    `json:"forge"`
		Repo         string    `json:"fullName"`
		Name         string    `json:"name"`
		OfflineSince time.Time `json:"offlineSince"`
		URL          string    `json:"url"`
		// NoRunnerOnline is a pointer so a missing field fails the test.
		NoRunnerOnline *bool `json:"noRunnerOnline"`
	} `json:"runners"`
}

func TestOfflineRunners_NamedOnlyOnTheSecondReadAndNothingKeepsThem(t *testing.T) {
	t.Parallel()

	clock := &runnerClock{now: time.Date(2026, 12, 21, 9, 0, 0, 0, time.UTC)}
	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, &fakeRunnerSource{fakeSecretSource{forge: dashboard.ForgeGitHub}},
		func(d *api.Deps) { d.RunnerWatch = &dashboard.RunnerWatch{Now: clock.tick} })

	_, _, first := getOfflineRunners(t, srvURL, cookie, "")
	status, caching, body := getOfflineRunners(t, srvURL, cookie, "")

	assert.JSONEq(t, `{"runners":[]}`, first)
	require.Equal(t, http.StatusOK, status)
	assert.Equal(t, "no-store", caching)
	var got offlineRunnersBody
	require.NoError(t, json.Unmarshal([]byte(body), &got))
	require.Len(t, got.Runners, 1)
	assert.Equal(t, "demo-runner-1", got.Runners[0].Name)
	assert.Equal(t, "o/r", got.Runners[0].Repo)
	assert.Equal(t, "github", got.Runners[0].Forge)
	assert.Equal(t, "https://github.com/o/r/settings/actions/runners", got.Runners[0].URL)
	require.NotNil(t, got.Runners[0].NoRunnerOnline)
	assert.True(t, *got.Runners[0].NoRunnerOnline)
}

func TestContract_OfflineRunners(t *testing.T) {
	t.Parallel()

	clock := &runnerClock{now: time.Date(2026, 12, 21, 9, 0, 0, 0, time.UTC)}
	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, &fakeRunnerSource{fakeSecretSource{forge: dashboard.ForgeGitHub}},
		func(d *api.Deps) { d.RunnerWatch = &dashboard.RunnerWatch{Now: clock.tick} })
	_, _, _ = getOfflineRunners(t, srvURL, cookie, "")

	req, got := record(t, http.MethodGet, srvURL+"/api/v1/offline-runners", cookie)

	validateAgainstSpec(t, req, got)
}

func TestOfflineRunners_RefuseAnythingButASession(t *testing.T) {
	t.Parallel()

	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, &fakeRunnerSource{fakeSecretSource{forge: dashboard.ForgeGitHub}})
	token := createAPIToken(t, srvURL, cookie)

	for name, tc := range map[string]struct {
		token string
		want  int
	}{
		"an API token": {token, http.StatusForbidden},
		"nobody":       {"", http.StatusUnauthorized},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			status, _, _ := getOfflineRunners(t, srvURL, nil, tc.token)

			assert.Equal(t, tc.want, status)
		})
	}
}

func TestOfflineRunners_AForgeThatCannotListThemHasNone(t *testing.T) {
	t.Parallel()

	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, &fakeSecretSource{forge: dashboard.ForgeGitHub})

	status, _, body := getOfflineRunners(t, srvURL, cookie, "")

	require.Equal(t, http.StatusOK, status)
	assert.JSONEq(t, `{"runners":[]}`, body)
}
