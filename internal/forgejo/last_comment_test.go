package forgejo_test

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/forgejo"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// The newest comment on an issue or pull request is not in Forgejo's list, only
// how many there are (#8177). So a row says who wrote the newest one only after a
// read of the comments, which is made once per change of the item, never more
// than a few per refresh, and never for an item without comments.

// commentForge serves repo alrayyes/a with the issues and pull requests the test
// gives, and a comment list that answers as Forgejo's does: every comment, the
// oldest first, whatever page is asked for. It counts the comment reads.
type commentForge struct {
	mu    sync.Mutex
	reads []string
	fail  bool
	// grown is the real number of comments when more arrived after the count was read.
	grown int
	// empty makes every comment list come back empty, as when the comments were deleted.
	empty   bool
	issues  []map[string]any
	pulls   []map[string]any
	reviews []map[string]any
}

// comments is the whole list of item number: comment n of it is by "newest-n",
// written n hours into the day and edited a day later.
func (f *commentForge) comments(number int) []map[string]any {
	count := f.grown
	for _, item := range append(append([]map[string]any(nil), f.issues...), f.pulls...) {
		if item["number"] == number {
			count = max(count, item["comments"].(int))
		}
	}
	out := []map[string]any{}
	for n := 1; n <= count && !f.empty; n++ {
		out = append(out, map[string]any{
			"id": n, "user": map[string]any{"login": "newest-" + strconv.Itoa(n)},
			"created_at": fmt.Sprintf("2026-12-20T%02d:00:00Z", n),
			"updated_at": fmt.Sprintf("2026-12-21T%02d:00:00Z", n),
		})
	}

	return out
}

func (f *commentForge) readPaths() []string {
	f.mu.Lock()
	defer f.mu.Unlock()

	return append([]string(nil), f.reads...)
}

func (f *commentForge) serve(t *testing.T) *forgejo.Client {
	t.Helper()
	mux := http.NewServeMux()
	mux.HandleFunc("/api/v1/repos/alrayyes/a/issues", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, f.issues)
	})
	mux.HandleFunc("/api/v1/repos/alrayyes/a/pulls", func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Query().Get("page") != "1" {
			writeJSON(t, w, []map[string]any{})

			return
		}
		writeJSON(t, w, f.pulls)
	})
	mux.HandleFunc("/api/v1/repos/alrayyes/a/pulls/12/reviews", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, f.reviews)
	})
	mux.HandleFunc("/api/v1/repos/alrayyes/a/", func(w http.ResponseWriter, r *http.Request) {
		if len(r.URL.Path) < 9 || r.URL.Path[len(r.URL.Path)-9:] != "/comments" {
			writeJSON(t, w, []map[string]any{})

			return
		}
		f.mu.Lock()
		f.reads = append(f.reads, r.URL.Path+"?"+r.URL.RawQuery)
		fail := f.fail
		f.mu.Unlock()
		if fail {
			http.Error(w, "boom", http.StatusInternalServerError)

			return
		}
		var number int
		for part := range strings.SplitSeq(r.URL.Path, "/") {
			if n, err := strconv.Atoi(part); err == nil {
				number = n
			}
		}
		writeJSON(t, w, f.comments(number))
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	return forgejo.NewClient(srv.URL, "test-token")
}

func issueWith(number, comments int, updated string) map[string]any {
	return map[string]any{
		"number": number, "comments": comments, "updated_at": updated, "created_at": "2026-12-01T00:00:00Z",
		"user": map[string]any{"login": "stranger"},
	}
}

func TestListOpenIssues_SaysWhoWroteTheNewestComment(t *testing.T) {
	t.Parallel()
	f := &commentForge{issues: []map[string]any{issueWith(1, 3, "2026-12-21T10:00:00Z")}}

	issues, err := f.serve(t).ListOpenIssues(t.Context(), "alrayyes", "a", "alrayyes/a")

	require.NoError(t, err)
	require.Len(t, issues, 1)
	require.NotNil(t, issues[0].CommentCount)
	assert.Equal(t, 3, *issues[0].CommentCount)
	assert.Equal(t, "newest-3", issues[0].LastCommentBy, "the list is oldest first, so the last holds the newest")
	require.NotNil(t, issues[0].LastCommentAt)
	assert.Equal(t, "2026-12-20T03:00:00Z", issues[0].LastCommentAt.Format("2006-01-02T15:04:05Z07:00"), "its creation, not its edit")
	assert.Len(t, f.readPaths(), 1)
}

func TestListOpenIssues_AnIssueWithoutCommentsCostsNoRead(t *testing.T) {
	t.Parallel()
	f := &commentForge{issues: []map[string]any{issueWith(1, 0, "2026-12-21T10:00:00Z")}}

	issues, err := f.serve(t).ListOpenIssues(t.Context(), "alrayyes", "a", "alrayyes/a")

	require.NoError(t, err)
	require.NotNil(t, issues[0].CommentCount, "none is an answer, not a gap")
	assert.Equal(t, 0, *issues[0].CommentCount)
	assert.Nil(t, issues[0].LastCommentAt)
	assert.Empty(t, issues[0].LastCommentBy)
	assert.Empty(t, f.readPaths())
}

func TestListOpenIssues_ReadsTheCommentsAgainOnlyWhenTheIssueChanged(t *testing.T) {
	t.Parallel()
	f := &commentForge{issues: []map[string]any{issueWith(1, 2, "2026-12-21T10:00:00Z")}}
	client := f.serve(t)

	_, err := client.ListOpenIssues(t.Context(), "alrayyes", "a", "alrayyes/a")
	require.NoError(t, err)
	again, err := client.ListOpenIssues(t.Context(), "alrayyes", "a", "alrayyes/a")
	require.NoError(t, err)

	assert.Len(t, f.readPaths(), 1, "the same update time is the same comments")
	assert.Equal(t, "newest-2", again[0].LastCommentBy, "and the answer is still there")

	f.issues = []map[string]any{issueWith(1, 3, "2026-12-22T10:00:00Z")}
	moved, err := client.ListOpenIssues(t.Context(), "alrayyes", "a", "alrayyes/a")
	require.NoError(t, err)

	assert.Len(t, f.readPaths(), 2)
	assert.Equal(t, "newest-3", moved[0].LastCommentBy)
}

func TestListOpenIssues_ReadsAFewCommentsAtATimeAndLeavesTheRestUnknown(t *testing.T) {
	t.Parallel()
	f := &commentForge{}
	for n := 1; n <= 14; n++ {
		f.issues = append(f.issues, issueWith(n, 1, "2026-12-21T10:00:00Z"))
	}
	client := f.serve(t)

	first, err := client.ListOpenIssues(t.Context(), "alrayyes", "a", "alrayyes/a")
	require.NoError(t, err)

	assert.Len(t, f.readPaths(), 10, "a refresh reads no more than ten")
	var unknown int
	for _, i := range first {
		if i.CommentCount == nil {
			unknown++
			assert.Nil(t, i.LastCommentAt, "a gap is never half filled")
		}
	}
	assert.Equal(t, 4, unknown)

	second, err := client.ListOpenIssues(t.Context(), "alrayyes", "a", "alrayyes/a")
	require.NoError(t, err)

	assert.Len(t, f.readPaths(), 14, "the next refresh reads the four it skipped, not the ten it has")
	for _, i := range second {
		assert.NotNil(t, i.CommentCount)
	}
}

func TestListOpenIssues_AFailedCommentReadLeavesTheCommentsUnknownAndTheListWhole(t *testing.T) {
	t.Parallel()
	f := &commentForge{fail: true, issues: []map[string]any{issueWith(1, 2, "2026-12-21T10:00:00Z")}}
	client := f.serve(t)

	issues, err := client.ListOpenIssues(t.Context(), "alrayyes", "a", "alrayyes/a")

	require.NoError(t, err)
	require.Len(t, issues, 1)
	assert.Nil(t, issues[0].CommentCount, "unknown, which a client must not read as none")
	assert.Nil(t, issues[0].LastCommentAt)

	f.mu.Lock()
	f.fail = false
	f.mu.Unlock()
	healed, err := client.ListOpenIssues(t.Context(), "alrayyes", "a", "alrayyes/a")
	require.NoError(t, err)
	require.NotNil(t, healed[0].CommentCount, "a failure isn't remembered as an answer")
}

func pullWith(comments int, draft bool) map[string]any {
	return map[string]any{
		"number": 12, "title": "t", "comments": comments, "draft": draft, "mergeable": true,
		"created_at": "2026-12-01T00:00:00Z", "updated_at": "2026-12-21T10:00:00Z",
		"user": map[string]any{"login": "stranger"},
		"head": map[string]string{"sha": "cafef00d"}, "base": map[string]string{"sha": "abc", "ref": "main"},
	}
}

func TestListOpenPullRequests_SaysWhoWroteTheNewestConversationComment(t *testing.T) {
	t.Parallel()
	f := &commentForge{pulls: []map[string]any{pullWith(2, false)}}

	prs, err := f.serve(t).ListOpenPullRequests(t.Context(), "alrayyes", "a", "alrayyes/a")

	require.NoError(t, err)
	require.Len(t, prs, 1)
	require.NotNil(t, prs[0].CommentCount)
	assert.Equal(t, 2, *prs[0].CommentCount)
	assert.Equal(t, "newest-2", prs[0].LastCommentBy)
	require.NotNil(t, prs[0].LastCommentAt)
	assert.Contains(t, f.readPaths()[0], "/issues/12/comments", "a pull request's conversation is its issue's comments")
}

func TestListOpenPullRequests_LeavesTheCommentsUnknownWhereReviewCommentsMayBeNewer(t *testing.T) {
	t.Parallel()
	f := &commentForge{
		pulls:   []map[string]any{pullWith(2, false)},
		reviews: []map[string]any{{"id": 1, "state": "COMMENT", "comments_count": 1}},
	}

	prs, err := f.serve(t).ListOpenPullRequests(t.Context(), "alrayyes", "a", "alrayyes/a")

	require.NoError(t, err)
	require.Len(t, prs, 1)
	assert.Equal(t, 1, prs[0].ReviewComments, "the review comment is counted")
	assert.Nil(t, prs[0].CommentCount, "but the forge can't say whether it is newer than the conversation's")
	assert.Nil(t, prs[0].LastCommentAt)
	assert.Empty(t, f.readPaths(), "so the conversation isn't read for nothing")
}

func TestListOpenPullRequests_ADraftLeavesTheCommentsUnknown(t *testing.T) {
	t.Parallel()
	f := &commentForge{pulls: []map[string]any{pullWith(2, true)}}

	prs, err := f.serve(t).ListOpenPullRequests(t.Context(), "alrayyes", "a", "alrayyes/a")

	require.NoError(t, err)
	require.Len(t, prs, 1)
	assert.Nil(t, prs[0].CommentCount, "a draft's review comments aren't read, so they can't be ruled out")
	assert.Empty(t, f.readPaths())
}

func TestListOpenPullRequests_ReadsTheCommentsAgainOnlyWhenThePullRequestChanged(t *testing.T) {
	t.Parallel()
	f := &commentForge{pulls: []map[string]any{pullWith(1, false)}}
	client := f.serve(t)

	for range 2 {
		_, err := client.ListOpenPullRequests(t.Context(), "alrayyes", "a", "alrayyes/a")
		require.NoError(t, err)
	}

	assert.Len(t, f.readPaths(), 1)
}

func TestListOpenIssues_TakesTheNewestWhenCommentsArrivedAfterTheCount(t *testing.T) {
	t.Parallel()
	f := &commentForge{grown: 4, issues: []map[string]any{issueWith(1, 3, "2026-12-21T10:00:00Z")}}

	issues, err := f.serve(t).ListOpenIssues(t.Context(), "alrayyes", "a", "alrayyes/a")

	require.NoError(t, err)
	assert.Equal(t, "newest-4", issues[0].LastCommentBy)
	assert.Len(t, f.readPaths(), 1)
}

func TestListOpenIssues_AnEmptyListLeavesTheCommentsUnknown(t *testing.T) {
	t.Parallel()
	f := &commentForge{empty: true, issues: []map[string]any{issueWith(1, 2, "2026-12-21T10:00:00Z")}}

	issues, err := f.serve(t).ListOpenIssues(t.Context(), "alrayyes", "a", "alrayyes/a")

	require.NoError(t, err)
	assert.Nil(t, issues[0].CommentCount, "the count had comments the list doesn't, so neither is believed")
	assert.Nil(t, issues[0].LastCommentAt)
}

func TestListOpenIssues_ReadsAgainWhenTheCountMovedWithoutTheUpdateTime(t *testing.T) {
	t.Parallel()
	f := &commentForge{issues: []map[string]any{issueWith(1, 2, "2026-12-21T10:00:00Z")}}
	client := f.serve(t)
	_, err := client.ListOpenIssues(t.Context(), "alrayyes", "a", "alrayyes/a")
	require.NoError(t, err)

	f.issues = []map[string]any{issueWith(1, 3, "2026-12-21T10:00:00Z")}
	moved, err := client.ListOpenIssues(t.Context(), "alrayyes", "a", "alrayyes/a")

	require.NoError(t, err)
	assert.Equal(t, "newest-3", moved[0].LastCommentBy)
}

func TestListOpenPullRequests_AHeldPullRequestKeepsItsCommentsAndReadsNone(t *testing.T) {
	t.Parallel()
	f := &commentForge{pulls: []map[string]any{pullWith(2, false)}}
	three, at := 2, time.Date(2026, 12, 19, 8, 0, 0, 0, time.UTC)
	prev := &dashboard.PullRequest{Number: 12, CommentCount: &three, LastCommentAt: &at, LastCommentBy: "earlier"}

	prs, err := f.serve(t).ListOpenPullRequests(dashboard.WithHeldPullRequests(t.Context(), held12(prev)), "alrayyes", "a", "alrayyes/a")

	require.NoError(t, err)
	assert.Empty(t, f.readPaths())
	assert.Equal(t, "earlier", prs[0].LastCommentBy)
	assert.Equal(t, &at, prs[0].LastCommentAt)
}

func TestLists_ShareOneReadBudgetForARepo(t *testing.T) {
	t.Parallel()
	f := &commentForge{pulls: []map[string]any{pullWith(1, false)}}
	for n := 1; n <= 11; n++ {
		f.issues = append(f.issues, issueWith(n, 1, "2026-12-21T10:00:00Z"))
	}
	client := f.serve(t)

	_, err := client.ListOpenPullRequests(t.Context(), "alrayyes", "a", "alrayyes/a")
	require.NoError(t, err)
	issues, err := client.ListOpenIssues(t.Context(), "alrayyes", "a", "alrayyes/a")
	require.NoError(t, err)

	assert.Len(t, f.readPaths(), 10, "the pull request and the issues together read no more than ten")
	var unknown int
	for _, i := range issues {
		if i.CommentCount == nil {
			unknown++
		}
	}
	assert.Equal(t, 2, unknown)

	_, err = client.ListOpenPullRequests(t.Context(), "alrayyes", "a", "alrayyes/a")
	require.NoError(t, err)
	again, err := client.ListOpenIssues(t.Context(), "alrayyes", "a", "alrayyes/a")
	require.NoError(t, err)

	assert.Len(t, f.readPaths(), 12, "the next refresh has a whole budget again and reads the two it skipped")
	for _, i := range again {
		assert.NotNil(t, i.CommentCount)
	}
}

func TestListOpenIssues_ReadsAgainWhenTheUpdateTimeMovedWithoutTheCount(t *testing.T) {
	t.Parallel()
	f := &commentForge{issues: []map[string]any{issueWith(1, 2, "2026-12-21T10:00:00Z")}}
	client := f.serve(t)
	_, err := client.ListOpenIssues(t.Context(), "alrayyes", "a", "alrayyes/a")
	require.NoError(t, err)

	f.issues = []map[string]any{issueWith(1, 2, "2026-12-22T10:00:00Z")}
	_, err = client.ListOpenIssues(t.Context(), "alrayyes", "a", "alrayyes/a")
	require.NoError(t, err)

	assert.Len(t, f.readPaths(), 2, "an edited comment moves the update time and not the count")
}

func TestListOpenIssues_ForgetsAnIssueThatIsNoLongerOpen(t *testing.T) {
	t.Parallel()
	f := &commentForge{issues: []map[string]any{issueWith(1, 2, "2026-12-21T10:00:00Z")}}
	client := f.serve(t)
	list := func() {
		_, err := client.ListOpenIssues(t.Context(), "alrayyes", "a", "alrayyes/a")
		require.NoError(t, err)
	}

	list()
	f.issues = []map[string]any{}
	list()
	f.issues = []map[string]any{issueWith(1, 2, "2026-12-21T10:00:00Z")}
	list()

	assert.Len(t, f.readPaths(), 2, "an issue that closed and reopened is read again, not kept for ever")
}

func TestListOpenPullRequests_ForgetsAPullRequestThatIsNoLongerOpen(t *testing.T) {
	t.Parallel()
	f := &commentForge{pulls: []map[string]any{pullWith(2, false)}}
	client := f.serve(t)
	list := func() {
		_, err := client.ListOpenPullRequests(t.Context(), "alrayyes", "a", "alrayyes/a")
		require.NoError(t, err)
	}

	list()
	f.pulls = []map[string]any{}
	list()
	f.pulls = []map[string]any{pullWith(2, false)}
	list()

	assert.Len(t, f.readPaths(), 2, "a pull request that closed and reopened is read again, not kept for ever")
}
