package forgejo_test

import (
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/forgejo"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// Forgejo puts the milestone in the issue list itself. It has an ID and no
// number or address, and dates it in the server's own timezone: late on the
// 31st at -11:00 or early on it at +14:00 is still the 31st.
func TestListOpenIssues_CarriesTheMilestone(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	var closedReads atomic.Int32
	mux.HandleFunc("/api/v1/repos/alrayyes/a/issues", func(w http.ResponseWriter, r *http.Request) {
		// The milestone's own counts include pull requests (2 and 5 here); the
		// closed issues are read as a one item page's total.
		if r.URL.Query().Get("state") == "closed" {
			closedReads.Add(1)
			assert.Equal(t, "issues", r.URL.Query().Get("type"))
			assert.Equal(t, "v2.0", r.URL.Query().Get("milestones"))
			w.Header().Set("X-Total-Count", "4")
			writeJSON(t, w, []map[string]any{})

			return
		}
		milestone := func(due any) map[string]any {
			return map[string]any{"id": 42, "title": "v2.0", "state": "open", "due_on": due, "open_issues": 2, "closed_issues": 5}
		}
		writeJSON(t, w, []map[string]any{
			{"number": 1, "html_url": "https://git.example/alrayyes/a/issues/1", "milestone": milestone("2026-03-31T23:59:59-11:00")},
			{"number": 2, "html_url": "https://git.example/alrayyes/a/issues/2", "milestone": milestone("2026-03-31T00:00:00+14:00")},
			{"number": 3, "html_url": "https://git.example/alrayyes/a/issues/3", "milestone": milestone(nil)},
			{"number": 4, "html_url": "https://git.example/alrayyes/a/issues/4", "milestone": nil},
		})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := forgejo.NewClient(srv.URL, "test-token", "")
	issues, err := client.ListOpenIssues(t.Context(), "alrayyes", "a", "alrayyes/a")

	require.NoError(t, err)
	require.Len(t, issues, 4)
	due := "2026-03-31"
	want := dashboard.Milestone{
		Number: 42, Title: "v2.0", State: dashboard.MilestoneOpen, DueOn: &due,
		OpenCount: 3, ClosedCount: 4, URL: "https://git.example/alrayyes/a/milestone/42",
	}
	assert.Equal(t, &want, issues[0].Milestone)
	assert.Equal(t, &want, issues[1].Milestone)
	undated := want
	undated.DueOn = nil
	assert.Equal(t, &undated, issues[2].Milestone)
	assert.Nil(t, issues[3].Milestone)

	// The closed count is read again only once the milestone's own count moves.
	_, err = client.ListOpenIssues(t.Context(), "alrayyes", "a", "alrayyes/a")
	require.NoError(t, err)
	assert.Equal(t, int32(1), closedReads.Load())
}

// A closed count that can't be read keeps the last one rather than failing the
// whole repository poll, as GitHub's search fallback does.
func TestListOpenIssues_AFailedClosedCountKeepsThePreviousOne(t *testing.T) {
	t.Parallel()

	var raw, failing atomic.Int32
	raw.Store(5)
	mux := http.NewServeMux()
	mux.HandleFunc("/api/v1/repos/alrayyes/a/issues", func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Query().Get("state") == "closed" {
			if failing.Load() == 1 {
				http.Error(w, "boom", http.StatusInternalServerError)

				return
			}
			w.Header().Set("X-Total-Count", "4")
			writeJSON(t, w, []map[string]any{})

			return
		}
		writeJSON(t, w, []map[string]any{{
			"number": 1, "html_url": "https://git.example/alrayyes/a/issues/1",
			"milestone": map[string]any{"id": 42, "title": "v2.0", "state": "open", "open_issues": 2, "closed_issues": raw.Load()},
		}})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()
	client := forgejo.NewClient(srv.URL, "test-token", "")

	_, err := client.ListOpenIssues(t.Context(), "alrayyes", "a", "alrayyes/a")
	require.NoError(t, err)

	raw.Store(6)
	failing.Store(1)
	issues, err := client.ListOpenIssues(t.Context(), "alrayyes", "a", "alrayyes/a")

	require.NoError(t, err)
	assert.Equal(t, 4, issues[0].Milestone.ClosedCount, "the count from the last good read")
}

func TestListOpenIssues_AClosedCountNeverReadFallsBackToTheForgesOwn(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("/api/v1/repos/alrayyes/a/issues", func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Query().Get("state") == "closed" {
			http.Error(w, "boom", http.StatusInternalServerError)

			return
		}
		writeJSON(t, w, []map[string]any{{
			"number": 1, "html_url": "https://git.example/alrayyes/a/issues/1",
			"milestone": map[string]any{"id": 42, "title": "v2.0", "state": "open", "open_issues": 2, "closed_issues": 5},
		}})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	issues, err := forgejo.NewClient(srv.URL, "test-token", "").ListOpenIssues(t.Context(), "alrayyes", "a", "alrayyes/a")

	require.NoError(t, err)
	assert.Equal(t, 5, issues[0].Milestone.ClosedCount)
}
