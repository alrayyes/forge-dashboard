package api_test

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// fakeCodeScanningSource follows one repository and has one open code scanning alert.
type fakeCodeScanningSource struct{ fakeSecretSource }

func (f *fakeCodeScanningSource) ReadCodeScanningAlerts(_ context.Context, owner, name string) ([]dashboard.CodeScanningAlert, error) {
	return []dashboard.CodeScanningAlert{{
		Forge: f.forge, Repo: owner + "/" + name, Number: 3, Rule: "Database query built from user-controlled sources", Severity: dashboard.SeverityHigh,
		CreatedAt: time.Date(2026, 12, 17, 8, 48, 0, 0, time.UTC), URL: "https://github.com/o/r/security/code-scanning/3",
	}}, nil
}

func getCodeScanningAlerts(t *testing.T, srvURL string, cookie *http.Cookie, token string) (int, string, string) {
	t.Helper()
	req, err := http.NewRequest(http.MethodGet, srvURL+"/api/v1/code-scanning-alerts", nil)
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

func newCodeScanningSource() *fakeCodeScanningSource {
	return &fakeCodeScanningSource{fakeSecretSource{forge: dashboard.ForgeGitHub}}
}

func TestCodeScanningAlerts_ASignedInPersonGetsThemAndNothingKeepsThem(t *testing.T) {
	t.Parallel()

	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, newCodeScanningSource())

	status, caching, body := getCodeScanningAlerts(t, srvURL, cookie, "")

	require.Equal(t, http.StatusOK, status)
	assert.Equal(t, "no-store", caching)
	var got struct {
		Alerts []dashboard.CodeScanningAlert `json:"alerts"`
	}
	require.NoError(t, json.Unmarshal([]byte(body), &got))
	require.Len(t, got.Alerts, 1)
	assert.Equal(t, "Database query built from user-controlled sources", got.Alerts[0].Rule)
}

func TestCodeScanningAlerts_RefuseAnythingButASession(t *testing.T) {
	t.Parallel()

	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, newCodeScanningSource())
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

			status, _, body := getCodeScanningAlerts(t, srvURL, nil, tc.token)

			assert.Equal(t, tc.want, status)
			assert.NotContains(t, body, "Database query built from user-controlled sources")
		})
	}
}

func TestCodeScanningAlerts_AForgeThatCannotReadThemHasNone(t *testing.T) {
	t.Parallel()

	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, &fakeSourceWithoutCloseSupport{forge: dashboard.ForgeGitHub})

	status, _, body := getCodeScanningAlerts(t, srvURL, cookie, "")

	require.Equal(t, http.StatusOK, status)
	assert.JSONEq(t, `{"alerts":[]}`, body)
}

func TestContract_CodeScanningAlerts(t *testing.T) {
	t.Parallel()

	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, newCodeScanningSource())

	req, got := record(t, http.MethodGet, srvURL+"/api/v1/code-scanning-alerts", cookie)

	validateAgainstSpec(t, req, got)
}
