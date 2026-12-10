package api_test

import (
	"context"
	"net/http"
	"net/url"
	"strconv"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// fakeMilestoneSource implements dashboard.Source and
// dashboard.MilestoneIssueReader, the shape github.Client has. Its Fetch lists
// prs, so a test can put open pull requests on the board.
type fakeMilestoneSource struct {
	forge      dashboard.Forge
	prs        []dashboard.PullRequest
	read       dashboard.MilestoneIssuesRead
	readErr    error
	lastOwner  string
	lastName   string
	lastNumber int
	lastCursor string
	lastLimit  int
	reads      int
}

func (f *fakeMilestoneSource) Forge() dashboard.Forge { return f.forge }

func (f *fakeMilestoneSource) Fetch(_ context.Context) dashboard.Result {
	return dashboard.Result{Health: dashboard.ForgeHealth{Forge: f.forge, Reachable: true}, PullRequests: f.prs}
}

func (f *fakeMilestoneSource) GetMilestoneIssues(_ context.Context, owner, name string, number int, cursor string, limit int) (dashboard.MilestoneIssuesRead, error) {
	f.lastOwner, f.lastName, f.lastNumber, f.lastCursor, f.lastLimit = owner, name, number, cursor, limit
	f.reads++

	return f.read, f.readErr
}

func getMilestoneIssues(t *testing.T, srvURL string, cookie *http.Cookie, forge, fullName string, number string, query url.Values) *http.Response {
	t.Helper()
	req, err := http.NewRequest(http.MethodGet, srvURL+"/api/v1/milestones/"+forge+"/"+fullName+"/"+number+"/issues?"+query.Encode(), nil)
	require.NoError(t, err)
	req.AddCookie(cookie)
	resp, err := testClient(t).Do(req)
	require.NoError(t, err)

	return resp
}

func milestoneIssue(number int, state dashboard.IssueState) dashboard.MilestoneIssue {
	return dashboard.MilestoneIssue{
		Issue: dashboard.Issue{
			Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a", Number: number, Title: "Issue " + strconv.Itoa(number),
			URL: "https://github.com/alrayyes/a/issues/" + strconv.Itoa(number), Author: "demo-a",
			Labels: []dashboard.Label{},
		},
		State: state,
	}
}

func sampleMilestoneRead() dashboard.MilestoneIssuesRead {
	closedAt := time.Date(2026, 11, 2, 10, 0, 0, 0, time.UTC)
	closed := milestoneIssue(2, dashboard.IssueStateClosed)
	closed.ClosedAt = &closedAt
	closed.ClosedBy = &dashboard.ClosedBy{Repo: "alrayyes/a", Number: 9, URL: "https://github.com/alrayyes/a/pull/9"}
	due := "2026-12-31"

	return dashboard.MilestoneIssuesRead{
		Repo:        "alrayyes/a",
		Milestone:   dashboard.MilestoneHeader{Number: 3, Title: "v1", State: "open", DueOn: &due, URL: "https://github.com/alrayyes/a/milestone/3"},
		OpenCount:   1,
		ClosedCount: 1,
		Items:       []dashboard.MilestoneIssue{milestoneIssue(1, dashboard.IssueStateOpen), closed},
	}
}

func openPR(number int, closes, refs, mentions []int) dashboard.PullRequest {
	ref := func(ns []int) []dashboard.IssueRef {
		out := []dashboard.IssueRef{}
		for _, n := range ns {
			out = append(out, dashboard.IssueRef{Repo: "alrayyes/a", Number: n})
		}

		return out
	}

	return dashboard.PullRequest{
		Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a", Number: number, Title: "PR", Author: "demo-a",
		CI: dashboard.CISuccess, ClosesIssues: ref(closes), RefsIssues: ref(refs), MentionsIssues: ref(mentions),
	}
}

func TestMilestoneIssues_AnswersTheReadWithLinkedPullRequestsJoinedFromTheSnapshot(t *testing.T) {
	t.Parallel()

	source := &fakeMilestoneSource{
		forge: dashboard.ForgeGitHub, read: sampleMilestoneRead(),
		prs: []dashboard.PullRequest{openPR(10, []int{1}, nil, nil), openPR(11, nil, []int{1}, []int{1}), openPR(12, nil, nil, []int{1})},
	}
	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, source)

	resp := getMilestoneIssues(t, srvURL, cookie, "github", "alrayyes/a", "3", url.Values{})
	require.Equal(t, http.StatusOK, resp.StatusCode)
	body := decodeBody(t, resp)

	assert.Equal(t, "alrayyes", source.lastOwner)
	assert.Equal(t, "a", source.lastName)
	assert.Equal(t, 3, source.lastNumber)
	assert.Equal(t, 30, source.lastLimit, "the default page size")
	assert.Equal(t, "", source.lastCursor)
	assert.Contains(t, body, "readAt")
	assert.Nil(t, body["nextCursor"])
	assert.Nil(t, body["moreUrl"])

	items, ok := body["items"].([]any)
	require.True(t, ok)
	require.Len(t, items, 2)
	first, _ := items[0].(map[string]any)
	assert.Equal(t, "open", first["state"])
	assert.Nil(t, first["closedAt"])
	assert.Equal(t, []any{
		map[string]any{"key": "alrayyes/a#10", "relation": "closes"},
		map[string]any{"key": "alrayyes/a#11", "relation": "references"},
		map[string]any{"key": "alrayyes/a#12", "relation": "mentions"},
	}, first["linked"], "each pull request once, under the first relation that fits")
	second, _ := items[1].(map[string]any)
	assert.Equal(t, "closed", second["state"])
	assert.Equal(t, map[string]any{"repo": "alrayyes/a", "number": float64(9), "url": "https://github.com/alrayyes/a/pull/9"}, second["closedBy"])
	assert.Equal(t, []any{}, second["linked"])

	pulls, ok := body["pullRequests"].(map[string]any)
	require.True(t, ok)
	assert.Len(t, pulls, 3, "each pull request once")
	pr10, _ := pulls["alrayyes/a#10"].(map[string]any)
	assert.Equal(t, "success", pr10["ci"])
}

func TestMilestoneIssues_ForgeWithNoSupport_Returns400(t *testing.T) {
	t.Parallel()

	source := &fakeSourceWithoutBranchUpdateSupport{forge: dashboard.ForgeForgejo}
	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeForgejo, source)

	resp := getMilestoneIssues(t, srvURL, cookie, "forgejo", "alrayyes/a", "3", url.Values{})
	defer func() { _ = resp.Body.Close() }()

	assert.Equal(t, http.StatusBadRequest, resp.StatusCode)
}

func TestMilestoneIssues_MalformedInput_Returns400(t *testing.T) {
	t.Parallel()

	source := &fakeMilestoneSource{forge: dashboard.ForgeGitHub, read: sampleMilestoneRead()}
	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, source)

	for name, tc := range map[string]struct {
		number string
		query  url.Values
	}{
		"number":      {"abc", url.Values{}},
		"zero number": {"0", url.Values{}},
		"limit text":  {"3", url.Values{"limit": {"many"}}},
		"limit zero":  {"3", url.Values{"limit": {"0"}}},
		"limit over":  {"3", url.Values{"limit": {"51"}}},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			resp := getMilestoneIssues(t, srvURL, cookie, "github", "alrayyes/a", tc.number, tc.query)
			defer func() { _ = resp.Body.Close() }()
			assert.Equal(t, http.StatusBadRequest, resp.StatusCode)
		})
	}
}

func TestMilestoneIssues_PassesTheCursorAndLimitOn(t *testing.T) {
	t.Parallel()

	read := sampleMilestoneRead()
	next, more := "2.2", "https://github.com/alrayyes/a/milestone/3"
	read.NextCursor, read.MoreURL = &next, &more
	source := &fakeMilestoneSource{forge: dashboard.ForgeGitHub, read: read}
	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, source)

	resp := getMilestoneIssues(t, srvURL, cookie, "github", "alrayyes/a", "3", url.Values{"cursor": {"1.2"}, "limit": {"50"}})
	body := decodeBody(t, resp)

	assert.Equal(t, "1.2", source.lastCursor)
	assert.Equal(t, 50, source.lastLimit)
	assert.Equal(t, "2.2", body["nextCursor"])
	assert.Equal(t, more, body["moreUrl"])
}

func TestMilestoneIssues_CachedReadIs404UntilOneWasKept(t *testing.T) {
	t.Parallel()

	source := &fakeMilestoneSource{forge: dashboard.ForgeGitHub, read: sampleMilestoneRead()}
	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, source)
	cached := url.Values{"cached": {"true"}}

	none := getMilestoneIssues(t, srvURL, cookie, "github", "alrayyes/a", "3", cached)
	_ = none.Body.Close()
	live := getMilestoneIssues(t, srvURL, cookie, "github", "alrayyes/a", "3", url.Values{})
	_ = live.Body.Close()
	kept := getMilestoneIssues(t, srvURL, cookie, "github", "alrayyes/a", "3", cached)
	body := decodeBody(t, kept)

	assert.Equal(t, http.StatusNotFound, none.StatusCode)
	assert.Equal(t, 1, source.reads, "the cached read never asks the forge")
	assert.Len(t, body["items"], 2)
}

func TestMilestoneIssues_ForgeUnreadable_AnswersTheLastReadMarkedStale(t *testing.T) {
	t.Parallel()

	source := &fakeMilestoneSource{forge: dashboard.ForgeGitHub, read: sampleMilestoneRead()}
	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, source)

	first := getMilestoneIssues(t, srvURL, cookie, "github", "alrayyes/a", "3", url.Values{})
	fresh := decodeBody(t, first)
	source.readErr = &dashboard.ClientError{Kind: dashboard.ForgeErrorUnreachable, Err: assert.AnError}
	resp := getMilestoneIssues(t, srvURL, cookie, "github", "alrayyes/a", "3", url.Values{})
	require.Equal(t, http.StatusOK, resp.StatusCode)
	stale := decodeBody(t, resp)

	assert.Equal(t, fresh["readAt"], stale["readAt"])
	assert.Equal(t, fresh["items"], stale["items"])
	assert.Contains(t, stale, "stale")
}

func TestMilestoneIssues_NothingKeptAndForgeUnreadable_StaysTheError(t *testing.T) {
	t.Parallel()

	source := &fakeMilestoneSource{
		forge: dashboard.ForgeGitHub, readErr: &dashboard.ClientError{Kind: dashboard.ForgeErrorNotFound, Err: assert.AnError},
	}
	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, source)

	resp := getMilestoneIssues(t, srvURL, cookie, "github", "alrayyes/a", "3", url.Values{})
	defer func() { _ = resp.Body.Close() }()

	assert.Equal(t, http.StatusNotFound, resp.StatusCode)
}
