package api_test

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	settingspkg "github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// mergeCountingSource lists one pull request and counts merge calls, so a
// test can tell a refusal made by the server from one made by the forge.
type mergeCountingSource struct {
	fakeConfiguredSource
	merges  atomic.Int32
	updates atomic.Int32
	// updateErr, when set, is what UpdateBranch refuses with.
	updateErr error
	mu        sync.Mutex
	// hold, when set, parks Fetch until it is closed.
	hold chan struct{}
}

// Fetch answers what the forge would now: like the Forgejo client, it keeps a
// refusal that named a conflict for as long as the pull request stays put. It
// waits first while reads are held.
func (s *mergeCountingSource) Fetch(ctx context.Context) dashboard.Result {
	s.mu.Lock()
	hold := s.hold
	s.mu.Unlock()
	if hold != nil {
		<-hold
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	res := s.fakeConfiguredSource.Fetch(ctx)
	// A copy, so the board never shares memory with what the fake changes
	// later: only the handler's own amend can put a confirmed row there.
	res.PullRequests = slices.Clone(res.PullRequests)

	return res
}

func (s *mergeCountingSource) rememberNamedConflict(err error) {
	if clientErr, ok := errors.AsType[*dashboard.ClientError](err); !ok || !clientErr.ConflictNamed {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	rows := slices.Clone(s.prs)
	for i := range rows {
		confirmed := true
		rows[i].ConflictConfirmed = &confirmed
	}
	s.prs = rows
}

// holdReadsAfterUpToDate parks every later read of the forge once it has refused
// an update for having nothing to catch up on. The forge keeps saying behind, so
// the board can only read as not behind if the handler recorded the refusal
// itself; no read can land in between and mask a missing call. release lets the
// parked reads go.
func (s *mergeCountingSource) holdReadsAfterUpToDate(err error) {
	refusal := dashboard.ClassifyActionRefusalFor(dashboard.PullRequestActionUpdateBranch, err, nil)
	if refusal.Code != dashboard.ActionAlreadyUpToDate {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.hold = make(chan struct{})
}

func (s *mergeCountingSource) release() {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.hold != nil {
		close(s.hold)
		s.hold = nil
	}
}

func (s *mergeCountingSource) UpdateBranch(context.Context, string, string, int) (bool, error) {
	s.updates.Add(1)
	if s.updateErr != nil {
		s.rememberNamedConflict(s.updateErr)
		s.holdReadsAfterUpToDate(s.updateErr)

		return false, s.updateErr
	}

	return true, nil
}

func (s *mergeCountingSource) MergePullRequest(context.Context, string, string, int, string) error {
	s.merges.Add(1)

	return nil
}

func eligibilityBoard(t *testing.T, pr dashboard.PullRequest) (*httptest.Server, *http.Cookie, *mergeCountingSource) {
	t.Helper()

	return eligibilityBoardRefusing(t, pr, nil)
}

// eligibilityBoardRefusing is eligibilityBoard with a forge that refuses every
// Update branch with updateErr.
func eligibilityBoardRefusing(t *testing.T, pr dashboard.PullRequest, updateErr error) (*httptest.Server, *http.Cookie, *mergeCountingSource) {
	t.Helper()

	return eligibilityBoardWrapped(t, pr, updateErr, func(src *mergeCountingSource) dashboard.Source { return src })
}

// eligibilityBoardWrapped is eligibilityBoardRefusing with the source the
// server sees chosen by wrap, to put a probe in front of the forge.
func eligibilityBoardWrapped(t *testing.T, pr dashboard.PullRequest, updateErr error, wrap func(*mergeCountingSource) dashboard.Source) (*httptest.Server, *http.Cookie, *mergeCountingSource) {
	t.Helper()

	const token = "sekrit-token" // #nosec G101 -- a fake test fixture, not a real credential
	src := &mergeCountingSource{
		health: dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true, RepoCount: 1},
		prs:    []dashboard.PullRequest{pr},

		updateErr: updateErr,
	}
	srv := newTestServerWithSources(t, func(c settingspkg.Credentials) []dashboard.Source {
		if c.ForgejoURL != "https://"+token+".test" {
			return nil
		}

		return []dashboard.Source{wrap(src)}
	})
	cookie, _, _ := registerViaRealCeremony(t, srv)

	req, err := http.NewRequest(http.MethodPut, srv.URL+"/api/v1/settings", strings.NewReader(`{"forgejoUrl":"https://`+token+`.test"}`))
	require.NoError(t, err)
	req.AddCookie(cookie)
	req.Header.Set("Content-Type", "application/json")
	resp, err := testClient(t).Do(req)
	require.NoError(t, err)
	_ = resp.Body.Close()
	require.Equal(t, http.StatusOK, resp.StatusCode)

	require.Eventually(t, func() bool {
		prs, _ := fetchDashboardWith(t, srv.URL, cookie, "?includeDrafts=true")["pullRequests"].([]any)

		return len(prs) == 1
	}, pollBudget, 10*time.Millisecond)

	t.Cleanup(src.release)

	return srv, cookie, src
}

func TestPullRequestMerge_RefusesWhatAllowedActionsBlocks_WithoutAskingTheForge(t *testing.T) {
	t.Parallel()

	srv, cookie, src := eligibilityBoard(t, dashboard.PullRequest{
		Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a", Number: 5, Draft: true,
		MergeStatus: dashboard.MergeMergeable, CI: dashboard.CISuccess,
	})

	resp := postMergePullRequest(t, srv.URL, cookie, "github", "alrayyes/a", 5)
	defer func() { _ = resp.Body.Close() }()
	body, err := io.ReadAll(resp.Body)
	require.NoError(t, err)

	assert.Equal(t, http.StatusConflict, resp.StatusCode, string(body))
	var got map[string]any
	require.NoError(t, json.Unmarshal(body, &got))
	assert.Equal(t, "not_mergeable", got["code"])
	assert.NotEmpty(t, got["message"])
	assert.Zero(t, src.merges.Load(), "the forge must not be asked")
}

func TestPullRequestMerge_StillMergesWhatAllowedActionsOffers(t *testing.T) {
	t.Parallel()

	srv, cookie, src := eligibilityBoard(t, dashboard.PullRequest{
		Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a", Number: 5,
		MergeStatus: dashboard.MergeMergeable, CI: dashboard.CISuccess,
	})

	resp := postMergePullRequest(t, srv.URL, cookie, "github", "alrayyes/a", 5)
	_ = resp.Body.Close()

	assert.Equal(t, http.StatusNoContent, resp.StatusCode)
	assert.Equal(t, int32(1), src.merges.Load())
}

func TestPullRequestUpdateBranch_RefusesWhatAllowedActionsDoesNotOffer_WithoutAskingTheForge(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct {
		pr       dashboard.PullRequest
		wantCode string
	}{
		"not behind": {
			pr:       dashboard.PullRequest{Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a", Number: 5, MergeStatus: dashboard.MergeMergeable, CI: dashboard.CISuccess},
			wantCode: "already_up_to_date",
		},
		"behind with a conflict": {
			pr:       dashboard.PullRequest{Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a", Number: 5, Behind: true, MergeStatus: dashboard.MergeConflicting},
			wantCode: "conflict",
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			srv, cookie, src := eligibilityBoard(t, tc.pr)

			resp := postUpdatePullRequestBranch(t, srv.URL, cookie, "github", "alrayyes/a", 5)
			defer func() { _ = resp.Body.Close() }()
			body, err := io.ReadAll(resp.Body)
			require.NoError(t, err)

			assert.Equal(t, http.StatusConflict, resp.StatusCode, string(body))
			var got map[string]any
			require.NoError(t, json.Unmarshal(body, &got))
			assert.Equal(t, tc.wantCode, got["code"])
			assert.Zero(t, src.updates.Load(), "the forge must not be asked")
		})
	}
}

func TestPullRequestUpdateBranch_StillUpdatesABehindPullRequest(t *testing.T) {
	t.Parallel()

	srv, cookie, src := eligibilityBoard(t, dashboard.PullRequest{
		Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a", Number: 5, Behind: true, MergeStatus: dashboard.MergeUnknown,
	})

	resp := postUpdatePullRequestBranch(t, srv.URL, cookie, "github", "alrayyes/a", 5)
	_ = resp.Body.Close()

	assert.Equal(t, http.StatusAccepted, resp.StatusCode)
	assert.Equal(t, int32(1), src.updates.Load())
}

// An empty pull request no longer lists merge (#1375), so a client that still
// shows Merge and posts it gets the real reason, not "doesn't apply".
func TestPullRequestMerge_OnAnEmptyPullRequestSaysThereIsNothingToMerge_WithoutAskingTheForge(t *testing.T) {
	t.Parallel()

	srv, cookie, src := eligibilityBoard(t, dashboard.PullRequest{
		Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a", Number: 5, Empty: true,
		MergeStatus: dashboard.MergeMergeable, CI: dashboard.CISuccess,
	})

	resp := postMergePullRequest(t, srv.URL, cookie, "github", "alrayyes/a", 5)
	defer func() { _ = resp.Body.Close() }()
	body, err := io.ReadAll(resp.Body)
	require.NoError(t, err)

	assert.Equal(t, http.StatusConflict, resp.StatusCode, string(body))
	var got map[string]any
	require.NoError(t, json.Unmarshal(body, &got))
	assert.Equal(t, "already_up_to_date", got["code"])
	assert.Contains(t, got["message"], "Nothing to merge")
	assert.Zero(t, src.merges.Load(), "the forge must not be asked")
}

// A refused Update branch on a conflict is the forge confirming it, so the next
// snapshot says so instead of asking again.
func TestPullRequestUpdateBranch_RefusedOnAConflict_ConfirmsTheConflictOnTheBoard(t *testing.T) {
	t.Parallel()

	unconfirmed := false
	srv, cookie, _ := eligibilityBoardRefusing(t, dashboard.PullRequest{
		Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a", Number: 5, Behind: true,
		MergeStatus: dashboard.MergeConflicting, ConflictConfirmed: &unconfirmed,
	}, &dashboard.ClientError{Kind: dashboard.ForgeErrorConflict, Err: assert.AnError, ConflictNamed: true})

	resp := postUpdatePullRequestBranch(t, srv.URL, cookie, "github", "alrayyes/a", 5)
	_ = resp.Body.Close()
	require.Equal(t, http.StatusConflict, resp.StatusCode)

	assert.Equal(t, true, conflictConfirmedOnBoard(t, srv.URL, cookie))
}

// A 409 that never named a conflict proves nothing, and a later fetch would
// take the hint back, so the row keeps asking.
func TestPullRequestUpdateBranch_RefusedWithoutNamingAConflict_LeavesTheRowUnconfirmed(t *testing.T) {
	t.Parallel()

	unconfirmed := false
	srv, cookie, _ := eligibilityBoardRefusing(t, dashboard.PullRequest{
		Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a", Number: 5, Behind: true,
		MergeStatus: dashboard.MergeConflicting, ConflictConfirmed: &unconfirmed,
	}, &dashboard.ClientError{Kind: dashboard.ForgeErrorConflict, Err: assert.AnError})

	resp := postUpdatePullRequestBranch(t, srv.URL, cookie, "github", "alrayyes/a", 5)
	_ = resp.Body.Close()
	require.Equal(t, http.StatusConflict, resp.StatusCode)

	assert.Equal(t, false, conflictConfirmedOnBoard(t, srv.URL, cookie))
}

// stateProbe reads the board when the handler re-reads the pull request to
// explain a refusal, which happens before the answer is written.
type stateProbe struct {
	*mergeCountingSource
	onRead func()
}

func (p *stateProbe) ReadPullRequestState(context.Context, string, string, int) (dashboard.PullRequestState, error) {
	p.onRead()

	return dashboard.PullRequestState{Conflicting: true}, nil
}

// The client reads the board the moment the answer lands, so the confirmation
// has to be on it by then (#6778).
func TestPullRequestUpdateBranch_RefusedOnAConflict_ConfirmsTheBoardBeforeAnswering(t *testing.T) {
	t.Parallel()

	unconfirmed := false
	var srvURL string
	var cookie *http.Cookie
	var seen any
	srv, cookie, _ := eligibilityBoardWrapped(t, dashboard.PullRequest{
		Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a", Number: 5, Behind: true,
		MergeStatus: dashboard.MergeConflicting, ConflictConfirmed: &unconfirmed,
	}, &dashboard.ClientError{Kind: dashboard.ForgeErrorConflict, Err: assert.AnError, ConflictNamed: true},
		func(src *mergeCountingSource) dashboard.Source {
			return &stateProbe{mergeCountingSource: src, onRead: func() { seen = conflictConfirmedOnBoard(t, srvURL, cookie) }}
		})
	srvURL = srv.URL

	resp := postUpdatePullRequestBranch(t, srv.URL, cookie, "github", "alrayyes/a", 5)
	_ = resp.Body.Close()

	assert.Equal(t, true, seen)
}

func conflictConfirmedOnBoard(t *testing.T, srvURL string, cookie *http.Cookie) any {
	t.Helper()

	prs, _ := fetchDashboardWith(t, srvURL, cookie, "?includeDrafts=true")["pullRequests"].([]any)
	require.Len(t, prs, 1)
	row, _ := prs[0].(map[string]any)

	return row["conflictConfirmed"]
}

// The forge saying there is nothing to catch up on is the answer to "is it
// behind", so the row drops Behind and Merge is no longer blocked as behind
// (#7716). The forge here keeps reporting behind and holds every later read, so
// only the handler recording the refusal can clear the row (#7726).
func TestPullRequestUpdateBranch_RefusedAsUpToDate_ClearsBehindOnTheBoard(t *testing.T) {
	t.Parallel()

	srv, cookie, _ := eligibilityBoardRefusing(t, dashboard.PullRequest{
		Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a", Number: 5, Behind: true,
		MergeStatus: dashboard.MergeUnknown, CI: dashboard.CISuccess,
	}, &dashboard.ClientError{Kind: dashboard.ForgeErrorConflict, Err: errors.New("There are no new commits on the base branch")})

	resp := postUpdatePullRequestBranch(t, srv.URL, cookie, "github", "alrayyes/a", 5)
	_ = resp.Body.Close()
	require.Equal(t, http.StatusConflict, resp.StatusCode)

	prs, _ := fetchDashboardWith(t, srv.URL, cookie, "?includeDrafts=true")["pullRequests"].([]any)
	require.Len(t, prs, 1)
	row, _ := prs[0].(map[string]any)
	assert.NotEqual(t, true, row["behind"])
}
