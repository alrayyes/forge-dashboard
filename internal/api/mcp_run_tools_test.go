package api_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// The run tools run the handlers of POST /api/v1/main-branches/rerun-checks and
// /api/v1/checks/cancel-run.

func TestMCP_RerunMainBranchChecks(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name, fullName, refusal string
		want                    []string
	}{
		{"a tracked branch is rerun", "alrayyes/tempus-fugit", "", []string{"alrayyes/tempus-fugit"}},
		{"an untracked one is refused", "alrayyes/elsewhere", "isn't tracked", nil},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			source := &fakeBranchRerunSource{forge: dashboard.ForgeGitHub, tracked: []string{"alrayyes/tempus-fugit"}}
			srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, source)
			session := connectMCP(t, srvURL, createAPIToken(t, srvURL, cookie))

			result := callTool(t, session, "rerun_main_branch_checks", map[string]any{"forge": "github", "fullName": tc.fullName})

			assert.Equal(t, tc.refusal != "", result.IsError, "%v", result.Content)
			if tc.refusal != "" {
				assert.Contains(t, toolText(t, result), tc.refusal)
			}
			assert.Equal(t, tc.want, source.called)
			assertDestructive(t, session, map[string]bool{"rerun_main_branch_checks": false})
		})
	}
}

func TestMCP_CancelWorkflowRun(t *testing.T) {
	t.Parallel()

	srv, cookie, src := cancelBoard(t, nil)
	session := connectMCP(t, srv.URL, createAPIToken(t, srv.URL, cookie))

	refused := callTool(t, session, "cancel_workflow_run",
		map[string]any{"forge": "github", "fullName": "alrayyes/elsewhere", "runId": 77})

	require.True(t, refused.IsError)
	assert.Contains(t, toolText(t, refused), "unknown: that repository isn't tracked")
	assert.Empty(t, src.calls())

	done := callTool(t, session, "cancel_workflow_run",
		map[string]any{"forge": "github", "fullName": "alrayyes/a", "runId": 77})

	require.False(t, done.IsError, "%v", done.Content)
	assert.Equal(t, []string{"alrayyes/a:77"}, src.calls())
	assertDestructive(t, session, map[string]bool{"cancel_workflow_run": true})
}
