package api_test

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strconv"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	settingspkg "github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// stackBoard is a signed-in user whose GitHub board holds a stack of three
// (#5 on main, #6 on #5's branch, #7 on #6's) and an unrelated #9. armed says
// whether #6 has auto-merge on.
func stackBoard(t *testing.T, armed bool) (*httptest.Server, *http.Cookie) {
	t.Helper()

	const token = "sekrit-token" // #nosec G101 -- a fake test fixture, not a real credential
	now := time.Now().UTC()
	on := armed
	pr := func(number int, base, head string) dashboard.PullRequest {
		return dashboard.PullRequest{
			Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a", Number: number, Title: "A change", Author: "alice",
			URL:        "https://github.com/alrayyes/a/pull/" + strconv.Itoa(number),
			BaseBranch: base, HeadBranch: head, HeadSHA: "sha" + strconv.Itoa(number),
			MergeStatus: dashboard.MergeMergeable, CI: dashboard.CISuccess,
			Labels: []dashboard.Label{}, RequestedReviewerLogins: []string{}, CreatedAt: now, UpdatedAt: now,
		}
	}
	armedSix := pr(6, "a", "b")
	armedSix.AutoMergeEnabled = &on
	src := &fakeConfiguredSource{
		health: dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true, RepoCount: 1},
		prs:    []dashboard.PullRequest{pr(5, "main", "a"), armedSix, pr(7, "b", "c"), pr(9, "main", "z")},
	}
	srv, _, _ := newTestServerWithSourcesAndService(t, func(c settingspkg.Credentials) []dashboard.Source {
		if c.GitHubToken != token {
			return nil
		}

		return []dashboard.Source{src}
	})
	cookie, _, _ := registerViaRealCeremony(t, srv)
	resp := doJSON(t, http.MethodPut, srv.URL+"/api/v1/settings", `{"githubToken":"`+token+`"}`, cookie)
	_ = resp.Body.Close()
	require.Equal(t, http.StatusOK, resp.StatusCode)
	require.Eventually(t, func() bool {
		prs, _ := fetchDashboard(t, srv.URL, cookie)["pullRequests"].([]any)

		return len(prs) == 4
	}, pollBudget, 10*time.Millisecond)

	return srv, cookie
}

func startStack(t *testing.T, srv *httptest.Server, cookie *http.Cookie, members string) (int, map[string]any) {
	t.Helper()
	resp := doJSON(t, http.MethodPost, srv.URL+"/api/v1/merge-stack-jobs",
		`{"forge":"github","fullName":"alrayyes/a","members":`+members+`}`, cookie)
	defer func() { _ = resp.Body.Close() }()
	var out map[string]any
	require.NoError(t, json.NewDecoder(resp.Body).Decode(&out))

	return resp.StatusCode, out
}

func TestMergeStackJobs_StartsAJobForAStackOnTheBoard(t *testing.T) {
	t.Parallel()
	srv, cookie := stackBoard(t, false)

	status, body := startStack(t, srv, cookie, "[5,6,7]")

	assert.Equal(t, http.StatusAccepted, status)
	assert.Equal(t, "queued", body["status"])
}

func TestMergeStackJobs_ReadsTheJobBack(t *testing.T) {
	t.Parallel()
	srv, cookie := stackBoard(t, false)
	_, body := startStack(t, srv, cookie, "[5,6,7]")

	resp := doJSON(t, http.MethodGet, srv.URL+"/api/v1/merge-stack-jobs/"+body["id"].(string), "", cookie)
	defer func() { _ = resp.Body.Close() }()
	var got map[string]any
	require.NoError(t, json.NewDecoder(resp.Body).Decode(&got))

	assert.Equal(t, []any{float64(5), float64(6), float64(7)}, got["members"])
}

func TestMergeStackJobs_AnUnknownJobIs404(t *testing.T) {
	t.Parallel()
	srv, cookie := stackBoard(t, false)

	resp := doJSON(t, http.MethodGet, srv.URL+"/api/v1/merge-stack-jobs/nope", "", cookie)
	defer func() { _ = resp.Body.Close() }()

	assert.Equal(t, http.StatusNotFound, resp.StatusCode)
}

func TestMergeStackJobs_AStackAlreadyBeingMergedIs409(t *testing.T) {
	t.Parallel()
	srv, cookie := stackBoard(t, false)
	startStack(t, srv, cookie, "[5,6,7]")

	status, _ := startStack(t, srv, cookie, "[5,6,7]")

	assert.Equal(t, http.StatusConflict, status)
}

func TestMergeStackJobs_MembersThatAreNotTheWholeStackAreRefused(t *testing.T) {
	t.Parallel()
	srv, cookie := stackBoard(t, false)

	status, _ := startStack(t, srv, cookie, "[6,5,7]")

	assert.Equal(t, http.StatusBadRequest, status)
}

func TestMergeStackJobs_AMemberNotOnTheBoardIs404(t *testing.T) {
	t.Parallel()
	srv, cookie := stackBoard(t, false)

	status, _ := startStack(t, srv, cookie, "[5,6,8]")

	assert.Equal(t, http.StatusNotFound, status)
}

func TestMergeStackJobs_AChildWithAutoMergeArmedIsRefusedAsNotMergeable(t *testing.T) {
	t.Parallel()
	srv, cookie := stackBoard(t, true)

	status, body := startStack(t, srv, cookie, "[5,6,7]")

	assert.Equal(t, http.StatusConflict, status)
	assert.Equal(t, "not_mergeable", body["code"])
}
