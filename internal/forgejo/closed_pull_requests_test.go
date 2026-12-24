package forgejo_test

import (
	"net/http"
	"net/http/httptest"
	"net/url"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/forgejo"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func closedPullRow(number int, merged bool) map[string]any {
	pull := map[string]any{"merged": merged, "merged_at": nil}
	if merged {
		pull["merged_at"] = "2026-12-10T10:00:00Z"
	}

	return map[string]any{
		"number": number, "title": "a change", "html_url": "https://x/7", "state": "closed",
		"user":         map[string]any{"login": "u", "avatar_url": "https://x/a.png"},
		"labels":       []map[string]string{{"name": "bug", "color": "d73a4a"}},
		"created_at":   "2026-12-01T10:00:00Z",
		"closed_at":    "2026-12-10T10:00:00Z",
		"pull_request": pull,
	}
}

func readClosedPulls(t *testing.T, rows ...map[string]any) ([]dashboard.ClosedPullRequest, []url.Values) {
	t.Helper()

	var queries []url.Values
	mux := http.NewServeMux()
	mux.HandleFunc("/api/v1/repos/alrayyes/a/issues", func(w http.ResponseWriter, r *http.Request) {
		queries = append(queries, r.URL.Query())
		writeJSON(t, w, append([]map[string]any{}, rows...))
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	got, err := forgejo.NewClient(srv.URL, "test-token").ReadClosedPullRequests(t.Context(), []string{"alrayyes/a"}, time.Date(2026, 12, 5, 0, 0, 0, 0, time.UTC))
	require.NoError(t, err)

	return got, queries
}

func TestReadClosedPullRequests_MapsMergedAndUnmergedOnes(t *testing.T) {
	t.Parallel()

	got, _ := readClosedPulls(t, closedPullRow(7, true), closedPullRow(8, false))

	require.Len(t, got, 2)
	merged := time.Date(2026, 12, 10, 10, 0, 0, 0, time.UTC)
	require.NotNil(t, got[0].MergedAt)
	assert.True(t, merged.Equal(*got[0].MergedAt))
	assert.Equal(t, "alrayyes/a", got[0].Repo)
	assert.Equal(t, "u", got[0].Author)
	assert.Equal(t, []dashboard.Label{{Name: "bug", Color: "d73a4a"}}, got[0].Labels)
	assert.Nil(t, got[1].MergedAt)
}

func TestReadClosedPullRequests_AskForClosedPullRequestsChangedSinceInOneCall(t *testing.T) {
	t.Parallel()

	got, queries := readClosedPulls(t)

	assert.Empty(t, got)
	require.Len(t, queries, 1)
	assert.Equal(t, "closed", queries[0].Get("state"))
	assert.Equal(t, "pulls", queries[0].Get("type"))
	assert.Equal(t, "2026-12-05T00:00:00Z", queries[0].Get("since"))
}

func TestReadClosedPullRequests_AFirstFillIsOneCallPerPage(t *testing.T) {
	t.Parallel()

	calls := 0
	mux := http.NewServeMux()
	mux.HandleFunc("/api/v1/repos/alrayyes/a/issues", func(w http.ResponseWriter, r *http.Request) {
		calls++
		if r.URL.Query().Get("page") != "2" {
			w.Header().Set("Link", `<http://x/api/v1/repos/alrayyes/a/issues?page=2>; rel="next"`)
			writeJSON(t, w, []map[string]any{closedPullRow(7, true)})

			return
		}
		writeJSON(t, w, []map[string]any{closedPullRow(8, false)})
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	got, err := forgejo.NewClient(srv.URL, "test-token").ReadClosedPullRequests(t.Context(), []string{"alrayyes/a"}, time.Date(2026, 12, 5, 0, 0, 0, 0, time.UTC))

	require.NoError(t, err)
	assert.Len(t, got, 2)
	assert.Equal(t, 2, calls)
}
