package api_test

import (
	"fmt"
	"net/http"
	"strings"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const (
	seenHead  = "1111111111111111111111111111111111111111"
	movedHead = "2222222222222222222222222222222222222222"
)

func postMergeAtHead(t *testing.T, srvURL string, cookie *http.Cookie, head string) (int, map[string]string) {
	t.Helper()
	body := fmt.Sprintf(`{"forge":"github","fullName":"alrayyes/a","number":5,"expectedHeadSha":%q}`, head)
	req, err := http.NewRequest(http.MethodPost, srvURL+"/api/v1/pull-requests/merge", strings.NewReader(body))
	require.NoError(t, err)
	req.AddCookie(cookie)
	req.Header.Set("Content-Type", "application/json")
	resp, err := testClient(t).Do(req)
	require.NoError(t, err)
	defer func() { _ = resp.Body.Close() }()

	got := map[string]string{}
	if resp.StatusCode != http.StatusNoContent {
		require.NoError(t, readJSON(resp, &got))
	}

	return resp.StatusCode, got
}

func TestPullRequestMerge_ExpectedHead_ReachesTheForge(t *testing.T) {
	t.Parallel()

	source := &fakePullRequestMergerSource{forge: dashboard.ForgeGitHub}
	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, source)

	postMergeAtHead(t, srvURL, cookie, seenHead)

	assert.Equal(t, seenHead, source.lastHead)
}

func TestPullRequestMerge_ForgeSaysTheHeadMoved_Answers409HeadMoved(t *testing.T) {
	t.Parallel()

	// An unclassified refusal would be a 502: a moved head is a 409.
	source := &fakePullRequestMergerSource{
		forge:    dashboard.ForgeGitHub,
		mergeErr: fmt.Errorf("%w: %w", dashboard.ErrHeadMoved, assert.AnError),
	}
	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, source)

	status, body := postMergeAtHead(t, srvURL, cookie, seenHead)

	assert.Equal(t, http.StatusConflict, status)
	assert.Equal(t, "head_moved", body["code"])
	assert.Contains(t, body["message"], "branch changed")
}

func TestPullRequestMerge_OverlongExpectedHead_Is400(t *testing.T) {
	t.Parallel()

	source := &fakePullRequestMergerSource{forge: dashboard.ForgeGitHub}
	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, source)

	status, _ := postMergeAtHead(t, srvURL, cookie, strings.Repeat("a", 65))

	assert.Equal(t, http.StatusBadRequest, status)
}

func TestPullRequestMerge_BlockedRowOnANewerHead_SaysTheHeadMoved(t *testing.T) {
	t.Parallel()

	srv, cookie, src := eligibilityBoard(t, dashboard.PullRequest{
		Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a", Number: 5, Draft: true,
		MergeStatus: dashboard.MergeMergeable, CI: dashboard.CISuccess, HeadSHA: movedHead,
	})

	_, body := postMergeAtHead(t, srv.URL, cookie, seenHead)

	assert.Equal(t, "head_moved", body["code"])
	assert.Zero(t, src.merges.Load(), "the forge must not be asked")
}

func TestPullRequestMerge_BlockedRowOnTheSameHead_KeepsItsReason(t *testing.T) {
	t.Parallel()

	srv, cookie, _ := eligibilityBoard(t, dashboard.PullRequest{
		Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a", Number: 5, Draft: true,
		MergeStatus: dashboard.MergeMergeable, CI: dashboard.CISuccess, HeadSHA: seenHead,
	})

	_, body := postMergeAtHead(t, srv.URL, cookie, seenHead)

	assert.Equal(t, "not_mergeable", body["code"])
}
