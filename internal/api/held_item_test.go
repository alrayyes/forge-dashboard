package api_test

import (
	"context"
	"net/http"
	"net/url"
	"strconv"
	"sync/atomic"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const heldItemRepo = "alrayyes/tempus-fugit"

// heldItemSource reads pull request and issue details, and counts the reads,
// which are the forge being asked.
type heldItemSource struct {
	repos []dashboard.Repo
	reads atomic.Int32
}

func (s *heldItemSource) Forge() dashboard.Forge { return dashboard.ForgeGitHub }

func (s *heldItemSource) Fetch(context.Context) dashboard.Result {
	return dashboard.Result{Health: dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true}, Repos: s.repos}
}

func (s *heldItemSource) GetPullRequestDetails(context.Context, string, string, int) (dashboard.PullRequestDetails, error) {
	s.reads.Add(1)

	return dashboard.PullRequestDetails{
		Description: dashboard.DetailsBody{Text: "read live", Format: dashboard.FormatMarkdown},
		Comments:    []dashboard.DetailsComment{}, CommentCount: 3,
	}, nil
}

func (s *heldItemSource) GetIssueDetails(context.Context, string, string, int) (dashboard.IssueDetails, error) {
	s.reads.Add(1)

	return dashboard.IssueDetails{
		Kind: dashboard.ItemKindIssue, State: dashboard.IssueStateOpen,
		Description: dashboard.DetailsBody{Text: "read live", Format: dashboard.FormatMarkdown},
		Comments:    []dashboard.DetailsComment{}, CommentCount: 3, References: []dashboard.ItemReference{},
	}, nil
}

type heldItemFixture struct {
	t      *testing.T
	url    string
	cookie *http.Cookie
	svc    *dashboard.Service
	source *heldItemSource
}

func newHeldItemFixture(t *testing.T) *heldItemFixture {
	t.Helper()
	f := &heldItemFixture{t: t, source: &heldItemSource{
		repos: []dashboard.Repo{{Forge: dashboard.ForgeGitHub, FullName: heldItemRepo, HasWebhook: true}},
	}}
	f.url, f.cookie, f.svc = newTestServerWithService(t, f.source, func(_ time.Duration, fn func()) func() bool {
		return time.AfterFunc(time.Millisecond, fn).Stop
	})
	waitForRepos(t, f.svc)

	return f
}

// get asks for the details of pull request or issue number, kept-only when cached.
func (f *heldItemFixture) get(path string, number int, cached bool) (int, map[string]any) {
	f.t.Helper()
	q := url.Values{"forge": {"github"}, "fullName": {heldItemRepo}, "number": {strconv.Itoa(number)}}
	if cached {
		q.Set("cached", "true")
	}
	req, err := http.NewRequest(http.MethodGet, f.url+path+"?"+q.Encode(), nil)
	require.NoError(f.t, err)
	req.AddCookie(f.cookie)
	resp, err := testClient(f.t).Do(req)
	require.NoError(f.t, err)
	defer func() { _ = resp.Body.Close() }()

	return resp.StatusCode, decodeBody(f.t, resp)
}

const (
	heldPRPath    = "/api/v1/pull-requests/details"
	heldIssuePath = "/api/v1/issues/details"
)

func (f *heldItemFixture) deliver(row dashboard.ItemKindRow, d dashboard.ItemDelivery) {
	f.t.Helper()
	d.Row = row
	f.svc.Delivered(dashboard.RepoChange{
		Forge: dashboard.ForgeGitHub, Repo: heldItemRepo, Item: &d,
		Facts: []dashboard.Fact{{Kind: dashboard.FactPullRequestChanged, Forge: dashboard.ForgeGitHub, Repo: heldItemRepo, Number: d.Number}},
	})
}

func TestPullRequestDetails_CachedAfterADeliveryShowsTheDescriptionWithNoForgeRead(t *testing.T) {
	t.Parallel()
	f := newHeldItemFixture(t)
	f.deliver(dashboard.ItemPullRequest, dashboard.ItemDelivery{Number: 7, Body: "## Why\nIt keeps its place."})

	status, body := f.get(heldPRPath, 7, true)

	require.Equal(t, http.StatusOK, status)
	description, ok := body["description"].(map[string]any)
	require.True(t, ok)
	assert.Equal(t, "## Why\nIt keeps its place.", description["text"])
	assert.Equal(t, "markdown", description["format"])
	assert.Zero(t, f.source.reads.Load(), "the forge was not read")
}

func TestPullRequestDetails_AnAnswerBuiltFromADeliveryNeverSaysCurrentAndSaysPartial(t *testing.T) {
	t.Parallel()
	f := newHeldItemFixture(t)
	f.deliver(dashboard.ItemPullRequest, dashboard.ItemDelivery{Number: 7, Body: "text"})

	_, body := f.get(heldPRPath, 7, true)

	assert.NotContains(t, body, "current", "comments and reactions were not read, so the live read must run")
	assert.Equal(t, true, body["partial"])
	assert.Equal(t, []any{}, body["comments"], "no comment is claimed")
	assert.NotContains(t, body, "readAt", "nothing was read from the forge")
}

func TestPullRequestDetails_ADescriptionDeliveredBeforeTheLiveReadIsReplacedByIt(t *testing.T) {
	t.Parallel()
	f := newHeldItemFixture(t)
	f.deliver(dashboard.ItemPullRequest, dashboard.ItemDelivery{Number: 7, Body: "held"})

	status, body := f.get(heldPRPath, 7, false)

	require.Equal(t, http.StatusOK, status)
	assert.EqualValues(t, 1, f.source.reads.Load())
	assert.NotContains(t, body, "partial")
	description, _ := body["description"].(map[string]any)
	assert.Equal(t, "read live", description["text"])
	_, kept := f.get(heldPRPath, 7, true)
	assert.NotContains(t, kept, "partial", "the kept live read answers once there is one")
	assert.InDelta(t, 3, kept["commentCount"], 0)
}

func TestPullRequestDetails_CachedWithNoDeliveryIsAMiss(t *testing.T) {
	t.Parallel()
	f := newHeldItemFixture(t)

	status, _ := f.get(heldPRPath, 7, true)

	assert.Equal(t, http.StatusNotFound, status)
}

func TestPullRequestDetails_ALaterDeliveryReplacesTheHeldDescription(t *testing.T) {
	t.Parallel()
	f := newHeldItemFixture(t)
	f.deliver(dashboard.ItemPullRequest, dashboard.ItemDelivery{Number: 7, Body: "old", At: 200})
	f.deliver(dashboard.ItemPullRequest, dashboard.ItemDelivery{Number: 7, Body: "new", At: 300})

	_, body := f.get(heldPRPath, 7, true)

	description, _ := body["description"].(map[string]any)
	assert.Equal(t, "new", description["text"])
}

func TestPullRequestDetails_ADeliveryThatArrivesLateDoesNotReplaceANewerOne(t *testing.T) {
	t.Parallel()
	f := newHeldItemFixture(t)
	f.deliver(dashboard.ItemPullRequest, dashboard.ItemDelivery{Number: 7, Body: "new", At: 300})
	f.deliver(dashboard.ItemPullRequest, dashboard.ItemDelivery{Number: 7, Body: "old", At: 200})

	_, body := f.get(heldPRPath, 7, true)

	description, _ := body["description"].(map[string]any)
	assert.Equal(t, "new", description["text"])
}

func TestPullRequestDetails_AHeldDescriptionIsPerPullRequestAndRepository(t *testing.T) {
	t.Parallel()
	f := newHeldItemFixture(t)
	f.deliver(dashboard.ItemPullRequest, dashboard.ItemDelivery{Number: 7, Body: "seven"})
	f.svc.Delivered(dashboard.RepoChange{
		Forge: dashboard.ForgeGitHub, Repo: "alrayyes/other",
		Item: &dashboard.ItemDelivery{Row: dashboard.ItemPullRequest, Number: 8, Body: "elsewhere"},
	})

	other, _ := f.get(heldPRPath, 8, true)

	assert.Equal(t, http.StatusNotFound, other)
}

func TestPullRequestDetails_AReleasePullRequestsHeldDescriptionIsItsReleaseNotes(t *testing.T) {
	t.Parallel()
	f := newHeldItemFixture(t)
	f.deliver(dashboard.ItemPullRequest, dashboard.ItemDelivery{Number: 7, Body: "plain"})

	_, body := f.get(heldPRPath, 7, true)

	assert.Contains(t, body, "releaseNotes", "always present")
	assert.Nil(t, body["releaseNotes"], "a pull request the board doesn't list as a release has none")
}

func TestIssueDetails_CachedAfterADeliveryShowsTheDescriptionAndStateWithNoForgeRead(t *testing.T) {
	t.Parallel()
	f := newHeldItemFixture(t)
	f.deliver(dashboard.ItemIssueRow, dashboard.ItemDelivery{Number: 3, Body: "It breaks.", State: dashboard.IssueStateClosed})

	status, body := f.get(heldIssuePath, 3, true)

	require.Equal(t, http.StatusOK, status)
	description, _ := body["description"].(map[string]any)
	assert.Equal(t, "It breaks.", description["text"])
	assert.Equal(t, "closed", body["state"])
	assert.Equal(t, "issue", body["kind"])
	assert.Equal(t, true, body["partial"])
	assert.NotContains(t, body, "current")
	assert.Equal(t, []any{}, body["references"], "no reference is claimed")
	assert.Zero(t, f.source.reads.Load(), "the forge was not read")
}

func TestIssueDetails_ADeletedIssueHoldsNothing(t *testing.T) {
	t.Parallel()
	f := newHeldItemFixture(t)
	f.deliver(dashboard.ItemIssueRow, dashboard.ItemDelivery{Number: 3, Body: "It breaks.", State: dashboard.IssueStateOpen})
	f.deliver(dashboard.ItemIssueRow, dashboard.ItemDelivery{Number: 3, Gone: true})

	status, _ := f.get(heldIssuePath, 3, true)

	assert.Equal(t, http.StatusNotFound, status)
}

func TestIssueDetails_AHeldPullRequestIsNotServedAsAnIssue(t *testing.T) {
	t.Parallel()
	f := newHeldItemFixture(t)
	f.deliver(dashboard.ItemPullRequest, dashboard.ItemDelivery{Number: 3, Body: "a pull request"})

	status, _ := f.get(heldIssuePath, 3, true)

	assert.Equal(t, http.StatusNotFound, status)
}
