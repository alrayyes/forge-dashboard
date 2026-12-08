package forgejo_test

import (
	"net/http"
	"net/http/httptest"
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
	mux.HandleFunc("/api/v1/repos/alrayyes/a/issues", func(w http.ResponseWriter, _ *http.Request) {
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

	issues, err := forgejo.NewClient(srv.URL, "test-token", "").ListOpenIssues(t.Context(), "alrayyes", "a", "alrayyes/a")

	require.NoError(t, err)
	require.Len(t, issues, 4)
	due := "2026-03-31"
	want := dashboard.Milestone{
		Number: 42, Title: "v2.0", State: dashboard.MilestoneOpen, DueOn: &due,
		OpenCount: 2, ClosedCount: 5, URL: "https://git.example/alrayyes/a/milestone/42",
	}
	assert.Equal(t, &want, issues[0].Milestone)
	assert.Equal(t, &want, issues[1].Milestone)
	undated := want
	undated.DueOn = nil
	assert.Equal(t, &undated, issues[2].Milestone)
	assert.Nil(t, issues[3].Milestone)
}
