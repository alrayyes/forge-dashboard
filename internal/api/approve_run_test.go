package api_test

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	settingspkg "github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// approveSource records each run it is asked to approve.
type approveSource struct {
	cancelSource
	approveErr error
	approved   []string
}

func (s *approveSource) ApproveRun(_ context.Context, owner, name string, a dashboard.RunApproval) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.approved = append(s.approved, fmt.Sprintf("%s/%s:%d#%d@%s", owner, name, a.RunID, a.Number, a.HeadSHA))

	if s.approveErr == nil {
		s.stopListing(a.RunID)
	}

	return s.approveErr
}

// stopListing takes an approved run off the rows the source reads, as a forge
// does. The caller holds s.mu.
func (s *approveSource) stopListing(run int64) {
	without := func(a *dashboard.Approval) *dashboard.Approval {
		if a == nil {
			return nil
		}
		runs := slices.DeleteFunc(slices.Clone(a.Runs), func(r dashboard.ApprovalRun) bool { return r.RunID == run })
		if len(runs) == 0 {
			return nil
		}

		return &dashboard.Approval{Runs: runs}
	}
	s.prs = slices.Clone(s.prs)
	for i := range s.prs {
		s.prs[i].Approval = without(s.prs[i].Approval)
	}
	s.branches = slices.Clone(s.branches)
	for i := range s.branches {
		s.branches[i].Approval = without(s.branches[i].Approval)
		s.branches[i].DeploymentApprovals = slices.DeleteFunc(slices.Clone(s.branches[i].DeploymentApprovals),
			func(a dashboard.Approval) bool { return without(&a) == nil })
	}
}

func (s *approveSource) approvals() []string {
	s.mu.Lock()
	defer s.mu.Unlock()

	return append([]string(nil), s.approved...)
}

func approveBoard(t *testing.T, src dashboard.Source) (*httptest.Server, *http.Cookie) {
	t.Helper()

	const token = "sekrit-token" // #nosec G101 -- a fake test fixture, not a real credential
	srv := newTestServerWithSources(t, func(c settingspkg.Credentials) []dashboard.Source {
		if c.ForgejoURL != "https://"+token+".test" {
			return nil
		}

		return []dashboard.Source{src}
	})
	cookie, _, _ := registerViaRealCeremony(t, srv)
	resp := doJSON(t, http.MethodPut, srv.URL+"/api/v1/settings", `{"forgejoUrl":"https://`+token+`.test"}`, cookie)
	_ = resp.Body.Close()
	require.Equal(t, http.StatusOK, resp.StatusCode)

	return srv, cookie
}

func newApproveSource(approveErr error) *approveSource {
	src := &approveSource{approveErr: approveErr}
	src.health = dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true, RepoCount: 1}
	src.repos = []dashboard.Repo{{Forge: dashboard.ForgeGitHub, FullName: "alrayyes/a"}}

	return src
}

func postApproveRun(t *testing.T, srvURL string, cookie *http.Cookie, apiToken, body string) (int, string) {
	t.Helper()

	req, err := http.NewRequest(http.MethodPost, srvURL+"/api/v1/checks/approve-run", strings.NewReader(body))
	require.NoError(t, err)
	if cookie != nil {
		req.AddCookie(cookie)
	}
	if apiToken != "" {
		req.Header.Set("Authorization", "Bearer "+apiToken)
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := testClient(t).Do(req)
	require.NoError(t, err)
	defer func() { _ = resp.Body.Close() }()
	raw, err := io.ReadAll(resp.Body)
	require.NoError(t, err)

	return resp.StatusCode, string(raw)
}

const approveBody = `{"forge":"github","fullName":"alrayyes/a","runId":77,"expectedHeadSha":"abc123"}`

func TestApproveRun_ApprovesTheRun_AndAnswers204(t *testing.T) {
	t.Parallel()
	src := newApproveSource(nil)
	srv, cookie := approveBoard(t, src)

	status, _ := postApproveRun(t, srv.URL, cookie, "", approveBody)

	require.Equal(t, http.StatusNoContent, status)
	assert.Equal(t, []string{"alrayyes/a:77#0@abc123"}, src.approvals())
}

func TestApproveRun_SaysWhy_WhenItIsRefused(t *testing.T) {
	t.Parallel()
	cases := map[string]struct {
		err    error
		status int
		want   string
	}{
		"not a reviewer": {&dashboard.ApprovalNotAllowedError{Reason: "Only a required reviewer can approve this."}, http.StatusForbidden, "Only a required reviewer can approve this."},
		"another commit": {&dashboard.ApprovalStaleError{Reason: "That run is for an older commit."}, http.StatusConflict, `"code":"head_moved"`},
		"the forge":      {&dashboard.ClientError{Kind: dashboard.ForgeErrorUnauthorized, Err: errors.New("Resource not accessible by integration")}, http.StatusForbidden, `"code":"permission"`},
	}
	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			srv, cookie := approveBoard(t, newApproveSource(tc.err))

			status, body := postApproveRun(t, srv.URL, cookie, "", approveBody)

			assert.Equal(t, tc.status, status)
			assert.Contains(t, body, tc.want)
		})
	}
}

func TestApproveRun_RefusesWithoutAskingTheForge(t *testing.T) {
	t.Parallel()
	src := newApproveSource(nil)
	srv, cookie := approveBoard(t, src)
	apiToken := createTestAPIToken(t, srv.URL, cookie)

	for name, tc := range map[string]struct {
		cookie      *http.Cookie
		token, body string
		status      int
	}{
		"signed out":     {nil, "", approveBody, http.StatusUnauthorized},
		"an API token":   {nil, apiToken, approveBody, http.StatusForbidden},
		"no run":         {cookie, "", `{"forge":"github","fullName":"alrayyes/a"}`, http.StatusBadRequest},
		"a bad name":     {cookie, "", `{"forge":"github","fullName":"a","runId":77,"expectedHeadSha":"abc123"}`, http.StatusBadRequest},
		"a huge number":  {cookie, "", `{"forge":"github","fullName":"alrayyes/a","runId":77,"expectedHeadSha":"abc123","number":9999999999}`, http.StatusBadRequest},
		"no head":        {cookie, "", `{"forge":"github","fullName":"alrayyes/a","runId":77}`, http.StatusBadRequest},
		"a huge head":    {cookie, "", `{"forge":"github","fullName":"alrayyes/a","runId":77,"expectedHeadSha":"` + strings.Repeat("a", 65) + `"}`, http.StatusBadRequest},
		"untracked repo": {cookie, "", `{"forge":"github","fullName":"alrayyes/elsewhere","runId":77,"expectedHeadSha":"abc123"}`, http.StatusNotFound},
	} {
		status, body := postApproveRun(t, srv.URL, tc.cookie, tc.token, tc.body)
		assert.Equal(t, tc.status, status, "%s: %s", name, body)
	}
	assert.Empty(t, src.approvals())
}

func TestApproveRun_Answers400_WhenTheForgeCannotApprove(t *testing.T) {
	t.Parallel()
	src := &cancelSource{}
	src.health = dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true, RepoCount: 1}
	src.repos = []dashboard.Repo{{Forge: dashboard.ForgeGitHub, FullName: "alrayyes/a"}}
	srv, cookie := approveBoard(t, src)

	status, body := postApproveRun(t, srv.URL, cookie, "", approveBody)

	assert.Equal(t, http.StatusBadRequest, status)
	assert.Contains(t, body, "approving a run")
}
