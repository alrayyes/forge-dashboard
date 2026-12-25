package api_test

import (
	"encoding/json"
	"net/http"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// Retrying a failed automatic branch update without waiting out its wait.

const retryAutoUpdatePath = "/api/v1/pull-requests/auto-update/retry"

func retryAutoUpdate(t *testing.T, srvURL string, cookie *http.Cookie, forge string, number int) int {
	t.Helper()
	resp := postHide(t, srvURL, cookie, retryAutoUpdatePath, map[string]any{"forge": forge, "fullName": "alrayyes/a", "number": number})
	_ = resp.Body.Close()

	return resp.StatusCode
}

func TestPullRequestAutoUpdateRetry_Refusals(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct {
		forge  string
		number int
		want   int
	}{
		"a pull request with no failed update": {forge: "github", number: 1, want: http.StatusConflict},
		"a pull request the dashboard lacks":   {forge: "github", number: 99, want: http.StatusNotFound},
		"an unknown forge":                     {forge: "gitlab", number: 1, want: http.StatusBadRequest},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			srvURL, cookie := updateBranchServer(t, false)

			assert.Equal(t, tc.want, retryAutoUpdate(t, srvURL, cookie, tc.forge, tc.number))
		})
	}
}

// The row shows `message`, so a refusal carries its sentence there.
func TestPullRequestAutoUpdateRetry_RefusalSaysWhy(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct {
		number int
		want   string
	}{
		"no failed update": {number: 1, want: "This pull request has no failed automatic update to retry."},
		"gone":             {number: 99, want: "That pull request isn't on the dashboard any more."},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			srvURL, cookie := updateBranchServer(t, false)

			resp := postHide(t, srvURL, cookie, retryAutoUpdatePath, map[string]any{"forge": "github", "fullName": "alrayyes/a", "number": tc.number})
			defer func() { _ = resp.Body.Close() }()
			var body struct{ Message string }
			require.NoError(t, json.NewDecoder(resp.Body).Decode(&body))

			assert.Equal(t, tc.want, body.Message)
		})
	}
}
