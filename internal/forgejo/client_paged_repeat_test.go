package forgejo_test

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/forgejo"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// pagedNumbers serves list path in two pages, so that a number the first page
// ends on is the one the second page starts with: what a forge does when an
// item is added between the two reads.
func pagedNumbers(t *testing.T, path string, first, second []int) *httptest.Server {
	t.Helper()

	item := func(n int) map[string]any {
		return map[string]any{
			"number": n, "title": fmt.Sprintf("item %d", n), "html_url": fmt.Sprintf("https://x/%d", n),
			"user": map[string]string{"login": "u"}, "head": map[string]string{"sha": ""}, "base": map[string]string{"sha": ""},
		}
	}
	mux := http.NewServeMux()
	var srv *httptest.Server
	mux.HandleFunc(path, func(w http.ResponseWriter, r *http.Request) {
		numbers := second
		if r.URL.Query().Get("page") == "" || r.URL.Query().Get("page") == "1" {
			numbers = first
			w.Header().Set("Link", fmt.Sprintf(`<%s%s?page=2>; rel="next"`, srv.URL, path))
		}
		out := make([]map[string]any, 0, len(numbers))
		for _, n := range numbers {
			out = append(out, item(n))
		}
		writeJSON(t, w, out)
	})
	srv = httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	return srv
}

func TestListOpenPullRequests_ListsARepeatedPullRequestOnce(t *testing.T) {
	t.Parallel()

	srv := pagedNumbers(t, "/api/v1/repos/alrayyes/a/pulls", []int{4, 3, 2}, []int{2, 1})

	prs, err := forgejo.NewClient(srv.URL, "test-token", "").ListOpenPullRequests(t.Context(), "alrayyes", "a", "alrayyes/a")

	require.NoError(t, err)
	got := make([]int, 0, len(prs))
	for _, p := range prs {
		got = append(got, p.Number)
	}
	assert.Equal(t, []int{4, 3, 2, 1}, got)
}

func TestListOpenIssues_ListsARepeatedIssueOnce(t *testing.T) {
	t.Parallel()

	srv := pagedNumbers(t, "/api/v1/repos/alrayyes/a/issues", []int{4, 3, 2}, []int{2, 1})

	issues, err := forgejo.NewClient(srv.URL, "test-token", "").ListOpenIssues(t.Context(), "alrayyes", "a", "alrayyes/a")

	require.NoError(t, err)
	got := make([]int, 0, len(issues))
	for _, i := range issues {
		got = append(got, i.Number)
	}
	assert.Equal(t, []int{4, 3, 2, 1}, got)
}
