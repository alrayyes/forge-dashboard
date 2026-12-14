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

// #7198: the pull request listing carries the milestone, so naming it on the
// row costs no further request.
func TestListOpenPullRequests_CarriesTheMilestone(t *testing.T) {
	t.Parallel()
	mux := http.NewServeMux()
	mux.HandleFunc("/api/v1/repos/alrayyes/a/pulls", func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Query().Get("page") != "1" {
			writeJSON(t, w, []map[string]any{})

			return
		}
		writeJSON(t, w, []map[string]any{
			{"number": 12, "milestone": map[string]any{"id": 3, "title": "v2.0", "state": "open"}},
			{"number": 11, "milestone": nil},
		})
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	prs, err := forgejo.NewClient(srv.URL, "test-token", "").ListOpenPullRequests(t.Context(), "alrayyes", "a", "alrayyes/a")

	require.NoError(t, err)
	require.Len(t, prs, 2)
	byNumber := map[int]*dashboard.PullRequestMilestone{}
	for _, p := range prs {
		byNumber[p.Number] = p.Milestone
	}
	require.NotNil(t, byNumber[12])
	assert.Equal(t, 3, byNumber[12].Number)
	assert.Equal(t, "v2.0", byNumber[12].Title)
	assert.Nil(t, byNumber[11])
}

func TestListOpenPullRequests_CarriesTheMilestoneIssueCounts(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("/api/v1/repos/alrayyes/a/pulls", func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Query().Get("page") != "1" {
			writeJSON(t, w, []map[string]any{})

			return
		}
		writeJSON(t, w, []map[string]any{
			{"number": 12, "milestone": map[string]any{"id": 3, "title": "v2.0", "state": "open", "open_issues": 4, "closed_issues": 6}},
		})
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	prs, err := forgejo.NewClient(srv.URL, "test-token", "").ListOpenPullRequests(t.Context(), "alrayyes", "a", "alrayyes/a")

	require.NoError(t, err)
	require.Len(t, prs, 1)
	require.NotNil(t, prs[0].Milestone.OpenCount)
	assert.Equal(t, 4, *prs[0].Milestone.OpenCount)
}
