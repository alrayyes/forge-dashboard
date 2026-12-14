package api_test

import (
	"errors"
	"net/http"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/serverevent"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// userWrite posts body to path on a source and returns the forge-call events
// it left.
func userWrite(t *testing.T, source dashboard.Source, path, body string) []serverevent.Event {
	t.Helper()

	return userWriteOnBoard(t, source, false, "", nil, path, body)
}

// userWriteOnBoard is userWrite for a source that lists a bot's pull request.
// bot-rebase reads the bot from the board, so it waits for the pull request to
// arrive. A cancel needs a request to cancel: prelude is posted first (its
// events are dropped) and between runs after it.
func userWriteOnBoard(t *testing.T, source dashboard.Source, board bool, prelude string, between func(), path, body string) []serverevent.Event {
	t.Helper()
	sink := &eventSink{}
	mod := func(d *api.Deps) { d.ServerEvents = sink }
	var srvURL string
	var cookie *http.Cookie
	if board {
		srvURL, cookie = newBotBoardServer(t, dashboard.ForgeGitHub, source, mod)
	} else {
		srvURL, cookie = newTestServerWithForgeSource(t, dashboard.ForgeGitHub, source, mod)
	}
	before := 0
	if prelude != "" {
		resp := doJSON(t, http.MethodPost, srvURL+prelude, writeTargetRebase, cookie)
		_ = resp.Body.Close()
		before = len(forgeCallEvents(sink))
	}
	if between != nil {
		between()
	}
	resp := doJSON(t, http.MethodPost, srvURL+path, body, cookie)
	_ = resp.Body.Close()

	return forgeCallEvents(sink)[before:]
}

const writeTargetRebase = `{"forge":"github","fullName":"alrayyes/a","number":5,"action":"rebase"}`

const botRebaseURL = "/api/v1/pull-requests/bot-rebase"

func renovateOnBoard(source *fakeBodyEditorSource) *fakeBodyEditorSource {
	source.prs = []dashboard.PullRequest{botPR(dashboard.ForgeGitHub, "alrayyes/a", 5, "renovate[bot]")}

	return source
}

const writeTarget = `{"forge":"github","fullName":"alrayyes/a","number":5}`

func TestUserWrites_ADependabotCommandNamesTheCommand(t *testing.T) {
	t.Parallel()

	for _, command := range []string{"rebase", "recreate"} {
		t.Run(command, func(t *testing.T) {
			t.Parallel()

			calls := userWriteOnBoard(t, &fakeCommenterSource{forge: dashboard.ForgeGitHub, prs: []dashboard.PullRequest{botPR(dashboard.ForgeGitHub, "alrayyes/a", 5, "dependabot[bot]")}}, true, "", nil, botRebaseURL,
				`{"forge":"github","fullName":"alrayyes/a","number":5,"action":"`+command+`"}`)

			require.Len(t, calls, 1)
			assert.Equal(t, "dependabot", calls[0].Subject)
			assert.Equal(t, map[string]string{"forge": "github", "repo": "alrayyes/a", "number": "5", "command": command, "initiator": "user"}, calls[0].Attrs)
		})
	}
}

func TestUserWrites_AFailedDependabotCommandIsRecordedAsFailed(t *testing.T) {
	t.Parallel()

	calls := userWriteOnBoard(t, &fakeCommenterSource{forge: dashboard.ForgeGitHub, commentErr: errors.New("no"), prs: []dashboard.PullRequest{botPR(dashboard.ForgeGitHub, "alrayyes/a", 5, "dependabot[bot]")}},
		true, "", nil, botRebaseURL, `{"forge":"github","fullName":"alrayyes/a","number":5,"action":"rebase"}`)

	require.Len(t, calls, 1)
	assert.Equal(t, "failed", calls[0].Code)
}

func TestUserWrites_ARenovateRebaseIsRecorded(t *testing.T) {
	t.Parallel()

	calls := userWriteOnBoard(t, renovateOnBoard(newBodyEditorSource(dashboard.ForgeGitHub, untickedBody)), true, "", nil, botRebaseURL, writeTargetRebase)

	require.Len(t, calls, 1)
	assert.Equal(t, "renovate_rebase", calls[0].Subject)
}

func TestUserWrites_ARenovateRebaseAlreadyRequestedRecordsNothing(t *testing.T) {
	t.Parallel()

	calls := userWriteOnBoard(t, renovateOnBoard(newBodyEditorSource(dashboard.ForgeGitHub, tickedBody)), true, "", nil, botRebaseURL, writeTargetRebase)

	assert.Empty(t, calls)
}

func TestUserWrites_ACancelledRenovateRebaseIsRecorded(t *testing.T) {
	t.Parallel()

	calls := userWriteOnBoard(t, renovateOnBoard(newBodyEditorSource(dashboard.ForgeGitHub, untickedBody)), true, botRebaseURL, nil, botRebaseURL+"/cancel", writeTarget)

	require.Len(t, calls, 1)
	assert.Equal(t, "cancel_renovate_rebase", calls[0].Subject)
}

func TestUserWrites_ACancelThatFindsTheBoxClearRecordsNothing(t *testing.T) {
	t.Parallel()

	source := renovateOnBoard(newBodyEditorSource(dashboard.ForgeGitHub, untickedBody))
	calls := userWriteOnBoard(t, source, true, botRebaseURL, func() { source.body = untickedBody }, botRebaseURL+"/cancel", writeTarget)

	assert.Empty(t, calls)
}

func TestUserWrites_ADefaultBranchRerunIsRecordedWithNoNumber(t *testing.T) {
	t.Parallel()

	calls := userWrite(t, &fakeBranchRerunSource{forge: dashboard.ForgeGitHub, tracked: []string{"alrayyes/a"}},
		"/api/v1/main-branches/rerun-checks", `{"forge":"github","fullName":"alrayyes/a"}`)

	require.Len(t, calls, 1)
	assert.Equal(t, "rerun_branch_checks", calls[0].Subject)
	assert.Equal(t, map[string]string{"forge": "github", "repo": "alrayyes/a", "initiator": "user"}, calls[0].Attrs)
}

func TestUserWrites_ARenovateRebaseThatNeverReachedTheForgeRecordsNothing(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct{ prelude, path, body string }{
		"rebase": {"", botRebaseURL, writeTargetRebase},
		"cancel": {botRebaseURL, botRebaseURL + "/cancel", writeTarget},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			source := renovateOnBoard(newBodyEditorSource(dashboard.ForgeGitHub, untickedBody))
			fail := func() { source.readErr = errors.New("the body could not be read") }
			if tc.prelude == "" {
				fail()
			}

			assert.Empty(t, userWriteOnBoard(t, source, true, tc.prelude, fail, tc.path, tc.body))
		})
	}
}

func TestUserWrites_ARenovateRebaseTheForgeRefusedIsRecordedAsFailed(t *testing.T) {
	t.Parallel()

	source := renovateOnBoard(newBodyEditorSource(dashboard.ForgeGitHub, untickedBody))
	source.writeErr = errors.New("no")

	calls := userWriteOnBoard(t, source, true, "", nil, botRebaseURL, writeTargetRebase)

	require.Len(t, calls, 1)
	assert.Equal(t, "failed", calls[0].Code)
}

func TestUserWrites_ARerunWithNothingToSendRecordsNothing(t *testing.T) {
	t.Parallel()

	source := &fakeBranchRerunSource{
		forge: dashboard.ForgeGitHub, tracked: []string{"alrayyes/a"},
		err: dashboard.NotSent(&dashboard.ClientError{Kind: dashboard.ForgeErrorConflict, Err: errors.New("nothing to rerun")}),
	}

	assert.Empty(t, userWrite(t, source, "/api/v1/main-branches/rerun-checks", `{"forge":"github","fullName":"alrayyes/a"}`))
}
