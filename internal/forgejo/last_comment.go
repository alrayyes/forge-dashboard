package forgejo

import (
	"context"
	"fmt"
	"log/slog"
	"net/http"
	"strings"
	"sync"
	"time"

	gitea "code.gitea.io/sdk/gitea"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/requestlog"
)

// Forgejo's issue and pull request lists carry how many comments an item has and
// nothing about the newest one, which is what "no reply for N days" needs (#8177).
// So the newest is read from the comments themselves, as one item of the last
// page, and only when it can have changed:
//
//   - an item with no comments is read for nothing (the count says so);
//   - an answer is kept against the item's update time, which Forgejo moves on
//     every comment, so an unchanged item is never read again;
//   - a refresh reads at most commentReadBudget items, and an item it had no
//     budget for stays unknown until a later refresh, which is never wrong, only late;
//   - a read that fails leaves the item unknown and is not remembered.
//
// A pull request has more than its conversation: the comments on its lines of
// code have no comment list this client reads, and Forgejo gives no time for
// them. A pull request with any of those, or a draft, whose reviews aren't read,
// stays unknown, so a reply made on a line can't be taken for no reply.

// commentReadBudget is how many items one refresh of a repo may read comments
// for, its pull requests and its issues together.
const commentReadBudget = 10

// lastComment is what one read of an item's comments settled, as of updatedAt.
type lastComment struct {
	updatedAt time.Time
	count     int
	at        time.Time
	by        string
}

// commentTail is what a row says of its comments: all nil and empty when unknown.
type commentTail struct {
	count *int
	at    *time.Time
	by    string
}

type lastComments struct {
	mu    sync.Mutex
	byKey map[string]lastComment
	// left is what a repo's pull request pass left of commentReadBudget for its
	// issue pass, which follows it in the same refresh and takes it.
	left map[string]int
}

func newLastComments() *lastComments {
	return &lastComments{byKey: map[string]lastComment{}, left: map[string]int{}}
}

// leave records what a repo's pull request pass has left to read with.
func (l *lastComments) leave(owner, name string, n int) {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.left[owner+"/"+name] = n
}

// take is what a repo's issue pass may read with: what the pull request pass
// left, once, or the whole budget when no pull request pass came before it.
func (l *lastComments) take(owner, name string) int {
	l.mu.Lock()
	defer l.mu.Unlock()
	key := owner + "/" + name
	n, ok := l.left[key]
	if !ok {
		return commentReadBudget
	}
	delete(l.left, key)

	return n
}

// openIssueKeys is the cache keys of the issues a complete listing returned.
func openIssueKeys(owner, name string, seen map[int64]struct{}) map[string]struct{} {
	keys := make(map[string]struct{}, len(seen))
	for index := range seen {
		keys[reviewKey(owner, name, index)] = struct{}{}
	}

	return keys
}

func lastCommentKey(kind string, owner, name string, index int64) string {
	return kind + ":" + reviewKey(owner, name, index)
}

// tail answers what the comments of an item are, reading them when it must and
// may. budget is what a refresh has left to read with, spent as it reads.
func (c *Client) lastCommentTail(ctx context.Context, kind, owner, name string, index int64, updated time.Time, count int, budget *int) commentTail {
	if count <= 0 {
		none := 0

		return commentTail{count: &none}
	}
	key := lastCommentKey(kind, owner, name, index)
	c.comments.mu.Lock()
	hit, ok := c.comments.byKey[key]
	c.comments.mu.Unlock()
	if ok && hit.updatedAt.Equal(updated) && hit.count == count {
		return hit.tail()
	}
	if *budget <= 0 {
		return commentTail{}
	}
	*budget--
	read, ok := c.readLastComment(ctx, owner, name, index, count)
	if !ok {
		return commentTail{}
	}
	read.updatedAt, read.count = updated, count
	c.comments.mu.Lock()
	c.comments.byKey[key] = read
	c.comments.mu.Unlock()

	return read.tail()
}

func (l lastComment) tail() commentTail {
	n, at := l.count, l.at

	return commentTail{count: &n, at: &at, by: l.by}
}

// readLastComment reads the comment on page count of a list one to a page, which
// is the newest. A list that has grown since the count was read answers with a
// next page, and then the last page is the newest.
func (c *Client) readLastComment(ctx context.Context, owner, name string, index int64, count int) (lastComment, bool) {
	c = c.withContext(ctx)
	path := fmt.Sprintf("/repos/%s/%s/issues/%d/comments", owner, name, index)
	var opt gitea.ListIssueCommentOptions
	opt.Page, opt.PageSize = count, 1
	for range 2 {
		slog.Debug("forgejo request", "method", http.MethodGet, "url", path)
		batch, resp, err := c.sdk.ListIssueComments(owner, name, index, opt)
		if err != nil {
			slog.Debug("forgejo comments unavailable", "repo", owner+"/"+name, "item", index, "err", c.forgejoError(ctx, http.MethodGet, path, resp, err))

			return lastComment{}, false
		}
		c.recordRequest(ctx, http.MethodGet, path, resp.StatusCode, requestlog.OutcomeSuccess)
		if resp.LastPage > opt.Page {
			opt.Page = resp.LastPage

			continue
		}
		if len(batch) == 0 || batch[0] == nil {
			return lastComment{}, false
		}

		return lastComment{at: batch[0].Created.UTC(), by: posterLogin(batch[0].Poster)}, true
	}

	return lastComment{}, false
}

// pruneLastComments drops the answers for owner/name's items of a kind that are
// no longer open, so the cache is bounded by the open items.
func (c *Client) pruneLastComments(kind, owner, name string, open map[string]struct{}) {
	prefix := kind + ":" + fmt.Sprintf("%s/%s#", owner, name)
	c.comments.mu.Lock()
	defer c.comments.mu.Unlock()
	for key := range c.comments.byKey {
		if !strings.HasPrefix(key, prefix) {
			continue
		}
		if _, ok := open[strings.TrimPrefix(key, kind+":")]; !ok {
			delete(c.comments.byKey, key)
		}
	}
}

// annotateLastComments gives each pull request what it can say of its newest
// comment. A held one keeps what the last snapshot had (keepReadFacts).
func (c *Client) annotateLastComments(ctx context.Context, owner, name string, prs []dashboard.PullRequest) {
	budget := commentReadBudget
	defer func() { c.comments.leave(owner, name, budget) }()
	for i := range prs {
		pr := &prs[i]
		if _, held := dashboard.HeldPullRequest(ctx, pr.Forge, pr.Repo, pr.Number); held {
			continue
		}
		if pr.Draft || pr.ReviewComments > 0 {
			continue
		}
		t := c.lastCommentTail(ctx, "pr", owner, name, int64(pr.Number), pr.UpdatedAt, pr.ConversationComments, &budget)
		pr.CommentCount, pr.LastCommentAt, pr.LastCommentBy = t.count, t.at, t.by
	}
}
