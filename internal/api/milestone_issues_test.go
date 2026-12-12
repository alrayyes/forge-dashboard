package api_test

import (
	"context"
	"encoding/json"
	"fmt"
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
	issues     []dashboard.Issue
	repos      []dashboard.Repo
	read       dashboard.MilestoneIssuesRead
	readErr    error
	lastOwner  string
	lastName   string
	lastNumber int
	lastState  dashboard.MilestoneIssueState
	lastCursor string
	lastLimit  int
	reads      int
}

func (f *fakeMilestoneSource) Forge() dashboard.Forge { return f.forge }

func (f *fakeMilestoneSource) Fetch(_ context.Context) dashboard.Result {
	return dashboard.Result{Health: dashboard.ForgeHealth{Forge: f.forge, Reachable: true}, Repos: f.repos, PullRequests: f.prs, Issues: f.issues}
}

func (f *fakeMilestoneSource) GetMilestoneIssues(_ context.Context, owner, name string, number int, state dashboard.MilestoneIssueState, cursor string, limit int) (dashboard.MilestoneIssuesRead, error) {
	f.lastOwner, f.lastName, f.lastNumber, f.lastState, f.lastCursor, f.lastLimit = owner, name, number, state, cursor, limit
	f.reads++

	return f.read, f.readErr
}

func getMilestoneIssues(t *testing.T, srvURL string, cookie *http.Cookie, forge, number string, query url.Values) *http.Response {
	t.Helper()
	req, err := http.NewRequest(http.MethodGet, srvURL+"/api/v1/milestones/"+forge+"/alrayyes/a/"+number+"/issues?"+query.Encode(), nil)
	require.NoError(t, err)
	req.AddCookie(cookie)
	resp, err := testClient(t).Do(req)
	require.NoError(t, err)

	return resp
}

func milestoneIssue(number int, state dashboard.IssueState) dashboard.MilestoneIssue {
	return dashboard.MilestoneIssue{
		Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a", Number: number, Title: "Issue " + strconv.Itoa(number),
		URL: "https://github.com/alrayyes/a/issues/" + strconv.Itoa(number), Author: "demo-a",
		Labels: []dashboard.Label{},
		State:  state,
	}
}

func sampleMilestoneRead() dashboard.MilestoneIssuesRead {
	closedAt := time.Date(2026, 11, 2, 10, 0, 0, 0, time.UTC)
	closed := milestoneIssue(2, dashboard.IssueStateClosed)
	closed.ClosedAt = &closedAt
	closed.ClosedBy = &dashboard.ClosedBy{Repo: "alrayyes/a", Number: 9, URL: "https://github.com/alrayyes/a/pull/9"}
	due := "2026-12-31"
	created := time.Date(2026, 9, 1, 8, 0, 0, 0, time.UTC)

	return dashboard.MilestoneIssuesRead{
		Repo:        "alrayyes/a",
		Milestone:   dashboard.MilestoneHeader{Number: 3, Title: "v1", State: "open", DueOn: &due, URL: "https://github.com/alrayyes/a/milestone/3", Description: "The first release.", CreatedAt: &created},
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

	resp := getMilestoneIssues(t, srvURL, cookie, "github", "3", url.Values{})
	defer func() { _ = resp.Body.Close() }()
	require.Equal(t, http.StatusOK, resp.StatusCode)
	body := decodeBody(t, resp)

	assert.Equal(t, "alrayyes", source.lastOwner)
	assert.Equal(t, "a", source.lastName)
	assert.Equal(t, 3, source.lastNumber)
	assert.Equal(t, 30, source.lastLimit, "the default page size")
	assert.Empty(t, source.lastCursor)
	assert.Equal(t, dashboard.MilestoneIssuesAll, source.lastState, "all unless asked")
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
		map[string]any{"key": "github:alrayyes/a#10", "relation": "closes"},
		map[string]any{"key": "github:alrayyes/a#11", "relation": "references"},
		map[string]any{"key": "github:alrayyes/a#12", "relation": "mentions"},
	}, first["linked"], "each pull request once, under the first relation that fits")
	second, _ := items[1].(map[string]any)
	assert.Equal(t, "closed", second["state"])
	assert.Equal(t, map[string]any{"repo": "alrayyes/a", "number": float64(9), "url": "https://github.com/alrayyes/a/pull/9"}, second["closedBy"])
	assert.Equal(t, []any{}, second["linked"])

	pulls, ok := body["pullRequests"].(map[string]any)
	require.True(t, ok)
	assert.Len(t, pulls, 3, "each pull request once")
	pr10, _ := pulls["github:alrayyes/a#10"].(map[string]any)
	assert.Equal(t, "success", pr10["ci"])
}

func TestMilestoneIssues_ForgeWithNoSupport_Returns400(t *testing.T) {
	t.Parallel()

	source := &fakeSourceWithoutBranchUpdateSupport{forge: dashboard.ForgeForgejo}
	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeForgejo, source)

	resp := getMilestoneIssues(t, srvURL, cookie, "forgejo", "3", url.Values{})
	defer func() { _ = resp.Body.Close() }()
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
		"number":                  {"abc", url.Values{}},
		"zero number":             {"0", url.Values{}},
		"limit text":              {"3", url.Values{"limit": {"many"}}},
		"limit zero":              {"3", url.Values{"limit": {"0"}}},
		"limit over":              {"3", url.Values{"limit": {"51"}}},
		"state":                   {"3", url.Values{"state": {"merged"}}},
		"cursor with no state":    {"3", url.Values{"cursor": {"1.2"}}},
		"cursor of another state": {"3", url.Values{"cursor": {"open:1.2"}, "state": {"closed"}}},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			resp := getMilestoneIssues(t, srvURL, cookie, "github", tc.number, tc.query)
			defer func() { _ = resp.Body.Close() }()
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

	resp := getMilestoneIssues(t, srvURL, cookie, "github", "3", url.Values{"cursor": {"closed:1.2"}, "state": {"closed"}, "limit": {"50"}})
	defer func() { _ = resp.Body.Close() }()
	body := decodeBody(t, resp)

	assert.Equal(t, "1.2", source.lastCursor, "the state is the handler's, the forge gets its own cursor")
	assert.Equal(t, dashboard.MilestoneIssuesClosed, source.lastState)
	assert.Equal(t, 50, source.lastLimit)
	assert.Equal(t, "closed:2.2", body["nextCursor"], "a cursor says which state it came from")
	assert.Equal(t, more, body["moreUrl"])
}

func TestMilestoneIssues_CachedReadIs404UntilOneWasKept(t *testing.T) {
	t.Parallel()

	source := &fakeMilestoneSource{forge: dashboard.ForgeGitHub, read: sampleMilestoneRead()}
	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, source)
	cached := url.Values{"cached": {"true"}}

	none := getMilestoneIssues(t, srvURL, cookie, "github", "3", cached)
	defer func() { _ = none.Body.Close() }()
	_ = none.Body.Close()
	live := getMilestoneIssues(t, srvURL, cookie, "github", "3", url.Values{})
	defer func() { _ = live.Body.Close() }()
	_ = live.Body.Close()
	kept := getMilestoneIssues(t, srvURL, cookie, "github", "3", cached)
	defer func() { _ = kept.Body.Close() }()
	body := decodeBody(t, kept)

	assert.Equal(t, http.StatusNotFound, none.StatusCode)
	assert.Equal(t, 1, source.reads, "the cached read never asks the forge")
	assert.Len(t, body["items"], 2)
}

func TestMilestoneIssues_ForgeUnreadable_AnswersTheLastReadMarkedStale(t *testing.T) {
	t.Parallel()

	source := &fakeMilestoneSource{forge: dashboard.ForgeGitHub, read: sampleMilestoneRead()}
	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, source)

	first := getMilestoneIssues(t, srvURL, cookie, "github", "3", url.Values{})
	defer func() { _ = first.Body.Close() }()
	fresh := decodeBody(t, first)
	source.readErr = &dashboard.ClientError{Kind: dashboard.ForgeErrorUnreachable, Err: assert.AnError}
	resp := getMilestoneIssues(t, srvURL, cookie, "github", "3", url.Values{})
	defer func() { _ = resp.Body.Close() }()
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

	resp := getMilestoneIssues(t, srvURL, cookie, "github", "3", url.Values{})
	defer func() { _ = resp.Body.Close() }()
	defer func() { _ = resp.Body.Close() }()

	assert.Equal(t, http.StatusNotFound, resp.StatusCode)
}

func TestMilestoneIssues_ACursorTheForgeRefusesIs400(t *testing.T) {
	t.Parallel()

	source := &fakeMilestoneSource{forge: dashboard.ForgeGitHub, readErr: dashboard.ErrInvalidCursor}
	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, source)

	resp := getMilestoneIssues(t, srvURL, cookie, "github", "3", url.Values{"cursor": {"all:junk"}})
	defer func() { _ = resp.Body.Close() }()
	defer func() { _ = resp.Body.Close() }()

	assert.Equal(t, http.StatusBadRequest, resp.StatusCode)
}

func TestMilestoneIssues_EachStateIsKeptApartFromTheOthers(t *testing.T) {
	t.Parallel()

	source := &fakeMilestoneSource{forge: dashboard.ForgeGitHub, read: sampleMilestoneRead()}
	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, source)

	open := getMilestoneIssues(t, srvURL, cookie, "github", "3", url.Values{"state": {"open"}})
	defer func() { _ = open.Body.Close() }()
	_ = open.Body.Close()
	closedKept := getMilestoneIssues(t, srvURL, cookie, "github", "3", url.Values{"state": {"closed"}, "cached": {"true"}})
	_ = closedKept.Body.Close()

	assert.Equal(t, http.StatusNotFound, closedKept.StatusCode, "an open read isn't the closed one")
}

func TestMilestoneIssues_PullRequestKeyIsTheFeedsKey(t *testing.T) {
	t.Parallel()

	source := &fakeMilestoneSource{
		forge: dashboard.ForgeGitHub, read: sampleMilestoneRead(),
		prs: []dashboard.PullRequest{openPR(10, []int{1}, nil, nil)},
	}
	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, source)
	var feed map[string]any
	require.Eventually(t, func() bool {
		feed = fetchDashboard(t, srvURL, cookie)
		rows, _ := feed["pullRequests"].([]any)

		return len(rows) == 1
	}, pollBudget, 10*time.Millisecond)
	row, _ := feed["pullRequests"].([]any)[0].(map[string]any)
	// The web builds a row's key from forge, repo and number as
	// `${forge}:${repo}#${number}` (web/src/lib/data/pull-key.ts).
	feedKey := fmt.Sprintf("%v:%v#%v", row["forge"], row["repo"], row["number"])

	resp := getMilestoneIssues(t, srvURL, cookie, "github", "3", url.Values{})
	defer func() { _ = resp.Body.Close() }()
	body := decodeBody(t, resp)
	pulls, _ := body["pullRequests"].(map[string]any)

	assert.Contains(t, pulls, feedKey)
	items, _ := body["items"].([]any)
	first, _ := items[0].(map[string]any)
	assert.Equal(t, []any{map[string]any{"key": feedKey, "relation": "closes"}}, first["linked"])
}

// forgejoShapedClient is what internal/forgejo.Client offers GenericSource,
// the Source a Forgejo repository is really read through.
type forgejoShapedClient struct{ read dashboard.MilestoneIssuesRead }

func (forgejoShapedClient) ListRepos(context.Context) ([]dashboard.RepoRef, error) { return nil, nil }

func (forgejoShapedClient) ListOpenPullRequests(context.Context, string, string, string) ([]dashboard.PullRequest, error) {
	return nil, nil
}

func (forgejoShapedClient) ListOpenIssues(context.Context, string, string, string) ([]dashboard.Issue, error) {
	return nil, nil
}

func (c forgejoShapedClient) GetMilestoneIssues(context.Context, string, string, int, dashboard.MilestoneIssueState, string, int) (dashboard.MilestoneIssuesRead, error) {
	return c.read, nil
}

func TestMilestoneIssues_AForgejoRepositoryIsReadThroughTheGenericSource(t *testing.T) {
	t.Parallel()

	source := dashboard.NewGenericSource(dashboard.ForgeForgejo, forgejoShapedClient{read: sampleMilestoneRead()}, 1)
	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeForgejo, source)

	resp := getMilestoneIssues(t, srvURL, cookie, "forgejo", "3", url.Values{})
	defer func() { _ = resp.Body.Close() }()

	assert.Equal(t, http.StatusOK, resp.StatusCode)
}

// The fake reader stands in for one that accepts the cursor: a real GitHub
// reader would refuse this made-up one as invalid (a 400). A valid cursor past
// the end is what the reader tests below cover.
func TestMilestoneIssues_APageCursorPastTheLastEndsTheListAndIsNotKept(t *testing.T) {
	t.Parallel()

	empty := sampleMilestoneRead()
	empty.Items = []dashboard.MilestoneIssue{}
	source := &fakeMilestoneSource{forge: dashboard.ForgeGitHub, read: empty}
	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, source)
	query := url.Values{"cursor": {"open:99999.30"}, "state": {"open"}}

	resp := getMilestoneIssues(t, srvURL, cookie, "github", "3", query)
	defer func() { _ = resp.Body.Close() }()
	query.Set("cached", "true")
	kept := getMilestoneIssues(t, srvURL, cookie, "github", "3", query)
	defer func() { _ = kept.Body.Close() }()

	require.Equal(t, http.StatusOK, resp.StatusCode)
	var body struct {
		Items      []json.RawMessage `json:"items"`
		NextCursor *string           `json:"nextCursor"`
	}
	require.NoError(t, json.NewDecoder(resp.Body).Decode(&body))
	assert.Empty(t, body.Items)
	assert.Nil(t, body.NextCursor, "the list ends")
	assert.Equal(t, http.StatusNotFound, kept.StatusCode, "nothing was saved for the made up cursor")
}

func TestMilestoneIssues_AnEmptyFirstPageIsAnAnswer(t *testing.T) {
	t.Parallel()

	empty := sampleMilestoneRead()
	empty.Items = []dashboard.MilestoneIssue{}
	source := &fakeMilestoneSource{forge: dashboard.ForgeGitHub, read: empty}
	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, source)

	resp := getMilestoneIssues(t, srvURL, cookie, "github", "3", url.Values{})
	defer func() { _ = resp.Body.Close() }()

	assert.Equal(t, http.StatusOK, resp.StatusCode)
}

// boardIssue is an open issue the snapshot holds, in milestone 3 unless none.
func boardIssue(number int, milestone int) dashboard.Issue {
	issue := dashboard.Issue{
		Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a", Number: number, Title: "Issue " + strconv.Itoa(number),
		URL: "https://github.com/alrayyes/a/issues/" + strconv.Itoa(number), Author: "demo-a",
		Labels: []dashboard.Label{},
	}
	if milestone != 0 {
		due := "2026-12-31"
		issue.Milestone = &dashboard.Milestone{
			Number: milestone, Title: "v1", State: dashboard.MilestoneOpen, DueOn: &due, OpenCount: 3, ClosedCount: 5,
			URL: "https://github.com/alrayyes/a/milestone/" + strconv.Itoa(milestone),
		}
	}

	return issue
}

func TestMilestoneIssues_NothingKeptAnswersTheOpenIssuesTheBoardHolds(t *testing.T) {
	t.Parallel()

	source := &fakeMilestoneSource{
		forge: dashboard.ForgeGitHub, read: sampleMilestoneRead(),
		issues: []dashboard.Issue{boardIssue(4, 3), boardIssue(9, 3), boardIssue(7, 0), boardIssue(2, 8)},
	}
	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, source)

	resp := getMilestoneIssues(t, srvURL, cookie, "github", "3", url.Values{"cached": {"true"}})
	defer func() { _ = resp.Body.Close() }()
	require.Equal(t, http.StatusOK, resp.StatusCode)
	body := decodeBody(t, resp)

	numbers := []any{}
	for _, item := range body["items"].([]any) {
		numbers = append(numbers, item.(map[string]any)["number"])
	}
	assert.Equal(t, []any{float64(9), float64(4)}, numbers, "milestone 3's open issues, newest number first")
	assert.Equal(t, false, body["complete"])
	assert.Nil(t, body["closedCount"], "the closed count isn't known without the forge")
	assert.InDelta(t, 3, body["openCount"], 0)
	assert.Equal(t, "v1", body["milestone"].(map[string]any)["title"])
	assert.Equal(t, 0, source.reads, "the board answers without asking the forge")
}

func TestMilestoneIssues_AKeptReadIsComplete(t *testing.T) {
	t.Parallel()

	source := &fakeMilestoneSource{forge: dashboard.ForgeGitHub, read: sampleMilestoneRead(), issues: []dashboard.Issue{boardIssue(4, 3)}}
	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, source)
	live := getMilestoneIssues(t, srvURL, cookie, "github", "3", url.Values{})
	_ = live.Body.Close()

	resp := getMilestoneIssues(t, srvURL, cookie, "github", "3", url.Values{"cached": {"true"}})
	defer func() { _ = resp.Body.Close() }()
	body := decodeBody(t, resp)

	assert.Equal(t, true, body["complete"])
	assert.InDelta(t, 1, body["closedCount"], 0)
}

func TestMilestoneIssues_NothingKeptStaysA404WhenTheBoardCannotAnswer(t *testing.T) {
	t.Parallel()

	for name, query := range map[string]url.Values{
		"closed issues":            {"cached": {"true"}, "state": {"closed"}},
		"a cursor":                 {"cached": {"true"}, "state": {"open"}, "cursor": {"open:2.2"}},
		"a milestone not on board": {"cached": {"true"}, "state": {"all"}},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			issues := []dashboard.Issue{boardIssue(4, 3)}
			number := "3"
			if name == "a milestone not on board" {
				number = "99"
			}
			source := &fakeMilestoneSource{forge: dashboard.ForgeGitHub, read: sampleMilestoneRead(), issues: issues}
			srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, source)

			resp := getMilestoneIssues(t, srvURL, cookie, "github", number, query)
			defer func() { _ = resp.Body.Close() }()

			assert.Equal(t, http.StatusNotFound, resp.StatusCode)
		})
	}
}

func TestMilestoneIssues_TheBoardAnswerHandsOutNoCursorWhenLimitCutsIt(t *testing.T) {
	t.Parallel()

	other := boardIssue(11, 3)
	other.Repo = "alrayyes/other"
	source := &fakeMilestoneSource{
		forge: dashboard.ForgeGitHub, read: sampleMilestoneRead(),
		issues: []dashboard.Issue{boardIssue(4, 3), boardIssue(9, 3), boardIssue(6, 3), other},
	}
	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, source)

	resp := getMilestoneIssues(t, srvURL, cookie, "github", "3",
		url.Values{"cached": {"true"}, "state": {"open"}, "limit": {"2"}})
	defer func() { _ = resp.Body.Close() }()
	require.Equal(t, http.StatusOK, resp.StatusCode)
	body := decodeBody(t, resp)

	numbers := []any{}
	for _, item := range body["items"].([]any) {
		numbers = append(numbers, item.(map[string]any)["number"])
	}
	assert.Equal(t, []any{float64(9), float64(6)}, numbers, "the requested repository's issues only, cut to limit")
	assert.Nil(t, body["nextCursor"], "a partial answer can't be paged: the live read pages")
}

func TestMilestoneIssues_TheHeaderAnswersTheDescriptionAndDates(t *testing.T) {
	t.Parallel()
	source := &fakeMilestoneSource{forge: dashboard.ForgeGitHub, read: sampleMilestoneRead()}
	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, source)

	_, got := record(t, http.MethodGet, srvURL+"/api/v1/milestones/github/alrayyes/a/3/issues", cookie)

	require.Equal(t, http.StatusOK, got.status, string(got.body))
	assert.Contains(t, string(got.body), `"description":"The first release."`)
}

func TestMilestoneIssues_TheHeaderAnswersTheCreatedDate(t *testing.T) {
	t.Parallel()
	source := &fakeMilestoneSource{forge: dashboard.ForgeGitHub, read: sampleMilestoneRead()}
	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, source)

	_, got := record(t, http.MethodGet, srvURL+"/api/v1/milestones/github/alrayyes/a/3/issues", cookie)

	require.Equal(t, http.StatusOK, got.status, string(got.body))
	assert.Contains(t, string(got.body), `"createdAt":"2026-09-01T08:00:00Z"`)
}

func TestMilestoneIssues_AnOpenMilestoneLeavesTheClosedDateOut(t *testing.T) {
	t.Parallel()
	source := &fakeMilestoneSource{forge: dashboard.ForgeGitHub, read: sampleMilestoneRead()}
	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, source)

	_, got := record(t, http.MethodGet, srvURL+"/api/v1/milestones/github/alrayyes/a/3/issues", cookie)

	require.Equal(t, http.StatusOK, got.status, string(got.body))
	assert.NotContains(t, string(got.body), `"closedAt":null,"openCount"`)
}

func TestMilestoneIssues_TheBoardAnswerLeavesTheForgeFactsOut(t *testing.T) {
	t.Parallel()
	source := &fakeMilestoneSource{forge: dashboard.ForgeGitHub, read: sampleMilestoneRead(), issues: []dashboard.Issue{boardIssue(4, 3)}}
	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, source)

	resp := getMilestoneIssues(t, srvURL, cookie, "github", "3", url.Values{"cached": {"true"}})
	defer func() { _ = resp.Body.Close() }()
	header := decodeBody(t, resp)["milestone"].(map[string]any)

	assert.NotContains(t, header, "description")
}
