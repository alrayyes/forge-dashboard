package api_test

import (
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// fakeCommenterSource implements both dashboard.Source and
// dashboard.PullRequestCommenter directly — the shape github.Client has.
type fakeCommenterSource struct {
	forge      dashboard.Forge
	prs        []dashboard.PullRequest
	commentErr error
	lastOwner  string
	lastName   string
	lastNumber int
	lastBody   string
}

func (f *fakeCommenterSource) Forge() dashboard.Forge { return f.forge }

func (f *fakeCommenterSource) Fetch(_ context.Context) dashboard.Result {
	return dashboard.Result{Health: dashboard.ForgeHealth{Forge: f.forge, Reachable: true, RepoCount: len(f.prs)}, PullRequests: f.prs}
}

func (f *fakeCommenterSource) CommentPullRequest(_ context.Context, owner, name string, number int, body string) error {
	f.lastOwner, f.lastName, f.lastNumber, f.lastBody = owner, name, number, body

	return f.commentErr
}

func postBotRebaseAsDependabot(t *testing.T, srvURL string, sessionCookie *http.Cookie, fullName string, number int, action string) *http.Response {
	t.Helper()
	body, err := json.Marshal(map[string]any{"forge": "github", "fullName": fullName, "number": number, "action": action})
	require.NoError(t, err)
	req, err := http.NewRequest(http.MethodPost, srvURL+"/api/v1/pull-requests/bot-rebase", strings.NewReader(string(body)))
	require.NoError(t, err)
	req.AddCookie(sessionCookie)
	req.Header.Set("Content-Type", "application/json")
	resp, err := testClient(t).Do(req)
	require.NoError(t, err)

	return resp
}

func TestPullRequestBotRebase_Dependabot_Rebase_PostsExactCommentText(t *testing.T) {
	t.Parallel()

	source := &fakeCommenterSource{forge: dashboard.ForgeGitHub, prs: []dashboard.PullRequest{botPR(dashboard.ForgeGitHub, "alrayyes/tempus-fugit", 42, "dependabot[bot]")}}
	srvURL, sessionCookie := newBotBoardServer(t, dashboard.ForgeGitHub, source)

	resp := postBotRebaseAsDependabot(t, srvURL, sessionCookie, "alrayyes/tempus-fugit", 42, "rebase")
	defer func() { _ = resp.Body.Close() }()

	assert.Equal(t, http.StatusNoContent, resp.StatusCode)
	assert.Equal(t, "alrayyes", source.lastOwner)
	assert.Equal(t, "tempus-fugit", source.lastName)
	assert.Equal(t, 42, source.lastNumber)
	assert.Equal(t, "@dependabot rebase", source.lastBody)
}

func TestPullRequestBotRebase_Dependabot_Recreate_PostsExactCommentText(t *testing.T) {
	t.Parallel()

	source := &fakeCommenterSource{forge: dashboard.ForgeGitHub, prs: []dashboard.PullRequest{botPR(dashboard.ForgeGitHub, "alrayyes/tempus-fugit", 1, "dependabot[bot]")}}
	srvURL, sessionCookie := newBotBoardServer(t, dashboard.ForgeGitHub, source)

	resp := postBotRebaseAsDependabot(t, srvURL, sessionCookie, "alrayyes/tempus-fugit", 1, "recreate")
	defer func() { _ = resp.Body.Close() }()

	assert.Equal(t, http.StatusNoContent, resp.StatusCode)
	assert.Equal(t, "@dependabot recreate", source.lastBody)
}

func TestPullRequestBotRebase_Dependabot_UnknownAction_Returns400AndPostsNothing(t *testing.T) {
	t.Parallel()

	source := &fakeCommenterSource{forge: dashboard.ForgeGitHub}
	srvURL, sessionCookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, source)

	resp := postBotRebaseAsDependabot(t, srvURL, sessionCookie, "alrayyes/tempus-fugit", 1, "close")
	defer func() { _ = resp.Body.Close() }()

	assert.Equal(t, http.StatusBadRequest, resp.StatusCode)
	assert.Empty(t, source.lastBody)
}

func TestPullRequestBotRebase_Dependabot_CommentFails_ClassifiesByError(t *testing.T) {
	t.Parallel()

	source := &fakeCommenterSource{
		forge: dashboard.ForgeGitHub,
		prs:   []dashboard.PullRequest{botPR(dashboard.ForgeGitHub, "alrayyes/tempus-fugit", 1, "dependabot[bot]")},
		commentErr: &dashboard.ClientError{
			Kind: dashboard.ForgeErrorUnauthorized,
			Err:  assert.AnError,
		},
	}
	srvURL, sessionCookie := newBotBoardServer(t, dashboard.ForgeGitHub, source)

	resp := postBotRebaseAsDependabot(t, srvURL, sessionCookie, "alrayyes/tempus-fugit", 1, "rebase")
	defer func() { _ = resp.Body.Close() }()

	assert.Equal(t, http.StatusForbidden, resp.StatusCode)
}

func TestPullRequestBotRebase_Dependabot_MalformedFullName_Returns400(t *testing.T) {
	t.Parallel()

	source := &fakeCommenterSource{forge: dashboard.ForgeGitHub}
	srvURL, sessionCookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, source)

	resp := postBotRebaseAsDependabot(t, srvURL, sessionCookie, "not-owner-slash-repo", 1, "rebase")
	defer func() { _ = resp.Body.Close() }()

	assert.Equal(t, http.StatusBadRequest, resp.StatusCode)
}

func TestPullRequestBotRebase_Dependabot_Unauthenticated_Returns401(t *testing.T) {
	t.Parallel()

	source := &fakeCommenterSource{forge: dashboard.ForgeGitHub}
	srvURL, _ := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, source)

	body, err := json.Marshal(map[string]any{"forge": "github", "fullName": "alrayyes/a", "number": 1, "action": "rebase"})
	require.NoError(t, err)
	resp, err := testClient(t).Post(srvURL+"/api/v1/pull-requests/bot-rebase", "application/json", strings.NewReader(string(body)))
	require.NoError(t, err)
	defer func() { _ = resp.Body.Close() }()

	assert.Equal(t, http.StatusUnauthorized, resp.StatusCode)
}

type blockedCommenterSource struct {
	fakeCommenterSource
}

func (*blockedCommenterSource) DependabotCommandsBlockedReason() string {
	return "Dependabot ignores GitHub Apps"
}

func TestPullRequestBotRebase_Dependabot_CommandsBlocked_Returns409WithReasonAndPostsNothing(t *testing.T) {
	t.Parallel()

	source := &blockedCommenterSource{fakeCommenterSource{forge: dashboard.ForgeGitHub, prs: []dashboard.PullRequest{botPR(dashboard.ForgeGitHub, "alrayyes/tempus-fugit", 1, "dependabot[bot]")}}}
	srvURL, sessionCookie := newBotBoardServer(t, dashboard.ForgeGitHub, source)

	resp := postBotRebaseAsDependabot(t, srvURL, sessionCookie, "alrayyes/tempus-fugit", 1, "rebase")
	defer func() { _ = resp.Body.Close() }()

	assert.Equal(t, http.StatusConflict, resp.StatusCode)
	var body struct{ Error, Code string }
	require.NoError(t, json.NewDecoder(resp.Body).Decode(&body))
	assert.Equal(t, "Dependabot ignores GitHub Apps", body.Error)
	assert.Equal(t, "dependabot_unavailable", body.Code)
	assert.Empty(t, source.lastBody)
}
