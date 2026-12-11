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

// botOutcome is all one request did: what it answered and what reached the
// forge, so a test asserts it in one comparison.
type botOutcome struct {
	Status   int
	Code     string
	Comments int32
	Labels   int32
}

func askBot(t *testing.T, author, path string, payload map[string]any) botOutcome {
	t.Helper()
	srv, cookie, src := botCallsBoard(t, humanPR(author))
	status, got := postBotRebase(t, srv.URL, path, cookie, payload)
	code, _ := got["code"].(string)

	return botOutcome{Status: status, Code: code, Comments: src.comments.Load(), Labels: src.labels.Load()}
}

const (
	botRebasePath = "/api/v1/pull-requests/bot-rebase"
	botCancelPath = "/api/v1/pull-requests/bot-rebase/cancel"
)

func botCancelPayload() map[string]any {
	return map[string]any{"forge": "github", "fullName": "alrayyes/a", "number": 5}
}

func TestPullRequestBotRebase_ADependabotRebaseIsOneComment(t *testing.T) {
	t.Parallel()

	got := askBot(t, "dependabot[bot]", botRebasePath, botRebasePayload("rebase"))

	assert.Equal(t, botOutcome{Status: http.StatusNoContent, Comments: 1}, got)
}

func TestPullRequestBotRebase_ADependabotRecreateIsOneComment(t *testing.T) {
	t.Parallel()

	got := askBot(t, "dependabot[bot]", botRebasePath, botRebasePayload("recreate"))

	assert.Equal(t, botOutcome{Status: http.StatusNoContent, Comments: 1}, got)
}

func TestPullRequestBotRebase_ARenovateRebaseIsTheRebaseLabel(t *testing.T) {
	t.Parallel()

	got := askBot(t, "renovate[bot]", botRebasePath, botRebasePayload("rebase"))

	assert.Equal(t, botOutcome{Status: http.StatusNoContent, Labels: 1}, got)
}

func TestPullRequestBotRebase_RenovateHasNoRecreate_AndTheForgeIsNotAsked(t *testing.T) {
	t.Parallel()

	got := askBot(t, "renovate[bot]", botRebasePath, botRebasePayload("recreate"))

	assert.Equal(t, botOutcome{Status: http.StatusConflict, Code: "unsupported"}, got)
}

func TestPullRequestBotRebase_APersonsPullRequestIsRefused_AndTheForgeIsNotAsked(t *testing.T) {
	t.Parallel()

	got := askBot(t, "alice", botRebasePath, botRebasePayload("rebase"))

	assert.Equal(t, botOutcome{Status: http.StatusConflict, Code: "not_mergeable"}, got)
}

func TestPullRequestBotRebase_UnknownAction_Returns400_AndTheForgeIsNotAsked(t *testing.T) {
	t.Parallel()

	got := askBot(t, "dependabot[bot]", botRebasePath, botRebasePayload("close"))

	assert.Equal(t, botOutcome{Status: http.StatusBadRequest}, got)
}

func TestPullRequestBotRebaseCancel_OnADependabotPullRequest_IsUnsupported(t *testing.T) {
	t.Parallel()

	got := askBot(t, "dependabot[bot]", botCancelPath, botCancelPayload())

	assert.Equal(t, botOutcome{Status: http.StatusConflict, Code: "unsupported"}, got)
}

func TestPullRequestBotRebaseCancel_WithNothingAskedOfRenovate_IsRefusedLikeTheRenovateCancel(t *testing.T) {
	t.Parallel()

	got := askBot(t, "renovate[bot]", botCancelPath, botCancelPayload())

	assert.Equal(t, botOutcome{Status: http.StatusConflict, Code: "not_mergeable"}, got)
}
