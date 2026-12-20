package github_test

import (
	"net/http"
	"net/http/httptest"
	"strconv"
	"sync"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const (
	headSHA    = "0123456789abcdef0123456789abcdef01234567"
	newHeadSHA = "89abcdef0123456789abcdef0123456789abcdef"
	taggedSHA  = "fedcba9876543210fedcba9876543210fedcba98"
)

// releaseForge serves one repository with a release, and counts the
// comparisons asked of it.
type releaseForge struct {
	mu       sync.Mutex
	head     string
	release  any
	aheadBy  int
	status   int
	limited  bool
	compares []string
}

func newReleaseForge(t *testing.T) (*releaseForge, *github.Client) {
	t.Helper()

	f := &releaseForge{head: headSHA, aheadBy: 5, release: releaseNode("v2.4.1", taggedSHA)}
	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, _ *http.Request) {
		f.mu.Lock()
		defer f.mu.Unlock()

		ref := branchRef(nil)
		ref["target"].(map[string]any)["oid"] = f.head
		node := map[string]any{
			"name": "a", "url": "https://github.com/alrayyes/a", "viewerPermission": "WRITE",
			"owner":            map[string]any{"login": "alrayyes"},
			"pullRequests":     map[string]any{"nodes": []map[string]any{}},
			"issues":           map[string]any{"nodes": []map[string]any{}},
			"defaultBranchRef": ref,
			"latestRelease":    f.release,
		}
		writeJSON(t, w, map[string]any{"data": map[string]any{
			"rateLimit":  map[string]any{"limit": 5000, "remaining": 5000, "resetAt": "2026-09-14T16:00:00Z"},
			"repository": node,
			"viewer": map[string]any{"repositories": map[string]any{
				"pageInfo": map[string]any{"hasNextPage": false},
				"nodes":    []map[string]any{node},
			}},
		}})
	})
	mux.HandleFunc("/repos/alrayyes/a/compare/", func(w http.ResponseWriter, r *http.Request) {
		f.mu.Lock()
		defer f.mu.Unlock()

		f.compares = append(f.compares, r.URL.Path+"?"+r.URL.RawQuery)
		if f.status != 0 {
			if f.limited {
				w.Header().Set("X-RateLimit-Remaining", "0")
				w.Header().Set("X-RateLimit-Reset", strconv.FormatInt(time.Now().Add(time.Hour).Unix(), 10))
			}
			w.WriteHeader(f.status)

			return
		}
		commits := []map[string]any{}
		if f.aheadBy > 0 {
			commits = append(commits, map[string]any{"commit": map[string]any{
				"committer": map[string]any{"date": "2026-10-01T09:00:00Z"},
			}})
		}
		writeJSON(t, w, map[string]any{"ahead_by": f.aheadBy, "commits": commits})
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	return f, github.NewClient("test-token", srv.URL)
}

func releaseNode(tag, sha string) map[string]any {
	return map[string]any{
		"tagName": tag, "url": "https://github.com/alrayyes/a/releases/tag/" + tag,
		"tagCommit": map[string]any{"oid": sha},
	}
}

func (f *releaseForge) set(change func()) {
	f.mu.Lock()
	defer f.mu.Unlock()
	change()
}

func (f *releaseForge) asked() []string {
	f.mu.Lock()
	defer f.mu.Unlock()

	return append([]string(nil), f.compares...)
}

func sweptRow(t *testing.T, c *github.Client) dashboard.MainBranch {
	t.Helper()

	result := c.Fetch(t.Context())
	require.True(t, result.Health.Reachable)
	require.Len(t, result.MainBranches, 1)

	return result.MainBranches[0]
}

func TestFetch_MainBranch_Unreleased(t *testing.T) {
	t.Parallel()

	oldest := time.Date(2026, 10, 1, 9, 0, 0, 0, time.UTC)

	t.Run("commits since the release are counted, with the oldest one's date", func(t *testing.T) {
		t.Parallel()
		f, c := newReleaseForge(t)

		row := sweptRow(t, c)

		require.NotNil(t, row.Unreleased)
		assert.Equal(t, 5, row.Unreleased.Commits)
		require.NotNil(t, row.Unreleased.OldestCommittedAt)
		assert.True(t, row.Unreleased.OldestCommittedAt.Equal(oldest))
		assert.Equal(t, []string{"/repos/alrayyes/a/compare/" + taggedSHA + "..." + headSHA + "?per_page=1"}, f.asked())
	})

	t.Run("a release at the branch head asks nothing", func(t *testing.T) {
		t.Parallel()
		f, c := newReleaseForge(t)
		f.set(func() { f.release = releaseNode("v2.4.1", headSHA) })

		assert.Nil(t, sweptRow(t, c).Unreleased)
		assert.Empty(t, f.asked())
	})

	t.Run("a release ahead of the branch has nothing unreleased", func(t *testing.T) {
		t.Parallel()
		f, c := newReleaseForge(t)
		f.set(func() { f.aheadBy = 0 })

		assert.Nil(t, sweptRow(t, c).Unreleased)
	})

	t.Run("a repository with no release asks nothing", func(t *testing.T) {
		t.Parallel()
		f, c := newReleaseForge(t)
		f.set(func() { f.release = nil })

		assert.Nil(t, sweptRow(t, c).Unreleased)
		assert.Empty(t, f.asked())
	})

	t.Run("an unchanged branch and release are compared once", func(t *testing.T) {
		t.Parallel()
		f, c := newReleaseForge(t)

		sweptRow(t, c)
		row := sweptRow(t, c)

		require.NotNil(t, row.Unreleased)
		assert.Equal(t, 5, row.Unreleased.Commits)
		assert.Len(t, f.asked(), 1)
	})

	t.Run("a push is compared again, on the webhook refresh too", func(t *testing.T) {
		t.Parallel()
		f, c := newReleaseForge(t)
		sweptRow(t, c)
		f.set(func() { f.head, f.aheadBy = newHeadSHA, 6 })

		row, err := c.FetchMainBranch(t.Context(), "alrayyes", "a", "alrayyes/a")

		require.NoError(t, err)
		require.NotNil(t, row.Unreleased)
		assert.Equal(t, 6, row.Unreleased.Commits)
		assert.Len(t, f.asked(), 2)
	})

	t.Run("a failed comparison keeps the last count and is asked again", func(t *testing.T) {
		t.Parallel()
		f, c := newReleaseForge(t)
		sweptRow(t, c)
		f.set(func() { f.head, f.status = newHeadSHA, http.StatusInternalServerError })

		row := sweptRow(t, c)
		sweptRow(t, c)

		require.NotNil(t, row.Unreleased)
		assert.Equal(t, 5, row.Unreleased.Commits)
		assert.Len(t, f.asked(), 3)
	})

	t.Run("a failed comparison never carries a count over to another release", func(t *testing.T) {
		t.Parallel()
		f, c := newReleaseForge(t)
		sweptRow(t, c)
		f.set(func() {
			f.release, f.status = releaseNode("v2.5.0", newHeadSHA), http.StatusInternalServerError
		})

		row := sweptRow(t, c)

		require.NotNil(t, row.Unreleased)
		assert.True(t, row.Unreleased.Unknown)
		assert.Zero(t, row.Unreleased.Commits)
	})

	t.Run("a failed comparison with nothing held says unknown and is asked again", func(t *testing.T) {
		t.Parallel()
		f, c := newReleaseForge(t)
		f.set(func() { f.status = http.StatusInternalServerError })

		first := sweptRow(t, c)
		f.set(func() { f.status = 0 })
		second := sweptRow(t, c)

		require.NotNil(t, first.Unreleased)
		assert.True(t, first.Unreleased.Unknown)
		require.NotNil(t, second.Unreleased)
		assert.False(t, second.Unreleased.Unknown)
		assert.Equal(t, 5, second.Unreleased.Commits)
	})

	t.Run("a rate limited comparison is unknown, not a remembered refusal", func(t *testing.T) {
		t.Parallel()
		f, c := newReleaseForge(t)
		f.set(func() { f.status, f.limited = http.StatusForbidden, true })

		sweptRow(t, c)
		row := sweptRow(t, c)

		require.NotNil(t, row.Unreleased)
		assert.True(t, row.Unreleased.Unknown)
	})

	t.Run("a refusal is forgotten after a while", func(t *testing.T) {
		t.Parallel()
		f, c := newReleaseForge(t)
		f.set(func() { f.status = http.StatusForbidden })
		sweptRow(t, c)
		sweptRow(t, c)
		assert.Len(t, f.asked(), 1)

		c.ExpireRefusals()
		f.set(func() { f.status = 0 })
		row := sweptRow(t, c)

		require.NotNil(t, row.Unreleased)
		assert.Equal(t, 5, row.Unreleased.Commits)
		assert.Len(t, f.asked(), 2)
	})

	t.Run("a comparison the forge refuses is not asked again for the same commits", func(t *testing.T) {
		t.Parallel()
		f, c := newReleaseForge(t)
		f.set(func() { f.status = http.StatusNotFound })

		sweptRow(t, c)

		assert.Nil(t, sweptRow(t, c).Unreleased)
		assert.Len(t, f.asked(), 1)
	})
}
