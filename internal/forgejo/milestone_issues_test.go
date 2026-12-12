package forgejo_test

import (
	"net/http"
	"net/http/httptest"
	"net/url"
	"strconv"
	"sync"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/forgejo"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// milestoneIssuesForge answers a milestone, its issue list and the one-item
// reads that give the counts. Each state has its own total.
type milestoneIssuesForge struct {
	mu      sync.Mutex
	queries []url.Values
	hasNext bool
	empty   bool
	missing bool
	title   string
}

func (f *milestoneIssuesForge) server(t *testing.T) *httptest.Server {
	t.Helper()
	mux := http.NewServeMux()
	mux.HandleFunc("/api/v1/repos/alrayyes/a/milestones/42", func(w http.ResponseWriter, _ *http.Request) {
		if f.missing {
			http.NotFound(w, nil)

			return
		}
		// Forgejo's own counts include pull requests: 5 and 9 here.
		writeJSON(t, w, map[string]any{"id": 42, "title": f.milestoneTitle(), "state": "open", "due_on": "2026-12-31T00:00:00Z", "open_issues": 5, "closed_issues": 9, "description": "The first release.", "created_at": "2026-09-01T08:00:00Z", "closed_at": "2026-11-30T12:00:00Z"})
	})
	mux.HandleFunc("/api/v1/repos/alrayyes/a/issues", func(w http.ResponseWriter, r *http.Request) {
		f.mu.Lock()
		f.queries = append(f.queries, r.URL.Query())
		f.mu.Unlock()
		totals := map[string]int{"open": 4, "closed": 7, "all": 11}
		w.Header().Set("X-Total-Count", strconv.Itoa(totals[r.URL.Query().Get("state")]))
		if f.hasNext && r.URL.Query().Get("limit") == "2" {
			w.Header().Set("Link", `<`+"http://"+r.Host+r.URL.Path+`?page=`+strconv.Itoa(2)+`&limit=2>; rel="next"`)
		}
		if f.empty {
			writeJSON(t, w, []map[string]any{})

			return
		}
		writeJSON(t, w, []map[string]any{
			{"number": 3, "title": "Open", "state": "open", "html_url": "https://git.example/alrayyes/a/issues/3", "closed_at": nil, "user": map[string]any{"login": "demo-a"}},
			{"number": 2, "title": "Done", "state": "closed", "html_url": "https://git.example/alrayyes/a/issues/2", "closed_at": "2026-11-02T10:00:00Z"},
		})
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	return srv
}

func (f *milestoneIssuesForge) milestoneTitle() string {
	if f.title != "" {
		return f.title
	}

	return "v2.0"
}

func (f *milestoneIssuesForge) listQuery() url.Values {
	f.mu.Lock()
	defer f.mu.Unlock()
	for _, q := range f.queries {
		if q.Get("limit") != "1" {
			return q
		}
	}

	return nil
}

func TestGetMilestoneIssues_ReadsOneStatesPageOfIssuesOnly(t *testing.T) {
	t.Parallel()

	f := &milestoneIssuesForge{}
	srv := f.server(t)

	got, err := forgejo.NewClient(srv.URL, "test-token", "").GetMilestoneIssues(t.Context(), "alrayyes", "a", 42, dashboard.MilestoneIssuesAll, "", 30)

	require.NoError(t, err)
	q := f.listQuery()
	assert.Equal(t, "issues", q.Get("type"), "pull requests are left out")
	assert.Equal(t, "all", q.Get("state"))
	assert.Equal(t, "v2.0", q.Get("milestones"), "by name, which Forgejo matches before it tries an ID, so another milestone titled like this one's ID can't stand in for it")
	assert.Equal(t, "latest", q.Get("sort"), "newest created first, which is newest issue number first")
	assert.Equal(t, "30", q.Get("limit"))
	assert.Equal(t, "alrayyes/a", got.Repo)
	assert.Equal(t, "v2.0", got.Milestone.Title)
	assert.Equal(t, srv.URL+"/alrayyes/a/milestone/42", got.Milestone.URL)
	assert.Equal(t, 4, got.OpenCount, "issues only, not the milestone's own 5")
	assert.Equal(t, 7, got.ClosedCount, "issues only, not the milestone's own 9")
	require.Len(t, got.Items, 2)
	assert.Equal(t, dashboard.IssueStateOpen, got.Items[0].State)
	assert.Equal(t, dashboard.IssueStateClosed, got.Items[1].State)
	require.NotNil(t, got.Items[1].ClosedAt)
	assert.Nil(t, got.Items[1].ClosedBy, "Forgejo's issue read doesn't name the pull request that closed it")
	assert.Nil(t, got.NextCursor)
	assert.Nil(t, got.MoreURL)
}

func TestGetMilestoneIssues_ACutOffListGivesTheNextPage(t *testing.T) {
	t.Parallel()

	f := &milestoneIssuesForge{hasNext: true}
	srv := f.server(t)

	got, err := forgejo.NewClient(srv.URL, "test-token", "").GetMilestoneIssues(t.Context(), "alrayyes", "a", 42, dashboard.MilestoneIssuesOpen, "", 2)

	require.NoError(t, err)
	require.NotNil(t, got.NextCursor)
	assert.Equal(t, "2.2", *got.NextCursor, "page 2 of pages of 2")
	require.NotNil(t, got.MoreURL)
	assert.Equal(t, srv.URL+"/alrayyes/a/milestone/42", *got.MoreURL)
}

func TestGetMilestoneIssues_ACursorAsksForItsPage(t *testing.T) {
	t.Parallel()

	f := &milestoneIssuesForge{}
	srv := f.server(t)

	_, err := forgejo.NewClient(srv.URL, "test-token", "").GetMilestoneIssues(t.Context(), "alrayyes", "a", 42, dashboard.MilestoneIssuesClosed, "3.2", 2)

	require.NoError(t, err)
	assert.Equal(t, "3", f.listQuery().Get("page"))
}

func TestGetMilestoneIssues_AValidCursorPastTheLastPageIsEmptyNotAnError(t *testing.T) {
	t.Parallel()

	f := &milestoneIssuesForge{empty: true}
	srv := f.server(t)

	got, err := forgejo.NewClient(srv.URL, "test-token", "").GetMilestoneIssues(t.Context(), "alrayyes", "a", 42, dashboard.MilestoneIssuesOpen, "99.2", 2)

	require.NoError(t, err)
	assert.Empty(t, got.Items)
	assert.Nil(t, got.NextCursor)
}

func TestGetMilestoneIssues_ACursorForAnotherPageSizeOrNoneAtAllIsInvalid(t *testing.T) {
	t.Parallel()

	for _, cursor := range []string{"junk", "3.5", "0.2", "3."} {
		t.Run(cursor, func(t *testing.T) {
			t.Parallel()
			srv := (&milestoneIssuesForge{}).server(t)

			_, err := forgejo.NewClient(srv.URL, "test-token", "").GetMilestoneIssues(t.Context(), "alrayyes", "a", 42, dashboard.MilestoneIssuesAll, cursor, 2)

			require.ErrorIs(t, err, dashboard.ErrInvalidCursor)
		})
	}
}

func TestGetMilestoneIssues_AMissingMilestoneIsNotFound(t *testing.T) {
	t.Parallel()

	srv := (&milestoneIssuesForge{missing: true}).server(t)

	_, err := forgejo.NewClient(srv.URL, "test-token", "").GetMilestoneIssues(t.Context(), "alrayyes", "a", 42, dashboard.MilestoneIssuesAll, "", 30)

	var clientErr *dashboard.ClientError
	require.ErrorAs(t, err, &clientErr)
	assert.Equal(t, dashboard.ForgeErrorNotFound, clientErr.Kind)
}

func TestGetMilestoneIssues_ATitleThatCantBeAListFallsBackToTheID(t *testing.T) {
	t.Parallel()

	f := &milestoneIssuesForge{title: "v2,0"}
	srv := f.server(t)

	_, err := forgejo.NewClient(srv.URL, "test-token", "").GetMilestoneIssues(t.Context(), "alrayyes", "a", 42, dashboard.MilestoneIssuesAll, "", 30)

	require.NoError(t, err)
	assert.Equal(t, "42", f.listQuery().Get("milestones"), "Forgejo splits the filter at commas")
}

func TestGetMilestoneIssues_AllStatesIsOneCountReadNotTwo(t *testing.T) {
	t.Parallel()

	f := &milestoneIssuesForge{}
	srv := f.server(t)

	got, err := forgejo.NewClient(srv.URL, "test-token", "").GetMilestoneIssues(t.Context(), "alrayyes", "a", 42, dashboard.MilestoneIssuesAll, "", 30)

	require.NoError(t, err)
	f.mu.Lock()
	defer f.mu.Unlock()
	assert.Len(t, f.queries, 2, "the page, and the open count; closed is the page's total less open")
	assert.Equal(t, 4, got.OpenCount)
	assert.Equal(t, 7, got.ClosedCount)
}

func TestGetMilestoneIssues_TheHeaderCarriesTheMilestonesDescription(t *testing.T) {
	t.Parallel()
	srv := (&milestoneIssuesForge{}).server(t)

	got, err := forgejo.NewClient(srv.URL, "test-token", "").GetMilestoneIssues(t.Context(), "alrayyes", "a", 42, dashboard.MilestoneIssuesAll, "", 30)

	require.NoError(t, err)
	assert.Equal(t, "The first release.", got.Milestone.Description)
}

func TestGetMilestoneIssues_TheHeaderCarriesWhenTheMilestoneWasCreated(t *testing.T) {
	t.Parallel()
	srv := (&milestoneIssuesForge{}).server(t)

	got, err := forgejo.NewClient(srv.URL, "test-token", "").GetMilestoneIssues(t.Context(), "alrayyes", "a", 42, dashboard.MilestoneIssuesAll, "", 30)

	require.NoError(t, err)
	require.NotNil(t, got.Milestone.CreatedAt)
	assert.Equal(t, time.Date(2026, 9, 1, 8, 0, 0, 0, time.UTC), got.Milestone.CreatedAt.UTC())
}

func TestGetMilestoneIssues_TheHeaderCarriesWhenTheMilestoneWasClosed(t *testing.T) {
	t.Parallel()
	srv := (&milestoneIssuesForge{}).server(t)

	got, err := forgejo.NewClient(srv.URL, "test-token", "").GetMilestoneIssues(t.Context(), "alrayyes", "a", 42, dashboard.MilestoneIssuesAll, "", 30)

	require.NoError(t, err)
	require.NotNil(t, got.Milestone.ClosedAt)
	assert.Equal(t, time.Date(2026, 11, 30, 12, 0, 0, 0, time.UTC), got.Milestone.ClosedAt.UTC())
}
