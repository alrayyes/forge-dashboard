package forgejo_test

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"slices"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/forgejo"
	"github.com/alrayyes/forge-dashboard/internal/oauth"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type obj = map[string]any

const me = "alice"

var (
	noticeDay1 = time.Date(2026, 3, 1, 10, 0, 0, 0, time.UTC)
	noticeDay2 = noticeDay1.Add(24 * time.Hour)
	noticeDay3 = noticeDay2.Add(24 * time.Hour)
)

// noticeForge is a Forgejo with notifications, searches and timelines.
type noticeForge struct {
	server *httptest.Server

	mu       sync.Mutex
	status   int // of the notifications read, 200 when 0
	threads  []obj
	searches map[string][]obj // by "mentioned", "assigned", "review_requested"
	timeline map[string][]obj // by "o/r#1"
	reviews  map[string][]obj // by "o/r#1"
	codes    map[string][]obj // review comments by review id
	calls    []string
}

func newNoticeForge(t *testing.T) *noticeForge {
	t.Helper()

	f := &noticeForge{searches: map[string][]obj{}, timeline: map[string][]obj{}, reviews: map[string][]obj{}, codes: map[string][]obj{}}
	pageOf := func(r *http.Request, items []obj) []obj {
		page, _ := strconv.Atoi(r.URL.Query().Get("page"))
		limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
		if limit == 0 {
			limit = 50
		}
		start := min((max(page, 1)-1)*limit, len(items))

		return append([]obj{}, items[start:min(start+limit, len(items))]...)
	}
	send := func(w http.ResponseWriter, r *http.Request, items []obj) {
		w.Header().Set("X-Total-Count", strconv.Itoa(len(items)))
		_ = json.NewEncoder(w).Encode(pageOf(r, items))
	}
	mux := http.NewServeMux()
	mux.HandleFunc("/api/v1/user", func(w http.ResponseWriter, _ *http.Request) {
		_ = json.NewEncoder(w).Encode(obj{"login": me, "id": 1})
	})
	mux.HandleFunc("/api/v1/notifications", func(w http.ResponseWriter, r *http.Request) {
		if f.status != 0 {
			w.WriteHeader(f.status)

			return
		}
		assert.Equal(t, "unread", r.URL.Query().Get("status-types"))
		send(w, r, f.threads)
	})
	mux.HandleFunc("/api/v1/repos/issues/search", func(w http.ResponseWriter, r *http.Request) {
		for _, kind := range []string{"mentioned", "assigned", "review_requested"} {
			if r.URL.Query().Get(kind) == "true" {
				send(w, r, f.searches[kind])
			}
		}
	})
	mux.HandleFunc("/api/v1/repos/{o}/{r}/issues/{n}/timeline", func(w http.ResponseWriter, r *http.Request) {
		// As Forgejo does it: code comments are dropped from a page after it
		// is cut, and the total it sends is the count left on that page.
		events := slices.DeleteFunc(pageOf(r, f.timeline[r.PathValue("o")+"/"+r.PathValue("r")+"#"+r.PathValue("n")]),
			func(e obj) bool { return e["type"] == "code" })
		w.Header().Set("X-Total-Count", strconv.Itoa(len(events)))
		_ = json.NewEncoder(w).Encode(events)
	})
	mux.HandleFunc("/api/v1/repos/{o}/{r}/pulls/{n}/reviews", func(w http.ResponseWriter, r *http.Request) {
		send(w, r, f.reviews[r.PathValue("o")+"/"+r.PathValue("r")+"#"+r.PathValue("n")])
	})
	mux.HandleFunc("/api/v1/repos/{o}/{r}/pulls/{n}/reviews/{id}/comments", func(w http.ResponseWriter, r *http.Request) {
		send(w, r, f.codes[r.PathValue("id")])
	})
	f.server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		f.mu.Lock()
		defer f.mu.Unlock()
		f.calls = append(f.calls, strings.TrimPrefix(r.URL.Path, "/api/v1"))
		mux.ServeHTTP(w, r)
	}))
	t.Cleanup(f.server.Close)

	return f
}

// unread adds an unread thread for number in o/r, and returns the issue the
// searches would answer with.
func (f *noticeForge) unread(number int, pull bool, body string) obj {
	kind, subject := "issues", "Issue"
	if pull {
		kind, subject = "pulls", "Pull"
	}
	title := fmt.Sprintf("Item %d", number)
	html := fmt.Sprintf("%s/o/r/%s/%d", f.server.URL, kind, number)
	f.threads = append(f.threads, obj{
		"id": 100 + number, "unread": true, "updated_at": noticeDay3, "repository": obj{"full_name": "o/r"},
		"subject": obj{"title": title, "type": subject, "url": fmt.Sprintf("%s/api/v1/repos/o/r/issues/%d", f.server.URL, number), "html_url": html},
	})
	issue := obj{
		"number": number, "title": title, "body": body, "html_url": html, "created_at": noticeDay1,
		"user": obj{"login": "bob"}, "repository": obj{"full_name": "o/r"},
	}

	return issue
}

func (f *noticeForge) found(search string, issue obj) {
	f.searches[search] = append(f.searches[search], issue)
}

func comment(id int, by, body string, at time.Time) obj {
	return obj{"id": id, "type": "comment", "user": obj{"login": by}, "body": body, "created_at": at}
}

func (f *noticeForge) read(t *testing.T, client *forgejo.Client) []dashboard.ForgeNotice {
	t.Helper()

	return f.readAll(t, client).Notices
}

func (f *noticeForge) readAll(t *testing.T, client *forgejo.Client) dashboard.NoticeList {
	t.Helper()

	got, err := client.ReadNotifications(context.Background(), func(string, bool) bool { return true })
	require.NoError(t, err)

	return got
}

func (f *noticeForge) client() *forgejo.Client { return forgejo.NewClient(f.server.URL, "token") }

func (f *noticeForge) count(path string) int {
	f.mu.Lock()
	defer f.mu.Unlock()

	n := 0
	for _, c := range f.calls {
		if strings.Contains(c, path) {
			n++
		}
	}

	return n
}

func TestReadNotifications_AMentionInACommentNamesThatComment(t *testing.T) {
	t.Parallel()

	f := newNoticeForge(t)
	f.found("mentioned", f.unread(1, false, ""))
	f.timeline["o/r#1"] = []obj{
		comment(10, "bob", "ping @alice", noticeDay1),
		comment(11, "bob", "@Alice, again.", noticeDay2),
		comment(12, "bob", "unrelated", noticeDay3),
		comment(13, me, "I am @alice", noticeDay3),
	}

	got := f.read(t, f.client())

	require.Len(t, got, 1)
	assert.Equal(t, dashboard.ForgeNotice{
		Forge: dashboard.ForgeForgejo, Repo: "o/r", Number: 1, Title: "Item 1", URL: f.server.URL + "/o/r/issues/1",
		Kind: dashboard.NoticeMention, Kinds: []dashboard.NoticeKind{dashboard.NoticeMention}, At: noticeDay2, HideID: "event-11",
	}, got[0])
}

func TestReadNotifications_OnlyAWholeLoginIsAMention(t *testing.T) {
	t.Parallel()

	for name, tt := range map[string]struct {
		body string
		want bool
	}{
		"alone":              {"@alice", true},
		"in brackets":        {"(cc @alice)", true},
		"ends a sentence":    {"thanks @alice.", true},
		"longer login":       {"@alice-bot", false},
		"dotted login":       {"@alice.smith", false},
		"an address":         {"mail@alice", false},
		"a package scope":    {"npm/@alice", false},
		"a team mention":     {"@org/reviewers", false},
		"no at sign at all":  {"alice", false},
		"second one matches": {"@alice_x and @alice", true},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			f := newNoticeForge(t)
			f.found("mentioned", f.unread(1, false, tt.body))

			assert.Equal(t, tt.want, len(f.read(t, f.client())) == 1)
		})
	}
}

func TestReadNotifications_AMentionInTheDescriptionIsHiddenByItsItem(t *testing.T) {
	t.Parallel()

	f := newNoticeForge(t)
	f.found("mentioned", f.unread(4, false, "for @alice"))

	got := f.read(t, f.client())

	require.Len(t, got, 1)
	assert.Equal(t, "body-4", got[0].HideID)
	assert.Equal(t, noticeDay1, got[0].At)
}

func TestReadNotifications_AMentionInACodeCommentIsFound(t *testing.T) {
	t.Parallel()

	f := newNoticeForge(t)
	f.found("mentioned", f.unread(2, true, ""))
	f.reviews["o/r#2"] = []obj{{"id": 5, "comments_count": 1}}
	f.codes["5"] = []obj{{"id": 77, "body": "@alice look", "user": obj{"login": "bob"}, "created_at": noticeDay2}}

	got := f.read(t, f.client())

	require.Len(t, got, 1)
	assert.Equal(t, "codecomment-77", got[0].HideID)
	assert.True(t, got[0].IsPullRequest)
}

func TestReadNotifications_AssignmentAndReviewRequestNameTheirEvent(t *testing.T) {
	t.Parallel()

	f := newNoticeForge(t)
	f.found("assigned", f.unread(1, false, ""))
	f.found("review_requested", f.unread(2, true, ""))
	f.timeline["o/r#1"] = []obj{
		{"id": 20, "type": "assignees", "assignee": obj{"login": me}, "created_at": noticeDay1},
		{"id": 21, "type": "assignees", "assignee": obj{"login": me}, "removed_assignee": true, "created_at": noticeDay1},
		{"id": 22, "type": "assignees", "assignee": obj{"login": me}, "created_at": noticeDay2},
		{"id": 23, "type": "assignees", "assignee": obj{"login": "bob"}, "created_at": noticeDay3},
	}
	f.timeline["o/r#2"] = []obj{{"id": 30, "type": "review_request", "assignee": obj{"login": me}, "created_at": noticeDay1}}

	got := f.read(t, f.client())

	require.Len(t, got, 2)
	assert.Equal(t, []any{dashboard.NoticeAssigned, "event-22"}, []any{got[0].Kind, got[0].HideID}, "newest first")
	assert.Equal(t, []any{dashboard.NoticeReviewRequest, "event-30"}, []any{got[1].Kind, got[1].HideID})
}

func TestReadNotifications_WithNoEventTheItemItselfIsHidden(t *testing.T) {
	t.Parallel()

	f := newNoticeForge(t)
	f.found("assigned", f.unread(1, false, ""))
	f.found("review_requested", f.unread(2, true, ""))

	got := f.read(t, f.client())

	// A review asked of no one by name is a team's, so it has no line.
	require.Len(t, got, 1)
	assert.Equal(t, "assigned-1", got[0].HideID)
	assert.Equal(t, noticeDay3, got[0].At)
}

func TestReadNotifications_OneLineForAnItemTheNewestEventWins(t *testing.T) {
	t.Parallel()

	f := newNoticeForge(t)
	item := f.unread(1, false, "")
	f.found("mentioned", item)
	f.found("assigned", item)
	f.timeline["o/r#1"] = []obj{
		{"id": 20, "type": "assignees", "assignee": obj{"login": me}, "created_at": noticeDay1},
		comment(21, "bob", "@alice", noticeDay2),
	}

	got := f.read(t, f.client())

	require.Len(t, got, 1)
	assert.Equal(t, dashboard.NoticeMention, got[0].Kind)
}

func TestReadNotifications_EveryReasonIsNamedInAFixedOrder(t *testing.T) {
	t.Parallel()

	f := newNoticeForge(t)
	item := f.unread(1, true, "")
	f.found("mentioned", item)
	f.found("assigned", item)
	f.found("review_requested", item)
	f.timeline["o/r#1"] = []obj{
		comment(19, "bob", "@alice", noticeDay1),
		{"id": 20, "type": "assignees", "assignee": obj{"login": me}, "created_at": noticeDay2},
		{"id": 30, "type": "review_request", "assignee": obj{"login": me}, "created_at": noticeDay3},
	}

	got := f.read(t, f.client())

	require.Len(t, got, 1)
	assert.Equal(t, []dashboard.NoticeKind{
		dashboard.NoticeReviewRequest, dashboard.NoticeAssigned, dashboard.NoticeMention,
	}, got[0].Kinds)
}

func TestReadNotifications_AnUnreadItemThatNeedsNothingIsNotListed(t *testing.T) {
	t.Parallel()

	f := newNoticeForge(t)
	f.unread(1, false, "@alice")

	assert.Empty(t, f.read(t, f.client()))
	assert.Zero(t, f.count("timeline"))
}

func TestReadNotifications_NothingIsReadAboutARepositoryThatIsNotFollowed(t *testing.T) {
	t.Parallel()

	f := newNoticeForge(t)
	f.found("assigned", f.unread(1, false, ""))

	got, err := f.client().ReadNotifications(context.Background(), func(string, bool) bool { return false })

	require.NoError(t, err)
	assert.Empty(t, got.Notices)
	assert.Len(t, f.calls, 1)
}

func TestReadNotifications_AnUnchangedThreadIsNotReadAgain(t *testing.T) {
	t.Parallel()

	f := newNoticeForge(t)
	f.found("assigned", f.unread(1, false, ""))
	client := f.client()

	f.read(t, client)
	f.read(t, client)

	assert.Equal(t, 1, f.count("timeline"))
	assert.Equal(t, 1, f.count("/user"))
}

func TestReadNotifications_ClientsSharingACacheReadAThreadOnce(t *testing.T) {
	t.Parallel()

	f := newNoticeForge(t)
	f.found("assigned", f.unread(1, false, ""))
	cache := forgejo.NewNoticeCache()

	for range 2 {
		client := f.client()
		client.ShareNoticeCache(cache, me)
		f.read(t, client)
	}

	assert.Equal(t, 1, f.count("timeline"))
	assert.Equal(t, 1, f.count("/user"))
}

func TestReadNotifications_ALongTimelineIsReadFromItsEnd(t *testing.T) {
	t.Parallel()

	f := newNoticeForge(t)
	f.found("mentioned", f.unread(1, false, ""))
	for i := range 420 {
		f.timeline["o/r#1"] = append(f.timeline["o/r#1"], comment(i+1, "bob", "noise", noticeDay1))
	}
	f.timeline["o/r#1"][415] = comment(416, "bob", "@alice", noticeDay2)

	got := f.read(t, f.client())

	require.Len(t, got, 1)
	assert.Equal(t, "event-416", got[0].HideID)
	// Nine pages, and the empty one that ends them.
	assert.Equal(t, 10, f.count("timeline"))
}

func TestReadNotifications_AShortTimelinePageIsNotTheLastOne(t *testing.T) {
	t.Parallel()

	f := newNoticeForge(t)
	f.found("mentioned", f.unread(1, false, ""))
	for i := range 60 {
		f.timeline["o/r#1"] = append(f.timeline["o/r#1"], comment(i+1, "bob", "noise", noticeDay1))
	}
	f.timeline["o/r#1"][3] = obj{"id": 4, "type": "code", "created_at": noticeDay1}
	f.timeline["o/r#1"][54] = comment(55, "bob", "@alice", noticeDay2)

	got := f.read(t, f.client())

	require.Len(t, got, 1)
	assert.Equal(t, "event-55", got[0].HideID)
}

// Past the cap the newest events are unread, so a hide must not outlive the
// next activity on the thread.
func TestReadNotifications_ATimelinePastTheCapIsPartialAndItsHideExpires(t *testing.T) {
	t.Parallel()

	f := newNoticeForge(t)
	f.found("mentioned", f.unread(1, false, "@alice"))
	for i := range 1100 {
		f.timeline["o/r#1"] = append(f.timeline["o/r#1"], comment(i+1, "bob", "noise", noticeDay1))
	}

	got := f.readAll(t, f.client())

	assert.True(t, got.Partial)
	assert.Equal(t, 20, f.count("timeline"))
	require.Len(t, got.Notices, 1)
	assert.Equal(t, fmt.Sprintf("body-1@%d", noticeDay3.Unix()), got.Notices[0].HideID)
}

func TestReadNotifications_ACodeCommentInTheNewestReviewsIsFoundPastTheFirstPage(t *testing.T) {
	t.Parallel()

	f := newNoticeForge(t)
	f.found("mentioned", f.unread(1, true, ""))
	for i := range 101 {
		f.reviews["o/r#1"] = append(f.reviews["o/r#1"], obj{"id": i + 1, "comments_count": 0})
	}
	// The last page holds one review, with no comments.
	f.reviews["o/r#1"][98] = obj{"id": 99, "comments_count": 1}
	f.codes["99"] = []obj{comment(7, "bob", "@alice", noticeDay2)}

	got := f.read(t, f.client())

	require.Len(t, got, 1)
	assert.Equal(t, "codecomment-7", got[0].HideID)
}

func TestReadNotifications_AReviewAskedOfATeamOrWithdrawnIsNotListed(t *testing.T) {
	t.Parallel()

	for name, timeline := range map[string][]obj{
		"team": {{"id": 1, "type": "review_request", "assignee_team": obj{"name": "reviewers"}, "created_at": noticeDay1}},
		"withdrawn": {
			{"id": 1, "type": "review_request", "assignee": obj{"login": me}, "created_at": noticeDay1},
			{"id": 2, "type": "review_request", "assignee": obj{"login": me}, "removed_assignee": true, "created_at": noticeDay2},
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			f := newNoticeForge(t)
			f.found("review_requested", f.unread(1, true, ""))
			f.timeline["o/r#1"] = timeline

			assert.Empty(t, f.read(t, f.client()))
		})
	}
}

func TestReadNotifications_AListCutAtThePageCapSaysSo(t *testing.T) {
	t.Parallel()

	for name, tt := range map[string]struct {
		threads int
		want    bool
	}{"all of them": {3, false}, "cut": {201, true}} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			f := newNoticeForge(t)
			for i := range tt.threads {
				f.found("assigned", f.unread(i+1, false, ""))
			}

			assert.Equal(t, tt.want, f.readAll(t, f.client()).Partial)
		})
	}
}

func TestReadNotifications_ARefusalLeavesTheSignInUnmarked(t *testing.T) {
	t.Parallel()

	f := newNoticeForge(t)
	f.status = http.StatusForbidden
	store := newLinkedStore(t, f.server.URL)
	linked := oauth.NewForgejo(t.Context(), "https://board.example/callback", store)
	bearer, ok := linked.Bearer(t.Context(), f.server.URL)
	require.True(t, ok)
	client := f.client()
	client.SetBearerSource(bearer)

	_, err := client.ReadNotifications(context.Background(), func(string, bool) bool { return true })

	require.ErrorIs(t, err, dashboard.ErrNotificationsUnavailable)
	rejected, err := store.OAuthNeedsSignIn(t.Context(), "forgejo")
	require.NoError(t, err)
	assert.False(t, rejected)
}

func TestReadNotifications_EveryPageOfThreadsIsRead(t *testing.T) {
	t.Parallel()

	f := newNoticeForge(t)
	for i := range 60 {
		f.found("assigned", f.unread(i+1, false, ""))
	}

	assert.Len(t, f.read(t, f.client()), 60)
}

func TestReadNotifications_ARefusalMeansUnavailable(t *testing.T) {
	t.Parallel()

	for status, unavailable := range map[int]bool{http.StatusForbidden: true, http.StatusUnauthorized: false, http.StatusInternalServerError: false} {
		f := newNoticeForge(t)
		f.status = status

		_, err := f.client().ReadNotifications(context.Background(), func(string, bool) bool { return true })

		require.Error(t, err)
		if unavailable {
			assert.ErrorIs(t, err, dashboard.ErrNotificationsUnavailable)
		} else {
			assert.NotErrorIs(t, err, dashboard.ErrNotificationsUnavailable)
		}
	}
}
