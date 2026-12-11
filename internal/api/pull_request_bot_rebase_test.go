package api_test

import (
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func postBotRebase(t *testing.T, srvURL, path string, sessionCookie *http.Cookie, payload map[string]any) (int, map[string]any) {
	t.Helper()
	body, err := json.Marshal(payload)
	require.NoError(t, err)
	req, err := http.NewRequest(http.MethodPost, srvURL+path, strings.NewReader(string(body)))
	require.NoError(t, err)
	req.AddCookie(sessionCookie)
	req.Header.Set("Content-Type", "application/json")
	resp, err := testClient(t).Do(req)
	require.NoError(t, err)
	defer func() { _ = resp.Body.Close() }()
	raw, err := io.ReadAll(resp.Body)
	require.NoError(t, err)

	var got map[string]any
	if len(raw) > 0 {
		require.NoError(t, json.Unmarshal(raw, &got), string(raw))
	}

	return resp.StatusCode, got
}

func botRebasePayload(action string) map[string]any {
	return map[string]any{"forge": "github", "fullName": "alrayyes/a", "number": 5, "action": action}
}

func TestPullRequestBotRebase_PicksTheBotsOwnMechanismFromTheAuthor(t *testing.T) {
	t.Parallel()

	t.Run("a dependabot rebase is a comment", func(t *testing.T) {
		t.Parallel()

		srv, cookie, src := botCallsBoard(t, humanPR("dependabot[bot]"))

		status, _ := postBotRebase(t, srv.URL, "/api/v1/pull-requests/bot-rebase", cookie, botRebasePayload("rebase"))

		assert.Equal(t, http.StatusNoContent, status)
		assert.Equal(t, int32(1), src.comments.Load())
	})
	t.Run("a dependabot recreate is a comment", func(t *testing.T) {
		t.Parallel()

		srv, cookie, src := botCallsBoard(t, humanPR("dependabot[bot]"))

		status, _ := postBotRebase(t, srv.URL, "/api/v1/pull-requests/bot-rebase", cookie, botRebasePayload("recreate"))

		assert.Equal(t, http.StatusNoContent, status)
		assert.Equal(t, int32(1), src.comments.Load())
	})
	t.Run("a renovate rebase is the rebase label", func(t *testing.T) {
		t.Parallel()

		srv, cookie, src := botCallsBoard(t, humanPR("renovate[bot]"))

		status, _ := postBotRebase(t, srv.URL, "/api/v1/pull-requests/bot-rebase", cookie, botRebasePayload("rebase"))

		assert.Equal(t, http.StatusNoContent, status)
		assert.Equal(t, int32(1), src.labels.Load())
	})
}

func TestPullRequestBotRebase_RefusesWithoutAskingTheForge(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct {
		author, action, code string
	}{
		"renovate has no recreate": {"renovate[bot]", "recreate", "unsupported"},
		"a person's pull request":  {"alice", "rebase", "not_mergeable"},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			srv, cookie, src := botCallsBoard(t, humanPR(tc.author))

			status, got := postBotRebase(t, srv.URL, "/api/v1/pull-requests/bot-rebase", cookie, botRebasePayload(tc.action))

			assert.Equal(t, http.StatusConflict, status)
			assert.Equal(t, tc.code, got["code"])
			assert.Zero(t, src.comments.Load()+src.labels.Load(), "the forge must not be asked")
		})
	}
}

func TestPullRequestBotRebase_UnknownAction_Returns400(t *testing.T) {
	t.Parallel()

	srv, cookie, _ := botCallsBoard(t, humanPR("dependabot[bot]"))

	status, _ := postBotRebase(t, srv.URL, "/api/v1/pull-requests/bot-rebase", cookie, botRebasePayload("close"))

	assert.Equal(t, http.StatusBadRequest, status)
}

func TestPullRequestBotRebaseCancel_OnADependabotPullRequest_IsUnsupported(t *testing.T) {
	t.Parallel()

	srv, cookie, _ := botCallsBoard(t, humanPR("dependabot[bot]"))

	status, got := postBotRebase(t, srv.URL, "/api/v1/pull-requests/bot-rebase/cancel", cookie,
		map[string]any{"forge": "github", "fullName": "alrayyes/a", "number": 5})

	assert.Equal(t, http.StatusConflict, status)
	assert.Equal(t, "unsupported", got["code"])
}

func TestPullRequestBotRebaseCancel_WithNothingAskedOfRenovate_IsRefusedLikeTheRenovateCancel(t *testing.T) {
	t.Parallel()

	srv, cookie, _ := botCallsBoard(t, humanPR("renovate[bot]"))

	status, got := postBotRebase(t, srv.URL, "/api/v1/pull-requests/bot-rebase/cancel", cookie,
		map[string]any{"forge": "github", "fullName": "alrayyes/a", "number": 5})

	assert.Equal(t, http.StatusConflict, status)
	assert.Equal(t, "not_mergeable", got["code"])
}
