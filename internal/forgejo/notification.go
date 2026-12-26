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
	// maxNoticeTimelinePages caps the pages read from the end of a long timeline.
	maxNoticeTimelinePages = 3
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
func (c *Client) ReadNotifications(ctx context.Context, follows func(string, bool) bool) ([]dashboard.ForgeNotice, error) {
	c = c.withContext(ctx)
	c.notices.mu.Lock()
	defer c.notices.mu.Unlock()

	threads, err := c.unreadThreads(ctx)
	if err != nil {
		return nil, err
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

		return []dashboard.ForgeNotice{}, nil
	}

	return c.noticesOf(ctx, refs, oldest)
}

func (c *Client) noticesOf(ctx context.Context, refs map[itemRef]noticeThread, oldest time.Time) ([]dashboard.ForgeNotice, error) {
	found, err := c.searchNoticeItems(ctx, oldest)
	if err != nil {
		return nil, err
	}

	read := map[int64]*readThread{}
	notices := []dashboard.ForgeNotice{}

	for ref, thread := range refs {
		if !found.has(ref) {
			continue
		}

		seen, err := c.threadEvents(ctx, ref, thread)
		if err != nil {
			return nil, err
		}

		read[thread.ID] = seen

		cause, ok, err := c.noticeCauseOf(ctx, ref, thread, found, seen)
		if err != nil {
			return nil, err
		}

		if !ok {
			continue
		}

		notices = append(notices, dashboard.ForgeNotice{
			Forge: dashboard.ForgeForgejo, Repo: ref.repo, Number: ref.number, Title: thread.Subject.Title,
			URL: thread.Subject.HTMLURL, Kind: cause.kind, IsPullRequest: thread.Subject.Type == "Pull",
			At: cause.at.UTC(), HideID: cause.hideID,
		})
	}

	c.notices.threads = read
	slices.SortFunc(notices, func(a, b dashboard.ForgeNotice) int {
		return cmp.Or(b.At.Compare(a.At), strings.Compare(a.Repo, b.Repo), a.Number-b.Number)
	})

	return notices, nil
}

// noticeItems is what the issue search says about the account.
type noticeItems struct {
	mentioned, assigned, review map[itemRef]noticeIssue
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
	found.mentioned, err = c.searchItems(ctx, url.Values{"mentioned": {"true"}, "state": {"all"}, "since": {oldest.Add(-time.Hour).UTC().Format(time.RFC3339)}})
	if err != nil {
		return found, err
	}

	found.assigned, err = c.searchItems(ctx, url.Values{"assigned": {"true"}, "state": {"open"}})
	if err != nil {
		return found, err
	}

	found.review, err = c.searchItems(ctx, url.Values{"review_requested": {"true"}, "state": {"open"}, "type": {"pulls"}})

	return found, err
}

// noticeCauseOf is the newest reason ref needs the account, false when there is
// none to show.
func (c *Client) noticeCauseOf(
	ctx context.Context, ref itemRef, thread noticeThread, items noticeItems, seen *readThread,
) (noticeCause, bool, error) {
	// In the order that settles a tie, and that wins when no event is known.
	var causes []noticeCause

	if _, ok := items.review[ref]; ok {
		causes = append(causes, c.eventCause(seen.timeline, "review_request", dashboard.NoticeReviewRequest, "review-requested-", ref))
	}

	if _, ok := items.assigned[ref]; ok {
		causes = append(causes, c.eventCause(seen.timeline, "assignees", dashboard.NoticeAssigned, "assigned-", ref))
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
	for _, other := range causes[1:] {
		if other.at.After(cause.at) {
			cause = other
		}
	}

	if cause.at.IsZero() {
		cause.at = thread.UpdatedAt
	}

	return cause, true, nil
}

// noticeCause is one reason an item needs the account, with the id that hides it.
type noticeCause struct {
	kind   dashboard.NoticeKind
	hideID string
	// at is zero when the forge shows no event for it.
	at time.Time
}

// eventCause is the newest event of type that gave the account the item. With
// none, the item itself names the hide.
func (c *Client) eventCause(events []noticeEvent, eventType string, kind dashboard.NoticeKind, fallback string, ref itemRef) noticeCause {
	cause := noticeCause{kind: kind, hideID: fallback + strconv.Itoa(ref.number)}

	for _, e := range events {
		if e.Type == eventType && !e.Removed && strings.EqualFold(e.Assignee.Login, c.notices.login) && e.CreatedAt.After(cause.at) {
			cause.hideID, cause.at = "event-"+strconv.FormatInt(e.ID, 10), e.CreatedAt
		}
	}

	return cause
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
func (c *Client) unreadThreads(ctx context.Context) ([]noticeThread, error) {
	var all []noticeThread

	for page := 1; page <= maxNoticePages; page++ {
		path := fmt.Sprintf("/notifications?status-types=unread&page=%d&limit=%d", page, noticePage)

		slog.Debug("forgejo request", "method", http.MethodGet, "url", path)

		body, resp, err := c.rawRequest(ctx, http.MethodGet, path, nil)
		if err != nil {
			if resp != nil && resp.StatusCode == http.StatusForbidden {
				c.recordRequest(ctx, http.MethodGet, path, resp.StatusCode, string(forgeErrorKind(resp.StatusCode)))

				return nil, dashboard.ErrNotificationsUnavailable
			}

			return nil, c.forgejoError(ctx, http.MethodGet, path, resp, err)
		}

		var threads []noticeThread
		if err := json.Unmarshal(body, &threads); err != nil {
			return nil, fmt.Errorf("forgejo: decode notifications: %w", err)
		}

		all = append(all, threads...)
		if len(threads) < noticePage {
			break
		}
	}

	return all, nil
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

func (c *Client) searchItems(ctx context.Context, query url.Values) (map[itemRef]noticeIssue, error) {
	found := map[itemRef]noticeIssue{}
	query.Set("limit", strconv.Itoa(noticePage))

	for page := 1; page <= maxNoticePages; page++ {
		query.Set("page", strconv.Itoa(page))

		var issues []noticeIssue
		if err := c.noticeGet(ctx, "/repos/issues/search?"+query.Encode(), &issues); err != nil {
			return nil, err
		}

		for _, i := range issues {
			found[itemRef{i.Repository.FullName, i.Number}] = i
		}

		if len(issues) < noticePage {
			break
		}
	}

	return found, nil
}

// threadEvents is the thread's timeline, from the cache unless it changed. A
// long one is read from its end, where the newest events are.
func (c *Client) threadEvents(ctx context.Context, ref itemRef, thread noticeThread) (*readThread, error) {
	if kept := c.notices.threads[thread.ID]; kept != nil && kept.at.Equal(thread.UpdatedAt) {
		return kept, nil
	}

	read := &readThread{at: thread.UpdatedAt}
	page := func(n int) (int, []noticeEvent, error) {
		var events []noticeEvent
		total, err := c.noticeGetCounted(ctx, fmt.Sprintf("/repos/%s/issues/%d/timeline?page=%d&limit=%d", ref.repo, ref.number, n, noticePage), &events)

		return total, events, err
	}

	total, events, err := page(1)
	if err != nil {
		return nil, err
	}

	read.timeline = events
	last := (total + noticePage - 1) / noticePage

	for n := last; n > max(1, last-maxNoticeTimelinePages); n-- {
		_, events, err := page(n)
		if err != nil {
			return nil, err
		}

		read.timeline = append(read.timeline, events...)
	}

	return read, nil
}

// codeComments is the comments on the code of a pull request's newest reviews,
// which its timeline leaves out.
func (c *Client) codeComments(ctx context.Context, ref itemRef) ([]noticeEvent, error) {
	var reviews []struct {
		ID       int64 `json:"id"`
		Comments int   `json:"comments_count"`
	}

	base := fmt.Sprintf("/repos/%s/pulls/%d/reviews", ref.repo, ref.number)
	if err := c.noticeGet(ctx, base+"?limit="+strconv.Itoa(noticePage), &reviews); err != nil {
		return nil, err
	}

	all := []noticeEvent{}
	opened := 0

	for _, review := range slices.Backward(reviews) {
		if review.Comments == 0 || opened == maxCodeReviews {
			continue
		}

		opened++

		var comments []noticeEvent
		if err := c.noticeGet(ctx, fmt.Sprintf("%s/%d/comments", base, review.ID), &comments); err != nil {
			return nil, err
		}

		all = append(all, comments...)
	}

	return all, nil
}
