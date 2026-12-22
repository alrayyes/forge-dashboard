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

// milestoneListForge answers a repository's milestone list and the issue
// counts under it. Its own counts include pull requests.
type milestoneListForge struct {
	mu      sync.Mutex
	counted []url.Values
	// open is the milestone's own open count, which a test moves.
	open int
}

func (f *milestoneListForge) server(t *testing.T) *httptest.Server {
	t.Helper()
	mux := http.NewServeMux()
	mux.HandleFunc("/api/v1/repos/alrayyes/a/milestones", func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Query().Get("state") != "all" {
			t.Errorf("the milestones are listed in every state, got %q", r.URL.Query().Get("state"))
		}
		if r.URL.Query().Get("page") == "2" {
			writeJSON(t, w, []map[string]any{{"id": 8, "title": "empty", "state": "closed", "closed_at": "2026-05-02T00:00:00Z"}})

			return
		}
		w.Header().Set("Link", `<http://`+r.Host+r.URL.Path+`?page=2>; rel="next"`)
		writeJSON(t, w, []map[string]any{{
			"id": 42, "title": "v2.0", "description": "The big one.", "state": "open", "due_on": "2026-12-31T00:00:00Z",
			"open_issues": f.open, "closed_issues": 9, "created_at": "2026-09-01T08:00:00Z", "updated_at": "2026-11-30T12:00:00Z",
		}})
	})
	mux.HandleFunc("/api/v1/repos/alrayyes/a/issues", func(w http.ResponseWriter, r *http.Request) {
		f.mu.Lock()
		f.counted = append(f.counted, r.URL.Query())
		f.mu.Unlock()
		w.Header().Set("X-Total-Count", strconv.Itoa(map[string]int{"open": 4, "closed": 7}[r.URL.Query().Get("state")]))
		writeJSON(t, w, []map[string]any{})
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	return srv
}

func (f *milestoneListForge) countReads() int {
	f.mu.Lock()
	defer f.mu.Unlock()

	return len(f.counted)
}

// Every page of milestones is listed, open and closed, with issue-only counts
// and the facts the list shows.
func TestListMilestones_FollowsEveryPageWithIssueOnlyCounts(t *testing.T) {
	t.Parallel()
	f := &milestoneListForge{open: 5}
	srv := f.server(t)

	got, err := forgejo.NewClient(srv.URL, "test-token").ListMilestones(t.Context(), "alrayyes", "a")

	require.NoError(t, err)
	assert.Equal(t, []dashboard.RepoMilestone{
		{
			Forge: dashboard.ForgeForgejo, Repo: "alrayyes/a", Number: 42, Title: "v2.0", Description: "The big one.",
			State: dashboard.MilestoneOpen, DueOn: "2026-12-31", OpenCount: 4, ClosedCount: 7,
			URL: srv.URL + "/alrayyes/a/milestone/42", UpdatedAt: time.Date(2026, 11, 30, 12, 0, 0, 0, time.UTC),
		},
		{
			Forge: dashboard.ForgeForgejo, Repo: "alrayyes/a", Number: 8, Title: "empty", State: dashboard.MilestoneClosed,
			URL: srv.URL + "/alrayyes/a/milestone/8", UpdatedAt: time.Date(2026, 5, 2, 0, 0, 0, 0, time.UTC),
		},
	}, got)
}

// A milestone is counted again only once the forge's own counts have moved, so
// a read that finds nothing new costs the list alone.
func TestListMilestones_CountsAgainOnlyWhenTheirsMoved(t *testing.T) {
	t.Parallel()
	f := &milestoneListForge{open: 5}
	srv := f.server(t)
	client := forgejo.NewClient(srv.URL, "test-token")
	_, err := client.ListMilestones(t.Context(), "alrayyes", "a")
	require.NoError(t, err)
	first := f.countReads()

	_, err = client.ListMilestones(t.Context(), "alrayyes", "a")
	require.NoError(t, err)

	assert.Equal(t, 2, first, "open and closed, and none for a milestone with no issues")
	assert.Equal(t, first, f.countReads())

	f.open = 6
	_, err = client.ListMilestones(t.Context(), "alrayyes", "a")
	require.NoError(t, err)

	assert.Equal(t, first+2, f.countReads())
}

// A repository with issues turned off answers 404, and has no milestones.
func TestListMilestones_NoIssues_IsNone(t *testing.T) {
	t.Parallel()
	srv := httptest.NewServer(http.NotFoundHandler())
	t.Cleanup(srv.Close)

	got, err := forgejo.NewClient(srv.URL, "test-token").ListMilestones(t.Context(), "alrayyes", "a")

	require.NoError(t, err)
	assert.Empty(t, got)
}

// A repository that can't be read is an error, not an empty list.
func TestListMilestones_ServerError(t *testing.T) {
	t.Parallel()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		http.Error(w, "boom", http.StatusInternalServerError)
	}))
	t.Cleanup(srv.Close)

	_, err := forgejo.NewClient(srv.URL, "test-token").ListMilestones(t.Context(), "alrayyes", "a")

	require.Error(t, err)
}
