package api_test

import (
	"net/http"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// deploymentBoard is approvalBoard with deployment waits of runs on the default
// branch row: 77 is on pull request 4's line, 90 on the branch's, 300 on none.
func deploymentBoard(t *testing.T, runs ...int64) (string, *http.Cookie) {
	t.Helper()
	src := newApproveSource(nil)
	src.prs = []dashboard.PullRequest{{
		Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a", Number: 4, Title: "x", Approval: waitingApproval("abc123", 77),
	}}
	row := dashboard.MainBranch{
		Forge: dashboard.ForgeGitHub, FullName: "alrayyes/a", Branch: "main", Approval: waitingApproval("def456", 90),
	}
	for _, run := range runs {
		row.DeploymentApprovals = append(row.DeploymentApprovals, *waitingApproval("fedcba", run))
	}
	src.branches = []dashboard.MainBranch{row}
	srv, cookie := approveBoard(t, src)

	return srv.URL, cookie
}

func deploymentLinesOf(t *testing.T, body map[string]any) []any {
	t.Helper()
	rows, _ := body["mainBranches"].(map[string]any)["branches"].([]any)
	require.Len(t, rows, 1)
	lines, _ := rows[0].(map[string]any)["deploymentApprovals"].([]any)

	return lines
}

func TestDashboard_ADeploymentLine_IsCountedAndNamed(t *testing.T) {
	t.Parallel()
	url, cookie := deploymentBoard(t, 300)

	waitForNeedsYou(t, url, cookie, needsYouCount{Total: 3, Urgent: 3, Unread: []string{}})
	lines := deploymentLinesOf(t, fetchDashboard(t, url, cookie))

	require.Len(t, lines, 1)
	assert.Equal(t, "deployment:300@fedcba", lines[0].(map[string]any)["hideId"])
}

func TestDashboard_ARunAlreadyOnALine_IsListedOnce(t *testing.T) {
	t.Parallel()
	url, cookie := deploymentBoard(t, 77, 90)

	waitForNeedsYou(t, url, cookie, needsYouCount{Total: 2, Urgent: 2, Unread: []string{}})

	assert.Empty(t, deploymentLinesOf(t, fetchDashboard(t, url, cookie)))
}

func TestDashboard_ADeploymentLine_CanBeHiddenAndLeavesOnApproval(t *testing.T) {
	t.Parallel()
	url, cookie := deploymentBoard(t, 300, 301)
	waitForNeedsYou(t, url, cookie, needsYouCount{Total: 4, Urgent: 4, Unread: []string{}})

	resp := doJSON(t, http.MethodPost, url+"/api/v1/needs-you/hide",
		`{"items":[{"kind":"approval","forge":"github","fullName":"alrayyes/a","id":"deployment:300@fedcba"}]}`, cookie)
	_ = resp.Body.Close()
	require.Equal(t, http.StatusNoContent, resp.StatusCode)
	waitForNeedsYou(t, url, cookie, needsYouCount{Total: 3, Urgent: 3, Unread: []string{}})

	status, _ := postApproveRun(t, url, cookie, "", `{"forge":"github","fullName":"alrayyes/a","runId":301,"expectedHeadSha":"fedcba"}`)
	require.Equal(t, http.StatusNoContent, status)

	waitForNeedsYou(t, url, cookie, needsYouCount{Total: 2, Urgent: 2, Unread: []string{}})
	assert.Len(t, deploymentLinesOf(t, fetchDashboard(t, url, cookie)), 1, "the hidden one stays listed")
}
