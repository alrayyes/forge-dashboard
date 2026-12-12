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
	sink := &eventSink{}
	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, source, func(d *api.Deps) { d.ServerEvents = sink })
	resp := doJSON(t, http.MethodPost, srvURL+path, body, cookie)
	_ = resp.Body.Close()

	return forgeCallEvents(sink)
}

const writeTarget = `{"forge":"github","fullName":"alrayyes/a","number":5}`

func TestUserWrites_ADependabotCommandNamesTheCommand(t *testing.T) {
	t.Parallel()

	for _, command := range []string{"rebase", "recreate"} {
		t.Run(command, func(t *testing.T) {
			t.Parallel()

			calls := userWrite(t, &fakeCommenterSource{forge: dashboard.ForgeGitHub}, "/api/v1/pull-requests/dependabot-action",
				`{"forge":"github","fullName":"alrayyes/a","number":5,"action":"`+command+`"}`)

			require.Len(t, calls, 1)
			assert.Equal(t, "dependabot", calls[0].Subject)
			assert.Equal(t, map[string]string{"forge": "github", "repo": "alrayyes/a", "number": "5", "command": command, "initiator": "user"}, calls[0].Attrs)
		})
	}
}

func TestUserWrites_AFailedDependabotCommandIsRecordedAsFailed(t *testing.T) {
	t.Parallel()

	calls := userWrite(t, &fakeCommenterSource{forge: dashboard.ForgeGitHub, commentErr: errors.New("no")},
		"/api/v1/pull-requests/dependabot-action", `{"forge":"github","fullName":"alrayyes/a","number":5,"action":"rebase"}`)

	require.Len(t, calls, 1)
	assert.Equal(t, "failed", calls[0].Code)
}

func TestUserWrites_ARenovateRebaseIsRecorded(t *testing.T) {
	t.Parallel()

	calls := userWrite(t, newBodyEditorSource(dashboard.ForgeGitHub, untickedBody), "/api/v1/pull-requests/renovate-rebase", writeTarget)

	require.Len(t, calls, 1)
	assert.Equal(t, "renovate_rebase", calls[0].Subject)
}

func TestUserWrites_ARenovateRebaseAlreadyRequestedRecordsNothing(t *testing.T) {
	t.Parallel()

	calls := userWrite(t, newBodyEditorSource(dashboard.ForgeGitHub, tickedBody), "/api/v1/pull-requests/renovate-rebase", writeTarget)

	assert.Empty(t, calls)
}

func TestUserWrites_ACancelledRenovateRebaseIsRecorded(t *testing.T) {
	t.Parallel()

	calls := userWrite(t, newBodyEditorSource(dashboard.ForgeGitHub, tickedBody), "/api/v1/pull-requests/renovate-rebase/cancel", writeTarget)

	require.Len(t, calls, 1)
	assert.Equal(t, "cancel_renovate_rebase", calls[0].Subject)
}

func TestUserWrites_ACancelThatFindsTheBoxClearRecordsNothing(t *testing.T) {
	t.Parallel()

	calls := userWrite(t, newBodyEditorSource(dashboard.ForgeGitHub, untickedBody), "/api/v1/pull-requests/renovate-rebase/cancel", writeTarget)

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

	for name, path := range map[string]string{
		"rebase": "/api/v1/pull-requests/renovate-rebase",
		"cancel": "/api/v1/pull-requests/renovate-rebase/cancel",
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			source := newBodyEditorSource(dashboard.ForgeGitHub, tickedBody)
			source.readErr = errors.New("the body could not be read")

			assert.Empty(t, userWrite(t, source, path, writeTarget))
		})
	}
}

func TestUserWrites_ARenovateRebaseTheForgeRefusedIsRecordedAsFailed(t *testing.T) {
	t.Parallel()

	source := newBodyEditorSource(dashboard.ForgeGitHub, untickedBody)
	source.writeErr = errors.New("no")

	calls := userWrite(t, source, "/api/v1/pull-requests/renovate-rebase", writeTarget)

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
