package forgejo

import (
	"cmp"
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"net/url"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

const (
	noticePage = 50
	// maxNoticePages caps the pages read of the unread threads and of each
	// search.
	maxNoticePages = 4
	// maxNoticeTimelinePages caps the pages read of one timeline.
	maxNoticeTimelinePages = 20
	// maxNoticeReviewPages caps the pages of reviews read from the end.
	maxNoticeReviewPages = 3
	// maxCodeReviews is how many reviews are opened looking for a mention in a
	// code comment, newest first.
	maxCodeReviews = 3
)

type noticeThread struct {
	ID         int64     `json:"id"`
	UpdatedAt  time.Time `json:"updated_at"`
	Repository struct {
		FullName string `json:"full_name"`
	} `json:"repository"`
	Subject struct {
		Title   string `json:"title"`
		Type    string `json:"type"`
		URL     string `json:"url"`
		HTMLURL string `json:"html_url"`
	} `json:"subject"`
}

type noticeUser struct {
	Login string `json:"login"`
}

type noticeIssue struct {
	Number     int        `json:"number"`
	Body       string     `json:"body"`
	CreatedAt  time.Time  `json:"created_at"`
	User       noticeUser `json:"user"`
	Repository struct {
		FullName string `json:"full_name"`
	} `json:"repository"`
}

// noticeEvent is one entry of a timeline, or one code comment of a review.
type noticeEvent struct {
	ID        int64      `json:"id"`
	Type      string     `json:"type"`
	Body      string     `json:"body"`
	User      noticeUser `json:"user"`
	CreatedAt time.Time  `json:"created_at"`
	Assignee  noticeUser `json:"assignee"`
	Removed   bool       `json:"removed_assignee"`
}

// itemRef names an issue or pull request.
type itemRef struct {
	repo   string
	number int
}

// readThread is what was read of one thread as of its update time.
type readThread struct {
	at       time.Time
	timeline []noticeEvent
	// partial is true when the timeline is longer than was read.
	partial bool
	// code is the review comments, nil until a mention was looked for there.
	code []noticeEvent
}

// noticeAccount keeps one account's name and each thread's events, so a thread
// is read again only when it changed.
type noticeAccount struct {
	mu      sync.Mutex
	login   string
	threads map[int64]*readThread
}

// NoticeCache is what was read for the unread notifications of each account,
// shared between the clients built over the same forge.
type NoticeCache struct {
	mu       sync.Mutex
	accounts map[string]*noticeAccount
}

// NewNoticeCache returns an empty cache to share between clients.
func NewNoticeCache() *NoticeCache { return &NoticeCache{accounts: map[string]*noticeAccount{}} }

// ShareNoticeCache makes c keep what it reads for account in cache, so a client
// built later picks it up. An empty account shares nothing. Call it right after
// construction.
func (c *Client) ShareNoticeCache(cache *NoticeCache, account string) {
	if cache == nil || account == "" {
		return
	}

	cache.mu.Lock()
	defer cache.mu.Unlock()

	key := c.instanceURL + "\x00" + account
	if cache.accounts[key] == nil {
		cache.accounts[key] = &noticeAccount{}
	}

	c.notices = cache.accounts[key]
}

// ReadNotifications implements dashboard.NotificationReader. A thread carries no
// reason, so the unread threads are met with what the issue search says
// mentions the account, is assigned to it or asks for its review.
func (c *Client) ReadNotifications(ctx context.Context, follows func(string, bool) bool) (dashboard.NoticeList, error) {
	c = c.withContext(ctx)
	c.notices.mu.Lock()
	defer c.notices.mu.Unlock()

	threads, cut, err := c.unreadThreads(ctx)
	if err != nil {
		return dashboard.NoticeList{}, err
	}

	refs := make(map[itemRef]noticeThread, len(threads))
	oldest := time.Time{}

	for _, t := range threads {
		number, err := strconv.Atoi(t.Subject.URL[strings.LastIndex(t.Subject.URL, "/")+1:])
		if err != nil || (t.Subject.Type != "Issue" && t.Subject.Type != "Pull") ||
			!follows(t.Repository.FullName, t.Subject.Type == "Pull") {
			continue
		}

		refs[itemRef{t.Repository.FullName, number}] = t
		if oldest.IsZero() || t.UpdatedAt.Before(oldest) {
			oldest = t.UpdatedAt
		}
	}

	if len(refs) == 0 {
		c.notices.threads = nil

		return dashboard.NoticeList{Notices: []dashboard.ForgeNotice{}, Partial: cut}, nil
	}

	list, err := c.noticesOf(ctx, refs, oldest)
	list.Partial = list.Partial || cut

	return list, err
}

func (c *Client) noticesOf(ctx context.Context, refs map[itemRef]noticeThread, oldest time.Time) (dashboard.NoticeList, error) {
	found, err := c.searchNoticeItems(ctx, oldest)
	if err != nil {
		return dashboard.NoticeList{}, err
	}

	partial := found.cut

	read := map[int64]*readThread{}
	notices := []dashboard.ForgeNotice{}

	for ref, thread := range refs {
		if !found.has(ref) {
			continue
		}

		seen, err := c.threadEvents(ctx, ref, thread)
		if err != nil {
			return dashboard.NoticeList{}, err
		}

		read[thread.ID] = seen
		partial = partial || seen.partial

		cause, ok, err := c.noticeCauseOf(ctx, ref, thread, found, seen)
		if err != nil {
			return dashboard.NoticeList{}, err
		}

		if !ok {
			continue
		}

		// The newest events of a cut timeline are unread, so the next change to
		// the thread has to end a hide.
		if seen.partial {
			cause.hideID += "@" + strconv.FormatInt(thread.UpdatedAt.Unix(), 10)
		}

		notices = append(notices, dashboard.ForgeNotice{
			Forge: dashboard.ForgeForgejo, Repo: ref.repo, Number: ref.number, Title: thread.Subject.Title,
			URL: thread.Subject.HTMLURL, Kind: cause.kind, Kinds: cause.kinds, IsPullRequest: thread.Subject.Type == "Pull",
			At: cause.at.UTC(), HideID: cause.hideID,
		})
	}

	c.notices.threads = read
	slices.SortFunc(notices, func(a, b dashboard.ForgeNotice) int {
		return cmp.Or(b.At.Compare(a.At), strings.Compare(a.Repo, b.Repo), a.Number-b.Number)
	})

	return dashboard.NoticeList{Notices: notices, Partial: partial}, nil
}

// noticeItems is what the issue search says about the account.
type noticeItems struct {
	mentioned, assigned, review map[itemRef]noticeIssue
	// cut is true when a search had more pages than were read.
	cut bool
}

func (n noticeItems) has(ref itemRef) bool {
	_, mentioned := n.mentioned[ref]
	_, assigned := n.assigned[ref]
	_, review := n.review[ref]

	return mentioned || assigned || review
}

func (c *Client) searchNoticeItems(ctx context.Context, oldest time.Time) (noticeItems, error) {
	var found noticeItems

	if c.notices.login == "" {
		var who noticeUser
		if err := c.noticeGet(ctx, "/user", &who); err != nil {
			return found, err
		}

		c.notices.login = who.Login
	}

	var err error

	// The hour is slack for a mention made just before its notification.
	for _, search := range []struct {
		into  *map[itemRef]noticeIssue
		query url.Values
	}{
		{&found.mentioned, url.Values{"mentioned": {"true"}, "state": {"all"}, "since": {oldest.Add(-time.Hour).UTC().Format(time.RFC3339)}}},
		{&found.assigned, url.Values{"assigned": {"true"}, "state": {"open"}}},
		{&found.review, url.Values{"review_requested": {"true"}, "state": {"open"}, "type": {"pulls"}}},
	} {
		var cut bool
		if *search.into, cut, err = c.searchItems(ctx, search.query); err != nil {
			return found, err
		}

		found.cut = found.cut || cut
	}

	return found, nil
}

// noticeCauseOf is the newest reason ref needs the account, false when there is
// none to show.
func (c *Client) noticeCauseOf(
	ctx context.Context, ref itemRef, thread noticeThread, items noticeItems, seen *readThread,
) (noticeCause, bool, error) {
	// In the order that settles a tie, and that wins when no event is known.
	var causes []noticeCause

	if _, ok := items.review[ref]; ok {
		if cause, shown := c.reviewCause(seen.timeline); shown {
			causes = append(causes, cause)
		}
	}

	if _, ok := items.assigned[ref]; ok {
		causes = append(causes, c.assignedCause(seen.timeline, ref))
	}

	if issue, ok := items.mentioned[ref]; ok {
		cause, shown, err := c.mentionCause(ctx, ref, thread, issue, seen, mentionOf(c.notices.login))
		if err != nil {
			return noticeCause{}, false, err
		}

		if shown {
			causes = append(causes, cause)
		}
	}

	if len(causes) == 0 {
		return noticeCause{}, false, nil
	}

	cause := causes[0]
	kinds := make([]dashboard.NoticeKind, 0, len(causes))
	for _, other := range causes {
		kinds = append(kinds, other.kind)
		if other.at.After(cause.at) {
			cause = other
		}
	}

	cause.kinds = kinds

	if cause.at.IsZero() {
		cause.at = thread.UpdatedAt
	}

	return cause, true, nil
}

// noticeCause is one reason an item needs the account, with the id that hides it.
type noticeCause struct {
	kind dashboard.NoticeKind
	// kinds is every reason that holds, set on the one chosen.
	kinds  []dashboard.NoticeKind
	hideID string
	// at is zero when the forge shows no event for it.
	at time.Time
}

// assignedCause is the newest event that assigned the account. With none, the
// item itself names the hide.
func (c *Client) assignedCause(events []noticeEvent, ref itemRef) noticeCause {
	cause := noticeCause{kind: dashboard.NoticeAssigned, hideID: "assigned-" + strconv.Itoa(ref.number)}

	for _, e := range events {
		if e.Type == "assignees" && !e.Removed && strings.EqualFold(e.Assignee.Login, c.notices.login) && e.CreatedAt.After(cause.at) {
			cause.hideID, cause.at = "event-"+strconv.FormatInt(e.ID, 10), e.CreatedAt
		}
	}

	return cause
}

// reviewCause is the request that asks the account itself for a review, false
// when the newest event naming it withdraws one or none names it. The search
// also matches a request made of a team, which isn't one of this account, as on
// the board's own "review requested from me".
func (c *Client) reviewCause(events []noticeEvent) (noticeCause, bool) {
	var newest noticeEvent

	for _, e := range events {
		if e.Type == "review_request" && strings.EqualFold(e.Assignee.Login, c.notices.login) && !e.CreatedAt.Before(newest.CreatedAt) {
			newest = e
		}
	}

	return noticeCause{kind: dashboard.NoticeReviewRequest, hideID: "event-" + strconv.FormatInt(newest.ID, 10), at: newest.CreatedAt},
		newest.ID != 0 && !newest.Removed
}

// mentionCause looks for the mention in the comments, then the description,
// then a pull request's code comments. None means the search matched on
// something else, such as a team, which is not a mention of this account.
func (c *Client) mentionCause(ctx context.Context, ref itemRef, thread noticeThread, issue noticeIssue, seen *readThread, mention *regexp.Regexp) (noticeCause, bool, error) {
	cause := noticeCause{kind: dashboard.NoticeMention}
	newest := func(events []noticeEvent, prefix string) bool {
		for _, e := range events {
			if (e.Type == "" || e.Type == "comment" || e.Type == "review") && !strings.EqualFold(e.User.Login, c.notices.login) &&
				mention.MatchString(e.Body) && e.CreatedAt.After(cause.at) {
				cause.hideID, cause.at = prefix+strconv.FormatInt(e.ID, 10), e.CreatedAt
			}
		}

		return cause.hideID != ""
	}

	if newest(seen.timeline, "event-") {
		return cause, true, nil
	}

	if !strings.EqualFold(issue.User.Login, c.notices.login) && mention.MatchString(issue.Body) {
		cause.hideID, cause.at = "body-"+strconv.Itoa(ref.number), issue.CreatedAt

		return cause, true, nil
	}

	if thread.Subject.Type != "Pull" {
		return cause, false, nil
	}

	if seen.code == nil {
		code, err := c.codeComments(ctx, ref)
		if err != nil {
			return cause, false, err
		}

		seen.code = code
	}

	return cause, newest(seen.code, "codecomment-"), nil
}

// mentionOf matches @login as a whole name, not inside an address, a path or a
// longer login.
func mentionOf(login string) *regexp.Regexp {
	return regexp.MustCompile(`(?i)(?:^|[^\w.@/-])@` + regexp.QuoteMeta(login) + `(?:$|\.(?:$|[^A-Za-z0-9])|[^A-Za-z0-9_.-])`)
}

// unreadThreads is the account's unread notifications. A token without
// read:notification is answered 403, which says nothing against the sign-in.
// cut is true when there are more pages than were read.
func (c *Client) unreadThreads(ctx context.Context) (all []noticeThread, cut bool, err error) {
	for page := 1; page <= maxNoticePages; page++ {
		path := fmt.Sprintf("/notifications?status-types=unread&page=%d&limit=%d", page, noticePage)

		slog.Debug("forgejo request", "method", http.MethodGet, "url", path)

		body, resp, err := c.rawRequest(ctx, http.MethodGet, path, nil)
		if err != nil {
			if resp != nil && resp.StatusCode == http.StatusForbidden {
				c.recordRequest(ctx, http.MethodGet, path, resp.StatusCode, string(forgeErrorKind(resp.StatusCode)))

				return nil, false, dashboard.ErrNotificationsUnavailable
			}

			return nil, false, c.forgejoError(ctx, http.MethodGet, path, resp, err)
		}

		var threads []noticeThread
		if err := json.Unmarshal(body, &threads); err != nil {
			return nil, false, fmt.Errorf("forgejo: decode notifications: %w", err)
		}

		all = append(all, threads...)
		if len(threads) < noticePage {
			return all, false, nil
		}
	}

	return all, true, nil
}

func (c *Client) noticeGet(ctx context.Context, path string, into any) error {
	_, err := c.noticeGetCounted(ctx, path, into)

	return err
}

// noticeGetCounted is noticeGet, with the total the forge says the list has.
func (c *Client) noticeGetCounted(ctx context.Context, path string, into any) (int, error) {
	slog.Debug("forgejo request", "method", http.MethodGet, "url", path)

	body, resp, err := c.rawRequest(ctx, http.MethodGet, path, nil)
	if err != nil {
		return 0, c.forgejoError(ctx, http.MethodGet, path, resp, err)
	}

	if err := json.Unmarshal(body, into); err != nil {
		return 0, fmt.Errorf("forgejo: decode %s: %w", path, err)
	}

	total, _ := strconv.Atoi(resp.Header.Get("X-Total-Count"))

	return total, nil
}

func (c *Client) searchItems(ctx context.Context, query url.Values) (map[itemRef]noticeIssue, bool, error) {
	found := map[itemRef]noticeIssue{}
	query.Set("limit", strconv.Itoa(noticePage))

	for page := 1; page <= maxNoticePages; page++ {
		query.Set("page", strconv.Itoa(page))

		var issues []noticeIssue
		if err := c.noticeGet(ctx, "/repos/issues/search?"+query.Encode(), &issues); err != nil {
			return nil, false, err
		}

		for _, i := range issues {
			found[itemRef{i.Repository.FullName, i.Number}] = i
		}

		if len(issues) < noticePage {
			return found, false, nil
		}
	}

	return found, true, nil
}

// threadEvents is the thread's timeline, from the cache unless it changed.
// Forgejo counts only what a page holds, and drops some entries after cutting
// it, so neither the total nor a short page says where the end is: pages are
// read until an empty one.
func (c *Client) threadEvents(ctx context.Context, ref itemRef, thread noticeThread) (*readThread, error) {
	if kept := c.notices.threads[thread.ID]; kept != nil && kept.at.Equal(thread.UpdatedAt) {
		return kept, nil
	}

	read := &readThread{at: thread.UpdatedAt, partial: true}

	for page := 1; page <= maxNoticeTimelinePages; page++ {
		var events []noticeEvent
		if err := c.noticeGet(ctx, fmt.Sprintf("/repos/%s/issues/%d/timeline?page=%d&limit=%d", ref.repo, ref.number, page, noticePage), &events); err != nil {
			return nil, err
		}

		if len(events) == 0 {
			read.partial = false

			break
		}

		read.timeline = append(read.timeline, events...)
	}

	return read, nil
}

// noticeReview is one review of a pull request.
type noticeReview struct {
	ID       int64 `json:"id"`
	Comments int   `json:"comments_count"`
}

// codeComments is the comments on the code of a pull request's newest reviews,
// which its timeline leaves out.
func (c *Client) codeComments(ctx context.Context, ref itemRef) ([]noticeEvent, error) {
	base := fmt.Sprintf("/repos/%s/pulls/%d/reviews", ref.repo, ref.number)

	reviews, err := c.newestCodeReviews(ctx, base)
	if err != nil {
		return nil, err
	}

	all := []noticeEvent{}

	for _, review := range reviews {
		var comments []noticeEvent
		if err := c.noticeGet(ctx, fmt.Sprintf("%s/%d/comments", base, review), &comments); err != nil {
			return nil, err
		}

		all = append(all, comments...)
	}

	return all, nil
}

// newestCodeReviews names the newest reviews that have comments on the code.
// Reviews come oldest first, so they are read from the last page back.
func (c *Client) newestCodeReviews(ctx context.Context, base string) ([]int64, error) {
	page := func(n int) (reviews []noticeReview, total int, err error) {
		total, err = c.noticeGetCounted(ctx, fmt.Sprintf("%s?page=%d&limit=%d", base, n, noticePage), &reviews)

		return reviews, total, err
	}

	first, total, err := page(1)
	if err != nil {
		return nil, err
	}

	var found []int64

	last := max(1, (total+noticePage-1)/noticePage)

	for n := last; n > 0 && n > last-maxNoticeReviewPages && len(found) < maxCodeReviews; n-- {
		reviews := first
		if n > 1 {
			if reviews, _, err = page(n); err != nil {
				return nil, err
			}
		}

		for _, review := range slices.Backward(reviews) {
			if review.Comments > 0 && len(found) < maxCodeReviews {
				found = append(found, review.ID)
			}
		}
	}

	return found, nil
}
