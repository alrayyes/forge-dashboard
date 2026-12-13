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
	assert.Equal(t, &dashboard.PullRequestMilestone{Number: 3, Title: "v2.0"}, byNumber[12])
	assert.Nil(t, byNumber[11])
}
