package api_test

import (
	"log/slog"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	settingspkg "github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// A 5xx answer built as a *statusError, or written where no request is in
// hand, still says why on the access log line that carries the request id
// (#8174). The handlers log some of these themselves; the line a visitor's
// report is matched to is the access one, so that is the line read here.

// accessLineOf is the "http request" line of logged.
func accessLineOf(t *testing.T, logged string) string {
	t.Helper()

	for line := range strings.SplitSeq(logged, "\n") {
		if strings.Contains(line, "msg=\"http request\"") && strings.Contains(line, "status=500") {
			return line
		}
	}
	require.FailNow(t, "no 500 access line in the log", logged)

	return ""
}

func TestAccessLog_AStatusErrorFromAccessChanges_CarriesTheStoreError(t *testing.T) {
	logs := withCapturedLogs(t, slog.LevelDebug)
	srv, _, _, _, db := newTestServerWithDatabase(t, noSources, false, 0)
	cookie, _, _ := registerViaRealCeremony(t, srv)
	_, err := db.ExecContext(t.Context(), `DROP TABLE access_changes`)
	require.NoError(t, err)

	resp := doJSON(t, http.MethodGet, srv.URL+"/api/v1/access-changes", "", cookie)
	body := readAll(t, resp)
	_ = resp.Body.Close()

	require.Equal(t, http.StatusInternalServerError, resp.StatusCode)
	assert.JSONEq(t, `{"error":"could not read access changes"}`, body, "the visitor sees the message only")
	assert.Contains(t, accessLineOf(t, logs.String()), "no such table: access_changes")
}

func TestAccessLog_AStatusErrorFromDismissingAnAccessChange_CarriesTheStoreError(t *testing.T) {
	logs := withCapturedLogs(t, slog.LevelDebug)
	srv, _, _, _, db := newTestServerWithDatabase(t, noSources, false, 0)
	cookie, _, _ := registerViaRealCeremony(t, srv)
	_, err := db.ExecContext(t.Context(), `DROP TABLE access_changes`)
	require.NoError(t, err)

	resp := doJSON(t, http.MethodPost, srv.URL+"/api/v1/access-changes/x/dismiss", "", cookie)
	_ = resp.Body.Close()

	require.Equal(t, http.StatusInternalServerError, resp.StatusCode)
	assert.Contains(t, accessLineOf(t, logs.String()), "no such table: access_changes")
}

func TestAccessLog_AStatusErrorFromLoadingSettings_CarriesTheStoreError(t *testing.T) {
	logs := withCapturedLogs(t, slog.LevelDebug)
	srv, _, _, _, db := newTestServerWithDatabase(t, noSources, false, 0)
	cookie, _, _ := registerViaRealCeremony(t, srv)
	_, err := db.ExecContext(t.Context(), `DROP TABLE settings`)
	require.NoError(t, err)

	resp := doJSON(t, http.MethodPost, srv.URL+"/api/v1/main-branches/rerun-checks",
		`{"forge":"github","fullName":"acme/widgets"}`, cookie)
	body := readAll(t, resp)
	_ = resp.Body.Close()

	require.Equal(t, http.StatusInternalServerError, resp.StatusCode)
	assert.JSONEq(t, `{"error":"could not load settings"}`, body)
	assert.Contains(t, accessLineOf(t, logs.String()), "no such table: settings")
}

func TestAccessLog_AStatusErrorFromTheAutoUpdateChoice_CarriesTheStoreError(t *testing.T) {
	logs := withCapturedLogs(t, slog.LevelDebug)
	source := &fakeConfiguredSource{
		health: dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true, RepoCount: 1},
		prs:    []dashboard.PullRequest{{Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a", Number: 1}},
	}
	srv, _, _, _, db := newTestServerWithDatabase(t, func(c settingspkg.Credentials) []dashboard.Source {
		if c.ForgejoURL == "" {
			return nil
		}

		return []dashboard.Source{source}
	}, false, 0)
	cookie, _, _ := registerViaRealCeremony(t, srv)
	resp := doJSON(t, http.MethodPut, srv.URL+"/api/v1/settings", `{"forgejoUrl":"https://forge.test"}`, cookie)
	_ = resp.Body.Close()
	require.Eventually(t, func() bool {
		prs, _ := fetchDashboardWith(t, srv.URL, cookie, "")["pullRequests"].([]any)

		return len(prs) == 1
	}, pollBudget, 10*time.Millisecond)
	_, err := db.ExecContext(t.Context(), `DROP TABLE auto_merge_intents`)
	require.NoError(t, err)

	resp = postHide(t, srv.URL, cookie, autoUpdatePath,
		map[string]any{"forge": "github", "fullName": "alrayyes/a", "number": 1, "enabled": false})
	body := readAll(t, resp)
	_ = resp.Body.Close()

	require.Equal(t, http.StatusInternalServerError, resp.StatusCode)
	assert.JSONEq(t, `{"error":"could not save"}`, body)
	assert.Contains(t, accessLineOf(t, logs.String()), "no such table: auto_merge_intents")
}

func TestAccessLog_AFailedInstallationWebhook_CarriesTheStoreError(t *testing.T) {
	logs := withCapturedLogs(t, slog.LevelDebug)
	h := newInstallationHook(t, true)
	_, err := h.db.ExecContext(t.Context(), `DROP TABLE github_app_installations`)
	require.NoError(t, err)

	require.Equal(t, http.StatusInternalServerError, h.post(t, "installation", hookBody("deleted", 501, "acme-org")))

	assert.Contains(t, accessLineOf(t, logs.String()), "no such table: github_app_installations")
}

// A line the handlers write themselves has to say why too: the error is the
// one thing a "could not ..." line exists to carry (#8174).
func TestLog_TheGitHubAppReadFailure_SaysWhy(t *testing.T) {
	for _, method := range []string{http.MethodGet} {
		t.Run(method, func(t *testing.T) {
			logs := withCapturedLogs(t, slog.LevelDebug)
			srv, _, _, _, db := newTestServerWithDatabase(t, noSources, false, 0)
			cookie, _, _ := registerViaRealCeremony(t, srv)
			_, err := db.ExecContext(t.Context(), `DROP TABLE github_app`)
			require.NoError(t, err)

			resp := doJSON(t, method, srv.URL+appURL, "", cookie)
			_ = resp.Body.Close()

			require.Equal(t, http.StatusInternalServerError, resp.StatusCode)
			assert.Contains(t, lineWith(t, logs.String(), "github app: could not read the saved app"), "no such table: github_app")
		})
	}
}

func TestLog_AnInstallationBoardChoiceThatCannotBeSaved_SaysWhy(t *testing.T) {
	logs := withCapturedLogs(t, slog.LevelDebug)
	srv, _, _, _, db := newTestServerWithDatabase(t, noSources, false, 0)
	cookie, _, _ := registerViaRealCeremony(t, srv)
	_, err := db.ExecContext(t.Context(), `DROP TABLE github_app_installations`)
	require.NoError(t, err)

	resp := doJSON(t, http.MethodPut, srv.URL+"/api/v1/settings/installations/7", `{"showOnBoard":true}`, cookie)
	_ = resp.Body.Close()

	require.Equal(t, http.StatusInternalServerError, resp.StatusCode)
	assert.Contains(t, lineWith(t, logs.String(), "could not save an installation's board choice"), "no such table")
}

func TestSettingsSummary_WhenTheStoreFails_AnswersTheFixedSentenceAndLogsTheCause(t *testing.T) {
	logs := withCapturedLogs(t, slog.LevelDebug)
	srv, _, _, _, db := newTestServerWithDatabase(t, noSources, false, 0)
	cookie, _, _ := registerViaRealCeremony(t, srv)
	_, err := db.ExecContext(t.Context(), `DROP TABLE settings`)
	require.NoError(t, err)

	resp := doJSON(t, http.MethodGet, srv.URL+"/api/v1/settings/summary", "", cookie)
	body := readAll(t, resp)
	_ = resp.Body.Close()

	require.Equal(t, http.StatusInternalServerError, resp.StatusCode)
	assert.JSONEq(t, `{"error":"could not load settings"}`, body)
	assert.Contains(t, lineWith(t, logs.String(), "settings: could not load the saved settings"), "no such table: settings")
	assert.Contains(t, accessLineOf(t, logs.String()), "no such table: settings")
}
