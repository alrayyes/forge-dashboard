package api_test

import (
	"io"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// The alert lists the board reads on its first screen, and the body each
// answers with when there is nothing to list.
var alertLists = []struct{ path, empty string }{
	{"/api/v1/offline-runners", `{"runners":[]}`},
	{"/api/v1/push-mirrors", `{"mirrors":[]}`},
	{"/api/v1/secret-alerts", `{"alerts":[]}`},
	{"/api/v1/vulnerability-reports", `{"reports":[]}`},
	{"/api/v1/code-scanning-alerts", `{"alerts":[]}`},
}

func doWithSession(t *testing.T, method, url, body string, cookie *http.Cookie) (int, string) {
	t.Helper()
	req, err := http.NewRequest(method, url, strings.NewReader(body))
	require.NoError(t, err)
	req.AddCookie(cookie)
	resp, err := testClient(t).Do(req)
	require.NoError(t, err)
	defer func() { _ = resp.Body.Close() }()
	got, err := io.ReadAll(resp.Body)
	require.NoError(t, err)

	return resp.StatusCode, string(got)
}

// Somebody who has signed in and not saved any connection settings has nothing
// to list, which is no server error (#8639).
func TestAlertLists_WithNoSavedSettings_AreEmpty(t *testing.T) {
	t.Parallel()

	srv, _, _, _ := newTestServerWithSettingsStore(t, noSources, false, time.Second)
	cookie, _, _ := registerViaRealCeremony(t, srv)

	for _, list := range alertLists {
		status, body := doWithSession(t, http.MethodGet, srv.URL+list.path, "", cookie)

		assert.Equal(t, http.StatusOK, status, list.path)
		assert.JSONEq(t, list.empty, body, list.path)
	}
}

func TestPullRequestAction_WithNoSavedSettings_SaysNoCredentialsAreSaved(t *testing.T) {
	t.Parallel()

	srv, _, _, _ := newTestServerWithSettingsStore(t, noSources, false, time.Second)
	cookie, _, _ := registerViaRealCeremony(t, srv)

	for _, forge := range []string{"github", "forgejo"} {
		status, body := doWithSession(t, http.MethodPost, srv.URL+"/api/v1/pull-requests/close",
			`{"forge":"`+forge+`","fullName":"o/r","number":1}`, cookie)

		assert.Equal(t, http.StatusBadRequest, status, forge)
		assert.JSONEq(t, `{"error":"no `+forge+` credentials saved"}`, body, forge)
	}
}

func TestForgeReads_WhenTheSettingsStoreFails_AreStillServerErrors(t *testing.T) {
	t.Parallel()

	srv, _, _, _, db := newTestServerWithDatabase(t, noSources, false, time.Second)
	cookie, _, _ := registerViaRealCeremony(t, srv)
	_, err := db.ExecContext(t.Context(), "DROP TABLE settings")
	require.NoError(t, err)

	for _, list := range alertLists {
		status, _ := doWithSession(t, http.MethodGet, srv.URL+list.path, "", cookie)

		assert.Equal(t, http.StatusInternalServerError, status, list.path)
	}
	status, _ := doWithSession(t, http.MethodPost, srv.URL+"/api/v1/pull-requests/close",
		`{"forge":"github","fullName":"o/r","number":1}`, cookie)
	assert.Equal(t, http.StatusInternalServerError, status)
}
