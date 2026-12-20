package api_test

import (
	"bufio"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// fakeSecretSource follows one repository and has one open alert in it.
type fakeSecretSource struct{ forge dashboard.Forge }

func (f *fakeSecretSource) Forge() dashboard.Forge { return f.forge }

func (f *fakeSecretSource) Fetch(_ context.Context) dashboard.Result {
	return dashboard.Result{
		Health: dashboard.ForgeHealth{Forge: f.forge, Reachable: true, RepoCount: 1},
		Repos:  []dashboard.Repo{{Forge: f.forge, FullName: "o/r"}},
	}
}

func (f *fakeSecretSource) ReadSecretAlerts(_ context.Context, owner, name string) ([]dashboard.SecretAlert, error) {
	return []dashboard.SecretAlert{{
		Forge: f.forge, Repo: owner + "/" + name, Number: 3, SecretType: "A Token", Validity: dashboard.SecretActive,
		CreatedAt: time.Date(2026, 12, 20, 9, 0, 0, 0, time.UTC), URL: "https://github.com/o/r/security/secret-scanning/3",
	}}, nil
}

func getSecretAlerts(t *testing.T, srvURL string, cookie *http.Cookie, token string) (int, string, string) {
	t.Helper()
	req, err := http.NewRequest(http.MethodGet, srvURL+"/api/v1/secret-alerts", nil)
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

func TestSecretAlerts_ASignedInPersonGetsThemAndNothingKeepsThem(t *testing.T) {
	t.Parallel()

	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, &fakeSecretSource{forge: dashboard.ForgeGitHub})

	status, caching, body := getSecretAlerts(t, srvURL, cookie, "")

	require.Equal(t, http.StatusOK, status)
	assert.Equal(t, "no-store", caching)
	var got struct {
		Alerts []dashboard.SecretAlert `json:"alerts"`
	}
	require.NoError(t, json.Unmarshal([]byte(body), &got))
	require.Len(t, got.Alerts, 1)
	assert.Equal(t, "o/r", got.Alerts[0].Repo)
}

func TestSecretAlerts_RefusesAnythingButASession(t *testing.T) {
	t.Parallel()

	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, &fakeSecretSource{forge: dashboard.ForgeGitHub})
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

			status, _, body := getSecretAlerts(t, srvURL, nil, tc.token)

			assert.Equal(t, tc.want, status)
			assert.NotContains(t, body, "A Token")
		})
	}
}

func TestSecretAlerts_TheStreamSaysWhenOneChangedAndNothingMore(t *testing.T) {
	t.Parallel()

	var service *dashboard.Service
	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, &fakeSecretSource{forge: dashboard.ForgeGitHub},
		func(d *api.Deps) { service = d.Service })
	ctx, cancel := context.WithTimeout(t.Context(), 10*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, srvURL+"/api/v1/dashboard/stream", nil)
	require.NoError(t, err)
	req.AddCookie(cookie)
	resp, err := testClient(t).Do(req)
	require.NoError(t, err)
	defer func() { _ = resp.Body.Close() }()
	lines := bufio.NewScanner(resp.Body)
	lines.Buffer(nil, 1<<20)
	require.True(t, lines.Scan(), "the first snapshot")

	service.Delivered(dashboard.RepoChange{Forge: dashboard.ForgeGitHub, Repo: "o/r", Facts: []dashboard.Fact{
		{Kind: dashboard.FactSecretAlert, Forge: dashboard.ForgeGitHub, Repo: "o/r", Number: 3},
	}})

	for lines.Scan() {
		if lines.Text() != "event: needsYou" {
			continue
		}
		require.True(t, lines.Scan())
		assert.Equal(t, "data: {}", lines.Text())

		return
	}
	t.Fatalf("no needsYou event: %v", lines.Err())
}

func TestSecretAlerts_AForgeThatCannotReadThemHasNone(t *testing.T) {
	t.Parallel()

	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, &fakeSourceWithoutCloseSupport{forge: dashboard.ForgeGitHub})

	status, _, body := getSecretAlerts(t, srvURL, cookie, "")

	require.Equal(t, http.StatusOK, status)
	assert.JSONEq(t, `{"alerts":[]}`, body)
}

func TestContract_SecretAlerts(t *testing.T) {
	t.Parallel()

	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, &fakeSecretSource{forge: dashboard.ForgeGitHub})

	req, got := record(t, http.MethodGet, srvURL+"/api/v1/secret-alerts", cookie)

	validateAgainstSpec(t, req, got)
}
