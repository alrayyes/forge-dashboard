package github_test

import (
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func codeAlert(number int, rule map[string]any) map[string]any {
	return map[string]any{
		"number": number, "state": "open", "created_at": "2026-12-17T08:48:00Z",
		"html_url": "https://github.com/alrayyes/a/security/code-scanning/3", "rule": rule,
		"most_recent_instance": map[string]any{"message": map[string]any{"text": "must not be kept"}},
	}
}

func codeScanningClient(t *testing.T, handler http.HandlerFunc) *github.Client {
	t.Helper()
	mux := http.NewServeMux()
	mux.HandleFunc("/repos/alrayyes/a/code-scanning/alerts", handler)
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	return github.NewClient("test-token", srv.URL)
}

func TestReadCodeScanningAlerts_AsksForOpenAlertsAndKeepsRuleSeverityAndLink(t *testing.T) {
	t.Parallel()

	var requests secretRequests
	client := codeScanningClient(t, func(w http.ResponseWriter, r *http.Request) {
		requests.add(r)
		w.Header().Set("ETag", `"one"`)
		writeJSON(t, w, []map[string]any{
			codeAlert(3, map[string]any{"id": "go/sql-injection", "name": "sql-injection", "description": "Database query built from user-controlled sources", "severity": "error", "security_severity_level": "high"}),
			codeAlert(4, map[string]any{"id": "js/unused", "description": "Unused variable", "severity": "warning"}),
			codeAlert(5, map[string]any{"id": "js/note", "description": "A note", "severity": "note"}),
			codeAlert(6, map[string]any{"id": "x/none", "description": "Nothing", "severity": "none"}),
		})
	})

	got, err := client.ReadCodeScanningAlerts(t.Context(), "alrayyes", "a")

	require.NoError(t, err)
	at := time.Date(2026, 12, 17, 8, 48, 0, 0, time.UTC)
	url := "https://github.com/alrayyes/a/security/code-scanning/3"
	assert.Equal(t, []dashboard.CodeScanningAlert{
		{Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a", Number: 3, Rule: "Database query built from user-controlled sources", Severity: dashboard.SeverityHigh, CreatedAt: at, URL: url},
		{Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a", Number: 4, Rule: "Unused variable", Severity: dashboard.SeverityMedium, CreatedAt: at, URL: url},
		{Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a", Number: 5, Rule: "A note", Severity: dashboard.SeverityLow, CreatedAt: at, URL: url},
		{Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a", Number: 6, Rule: "Nothing", CreatedAt: at, URL: url},
	}, got)
	sent := requests.all()
	require.Len(t, sent, 1)
	assert.Equal(t, "open", sent[0].URL.Query().Get("state"))
}

func TestReadCodeScanningAlerts_ASecuritySeverityBeatsTheRuleSeverity(t *testing.T) {
	t.Parallel()

	client := codeScanningClient(t, func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, []map[string]any{
			codeAlert(1, map[string]any{"id": "a", "description": "A", "severity": "error", "security_severity_level": "critical"}),
			codeAlert(2, map[string]any{"id": "b", "description": "B", "severity": "warning", "security_severity_level": "high"}),
			codeAlert(3, map[string]any{"id": "c", "description": "C", "severity": "note", "security_severity_level": "critical"}),
			codeAlert(4, map[string]any{"id": "d", "description": "D", "severity": "error", "security_severity_level": "low"}),
		})
	})

	got, err := client.ReadCodeScanningAlerts(t.Context(), "alrayyes", "a")

	require.NoError(t, err)
	severities := make([]dashboard.AdvisorySeverity, 0, len(got))
	for _, a := range got {
		severities = append(severities, a.Severity)
	}
	assert.Equal(t, []dashboard.AdvisorySeverity{
		dashboard.SeverityCritical, dashboard.SeverityHigh, dashboard.SeverityCritical, dashboard.SeverityLow,
	}, severities)
}

func TestReadCodeScanningAlerts_AFallsBackToTheRuleIDWithoutADescription(t *testing.T) {
	t.Parallel()

	client := codeScanningClient(t, func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, []map[string]any{codeAlert(3, map[string]any{"id": "go/xss", "severity": "error"})})
	})

	got, err := client.ReadCodeScanningAlerts(t.Context(), "alrayyes", "a")

	require.NoError(t, err)
	require.Len(t, got, 1)
	assert.Equal(t, "go/xss", got[0].Rule)
}

func TestReadCodeScanningAlerts_IsReusedUntilADeliveryAndNeverRevalidated(t *testing.T) {
	t.Parallel()

	var requests secretRequests
	client := codeScanningClient(t, func(w http.ResponseWriter, r *http.Request) {
		requests.add(r)
		w.Header().Set("ETag", `"one"`)
		writeJSON(t, w, []map[string]any{codeAlert(3, map[string]any{"id": "a", "description": "A", "severity": "error"})})
	})
	read := func() {
		_, err := client.ReadCodeScanningAlerts(t.Context(), "alrayyes", "a")
		require.NoError(t, err)
	}

	read()
	read()
	require.Len(t, requests.all(), 1)
	client.Forget(dashboard.Fact{Kind: dashboard.FactCodeScanningAlert, Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a"})
	read()

	sent := requests.all()
	require.Len(t, sent, 2)
	assert.Empty(t, sent[1].Header.Get("If-None-Match"), "an alert must never be in the ETag cache")
}

func TestReadCodeScanningAlerts_WhereItCannotBeReadThereAreNone(t *testing.T) {
	t.Parallel()

	for name, status := range map[string]int{
		"not set up for this repository": http.StatusNotFound,
		"permission not accepted":        http.StatusForbidden,
		"no credential":                  http.StatusUnauthorized,
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			var requests secretRequests
			client := codeScanningClient(t, func(w http.ResponseWriter, r *http.Request) {
				requests.add(r)
				w.WriteHeader(status)
				writeJSON(t, w, map[string]any{"message": "no"})
			})

			for range 2 {
				got, err := client.ReadCodeScanningAlerts(t.Context(), "alrayyes", "a")
				require.ErrorIs(t, err, dashboard.ErrReadRefused)
				assert.Empty(t, got)
			}
			assert.Len(t, requests.all(), 1)
		})
	}
}

func TestReadCodeScanningAlerts_AFailedReadSaysNothingOfTheReply(t *testing.T) {
	t.Parallel()

	client := codeScanningClient(t, func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusBadGateway) })

	_, err := client.ReadCodeScanningAlerts(t.Context(), "alrayyes", "a")

	require.Error(t, err)
	assert.NotContains(t, err.Error(), "502")
}

func TestWebhookChange_CodeScanningAlert(t *testing.T) {
	t.Parallel()

	for _, action := range []string{"created", "reopened", "closed_by_user", "fixed", "appeared_in_branch", "reopened_by_user"} {
		body := `{"action":"` + action + `","alert":{"number":3,"rule":{"id":"go/xss","description":"must not be kept"},"most_recent_instance":{"message":{"text":"nor this"}}},"repository":{"full_name":"o/r","default_branch":"main"}}`

		got, ok := github.WebhookChange([]byte(body))

		require.True(t, ok, action)
		assert.Equal(t, []dashboard.Fact{{Kind: dashboard.FactCodeScanningAlert, Forge: dashboard.ForgeGitHub, Repo: "o/r"}}, got.Facts, action)
	}
}
