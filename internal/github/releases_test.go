package github_test

import (
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func listReleases(t *testing.T) []dashboard.PublishedRelease {
	t.Helper()

	mux := http.NewServeMux()
	mux.HandleFunc("/repos/a/b/releases", func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Query().Get("page") == "2" {
			writeJSON(t, w, []map[string]any{{"id": 3, "tag_name": "v0.9.0-rc.1", "prerelease": true, "published_at": "2026-11-01T10:00:00Z"}})

			return
		}
		w.Header().Set("Link", `<http://`+r.Host+r.URL.Path+`?page=2>; rel="next"`)
		writeJSON(t, w, []map[string]any{
			{"id": 2, "tag_name": "v1.1.0", "draft": true},
			{
				"id": 1, "tag_name": "v1.0.0", "name": "First", "html_url": "https://x/1",
				"body": "## Notes\n- The first one", "published_at": "2026-12-01T10:00:00Z",
			},
		})
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	releases, err := github.NewClient("test-token", srv.URL).ListReleases(t.Context(), "a", "b")
	require.NoError(t, err)

	return releases
}

func TestListReleases_FollowsEveryPageAndLeavesDraftsOut(t *testing.T) {
	t.Parallel()

	var tags []string
	for _, r := range listReleases(t) {
		tags = append(tags, r.Tag)
	}

	assert.Equal(t, []string{"v1.0.0", "v0.9.0-rc.1"}, tags)
}

func TestListReleases_CarriesWhatTheListShows(t *testing.T) {
	t.Parallel()

	assert.Equal(t, dashboard.PublishedRelease{
		Forge: dashboard.ForgeGitHub, Repo: "a/b", ID: 1, Tag: "v1.0.0", Name: "First", URL: "https://x/1",
		PublishedAt: time.Date(2026, 12, 1, 10, 0, 0, 0, time.UTC), Summary: "The first one", Refs: []dashboard.IssueRef{},
	}, listReleases(t)[0])
}
