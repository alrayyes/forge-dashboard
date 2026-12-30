package api_test

import (
	"context"
	"net/http"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func waitingApproval(sha string, runs ...int64) *dashboard.Approval {
	a := &dashboard.Approval{}
	for _, id := range runs {
		a.Runs = append(a.Runs, dashboard.ApprovalRun{RunID: id, Name: "ci", HeadSHA: sha})
	}

	return a
}

// approvalBoard shows pull request 4 and the default branch of alrayyes/a, each
// with runs waiting for an approval.
func approvalBoard(t *testing.T) (*approveSource, string, *http.Cookie) {
	t.Helper()
	src := newApproveSource(nil)
	src.prs = []dashboard.PullRequest{{
		Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a", Number: 4, Title: "x", Approval: waitingApproval("abc123", 77, 78),
	}}
	src.branches = []dashboard.MainBranch{{
		Forge: dashboard.ForgeGitHub, FullName: "alrayyes/a", Branch: "main", Approval: waitingApproval("def456", 90),
	}}
	srv, cookie := approveBoard(t, src)

	return src, srv.URL, cookie
}

// approvalOf is the approval of the one row of list, "pullRequests" or
// "mainBranches".
func approvalOf(t *testing.T, body map[string]any, list string) map[string]any {
	t.Helper()
	rows, _ := body[list].([]any)
	if page, ok := body[list].(map[string]any); ok {
		rows, _ = page["branches"].([]any)
	}
	require.Len(t, rows, 1, list)
	row, _ := rows[0].(map[string]any)
	got, _ := row["approval"].(map[string]any)

	return got
}

func TestDashboard_ApprovalLines_AreCountedAndNamed(t *testing.T) {
	t.Parallel()
	_, url, cookie := approvalBoard(t)

	waitForNeedsYou(t, url, cookie, needsYouCount{Total: 2, Urgent: 0, Unread: []string{}})
	body := fetchDashboard(t, url, cookie)

	assert.Equal(t, "pr:4@abc123", approvalOf(t, body, "pullRequests")["hideId"])
	assert.Equal(t, "branch:main@def456", approvalOf(t, body, "mainBranches")["hideId"])
}

func TestDashboard_AHiddenApprovalLine_IsNotCounted(t *testing.T) {
	t.Parallel()
	_, url, cookie := approvalBoard(t)
	waitForNeedsYou(t, url, cookie, needsYouCount{Total: 2, Urgent: 0, Unread: []string{}})

	resp := doJSON(t, http.MethodPost, url+"/api/v1/needs-you/hide",
		`{"items":[{"kind":"approval","forge":"github","fullName":"alrayyes/a","id":"pr:4@abc123"}]}`, cookie)
	_ = resp.Body.Close()
	require.Equal(t, http.StatusNoContent, resp.StatusCode)

	body := fetchDashboard(t, url, cookie)
	got, ok := needsYouOf(body)
	require.True(t, ok)
	assert.Equal(t, 1, got.Total)
	assert.Equal(t, true, approvalOf(t, body, "pullRequests")["hidden"])
	assert.Nil(t, approvalOf(t, body, "mainBranches")["hidden"])
}

func TestDashboard_AnApprovedRun_LeavesItsLine(t *testing.T) {
	t.Parallel()
	_, url, cookie := approvalBoard(t)
	waitForNeedsYou(t, url, cookie, needsYouCount{Total: 2, Urgent: 0, Unread: []string{}})

	status, _ := postApproveRun(t, url, cookie, "", `{"forge":"github","fullName":"alrayyes/a","runId":90,"expectedHeadSha":"def456"}`)
	require.Equal(t, http.StatusNoContent, status)

	body := fetchDashboard(t, url, cookie)
	got, ok := needsYouOf(body)
	require.True(t, ok)
	assert.Equal(t, 1, got.Total)
	assert.Nil(t, approvalOf(t, body, "mainBranches"))
}

func TestDashboard_AHiddenApprovalLine_ComesBackAfterANewPush(t *testing.T) {
	t.Parallel()
	src, url, cookie := approvalBoard(t)
	waitForNeedsYou(t, url, cookie, needsYouCount{Total: 2, Urgent: 0, Unread: []string{}})
	resp := doJSON(t, http.MethodPost, url+"/api/v1/needs-you/hide",
		`{"items":[{"kind":"approval","forge":"github","fullName":"alrayyes/a","id":"pr:4@abc123"}]}`, cookie)
	_ = resp.Body.Close()
	require.Equal(t, http.StatusNoContent, resp.StatusCode)
	waitForNeedsYou(t, url, cookie, needsYouCount{Total: 1, Urgent: 0, Unread: []string{}})

	src.push("fedcba", 99)
	refresh := doJSON(t, http.MethodPost, url+"/api/v1/dashboard/refresh", "", cookie)
	_ = refresh.Body.Close()

	waitForNeedsYou(t, url, cookie, needsYouCount{Total: 2, Urgent: 0, Unread: []string{}})
}

// push is a new commit on pull request 4, with a run waiting on it.
func (s *approveSource) push(sha string, run int64) {
	s.mu.Lock()
	defer s.mu.Unlock()
	pr := s.prs[0]
	pr.Approval = waitingApproval(sha, run)
	s.prs = []dashboard.PullRequest{pr}
}

// Fetch reads the rows push may have replaced.
func (s *approveSource) Fetch(ctx context.Context) dashboard.Result {
	s.mu.Lock()
	defer s.mu.Unlock()

	return s.cancelSource.Fetch(ctx)
}
