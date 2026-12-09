package forgejo

import (
	"context"
	"fmt"
	"log/slog"
	"net/http"
	"sort"
	"strings"
	"sync"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

const (
	// maxTimelineReads caps the timeline requests one listing makes. It is
	// also the number made at once. A repo with more eligible pull requests
	// reads the ones checked longest ago first and keeps the rest's last known
	// value until the next refresh (#1571).
	maxTimelineReads = 8
	// maxTimelinePages bounds the pages read from one pull request's timeline.
	maxTimelinePages = 10

	// Forgejo's names for the timeline events a scheduled merge leaves, from
	// commentStrings in models/issues/comment.go (CommentTypePRScheduledToAutoMerge
	// and CommentTypePRUnScheduledToAutoMerge), and seen on a real Forgejo 10.0.3
	// by integration/forgejo_test.go.
	eventScheduledMerge       = "pull_scheduled_merge"
	eventCancelScheduledMerge = "pull_cancel_scheduled_merge"

	// actionsUserID is the fixed id of Forgejo's built-in "forgejo-actions"
	// user (models/user/user_system.go, ActionsUserID). A job's token acts as
	// it, and Forgejo 10.0.3 recorded it as the poster of the scheduled-merge
	// event (testdata/timeline_scheduled_merge_actions.json). Its is_bot flag
	// is unset, so the id is what identifies it.
	actionsUserID = -2
)

// timelineUser is the poster of a timeline event.
type timelineUser struct {
	ID    int64 `json:"id"`
	IsBot bool  `json:"is_bot"`
}

// automation is whether the account is the Actions user or a bot account. An
// automation using an ordinary account or a personal token can't be told from
// a person and counts as one.
func (u timelineUser) automation() bool {
	return u.ID == actionsUserID || u.IsBot
}

// cachedSchedule is what the last successful timeline read said about one pull
// request, and when (a counter, not a clock) so the oldest is read first.
type cachedSchedule struct {
	scheduled    bool
	byAutomation bool
	seq          uint64
	// cancelled counts the cancels made through this app, so a timeline read
	// that began before one doesn't overwrite it.
	cancelled uint64
}

// scheduledMerge reads one pull request's timeline and reports whether a merge
// is scheduled on the forge: true when the latest of the schedule and cancel
// events is the schedule, false when it is the cancel or neither ever happened.
// byAutomation says whether the account that posted that schedule event is
// automation, and is false whenever scheduled is.
func (c *Client) scheduledMerge(ctx context.Context, owner, name string, number int64) (scheduled, byAutomation bool, err error) {
	c = c.withContext(ctx)

	for page := 1; page <= maxTimelinePages; page++ {
		path := fmt.Sprintf("/repos/%s/%s/issues/%d/timeline?page=%d&limit=%d", owner, name, number, page, pageLimit)
		slog.Debug("forgejo request", "method", http.MethodGet, "url", path)
		body, resp, err := c.rawRequest(ctx, http.MethodGet, path, nil)
		if err != nil {
			return false, false, c.forgejoError(ctx, http.MethodGet, path, resp, err)
		}
		var events []struct {
			Type string       `json:"type"`
			User timelineUser `json:"user"`
		}
		if err := decodeRaw(ctx, path, resp, body, &events); err != nil {
			return false, false, fmt.Errorf("forgejo: unmarshal timeline response: %w", err)
		}
		for _, e := range events {
			switch e.Type {
			case eventScheduledMerge:
				scheduled, byAutomation = true, e.User.automation()
			case eventCancelScheduledMerge:
				scheduled, byAutomation = false, false
			}
		}
		// A short page is not the last one: Forgejo pages in the database query
		// and then drops rows it won't show (review line comments, references it
		// can't read), and the cancel that matters sits on a later page.
		// X-Total-Count is the count after that drop, so it can't say either.
		// Only an empty page ends the read (and maxTimelinePages bounds it): one
		// extra request per pull request read, the price of not missing a cancel.
		if len(events) == 0 {
			break
		}
	}

	return scheduled, byAutomation, nil
}

// applyScheduledMerges sets AutoMergeEnabled on owner/name's pull requests from
// their timelines. Only a pull request that isn't a draft or empty is read, at
// most maxTimelineReads per call, least recently read first. A pull request not
// read, or whose read failed, gets its last known value, or stays nil (unknown).
func (c *Client) applyScheduledMerges(ctx context.Context, owner, name string, prs []dashboard.PullRequest) {
	eligible := c.nextToRead(ctx, owner, name, prs)
	before := c.cancelCounts(owner, name, prs)

	reads := make([]*cachedSchedule, len(prs))
	var wg sync.WaitGroup
	for _, i := range eligible {
		wg.Go(func() {
			scheduled, byAutomation, err := c.scheduledMerge(ctx, owner, name, int64(prs[i].Number))
			if err != nil {
				slog.Debug("forgejo timeline unavailable", "repo", owner+"/"+name, "pr", prs[i].Number, "err", err)

				return
			}
			reads[i] = &cachedSchedule{scheduled: scheduled, byAutomation: byAutomation}
		})
	}
	wg.Wait()

	c.scheduleMu.Lock()
	defer c.scheduleMu.Unlock()
	for _, i := range eligible {
		key := reviewKey(owner, name, int64(prs[i].Number))
		if cancelled := c.schedule[key].cancelled; reads[i] != nil && cancelled == before[i] {
			c.scheduleSeq++
			c.schedule[key] = cachedSchedule{scheduled: reads[i].scheduled, byAutomation: reads[i].byAutomation, seq: c.scheduleSeq, cancelled: cancelled}
		}
	}
	for i := range prs {
		if prs[i].Draft || prs[i].Empty {
			continue
		}
		if known, ok := c.schedule[reviewKey(owner, name, int64(prs[i].Number))]; ok {
			on := known.scheduled
			prs[i].AutoMergeEnabled = &on
			prs[i].AutoMergeHeldBy = heldByForge(on)
			prs[i].AutoMergeByAutomation = known.byAutomation
		}
	}
}

// ForgetScheduledMerge implements dashboard.ScheduledMergeForgetter: the merge
// scheduled on owner/name#number was cancelled here. The cache says off, and as
// the one read longest ago it is read again first, so a merge scheduled again
// on the forge shows (#6437).
func (c *Client) ForgetScheduledMerge(owner, name string, number int) {
	key := reviewKey(owner, name, int64(number))

	c.scheduleMu.Lock()
	defer c.scheduleMu.Unlock()
	c.schedule[key] = cachedSchedule{cancelled: c.schedule[key].cancelled + 1}
}

// cancelCounts is each pull request's cancel count, by index.
func (c *Client) cancelCounts(owner, name string, prs []dashboard.PullRequest) []uint64 {
	c.scheduleMu.Lock()
	defer c.scheduleMu.Unlock()
	counts := make([]uint64, len(prs))
	for i, pr := range prs {
		counts[i] = c.schedule[reviewKey(owner, name, int64(pr.Number))].cancelled
	}

	return counts
}

// nextToRead picks the indexes of the pull requests whose timelines this
// listing reads: the eligible ones checked longest ago, up to maxTimelineReads.
func (c *Client) nextToRead(ctx context.Context, owner, name string, prs []dashboard.PullRequest) []int {
	var eligible []int
	for i, pr := range prs {
		if _, held := dashboard.HeldPullRequest(ctx, pr.Forge, pr.Repo, pr.Number); !pr.Draft && !pr.Empty && !held {
			eligible = append(eligible, i)
		}
	}

	c.scheduleMu.Lock()
	sort.SliceStable(eligible, func(a, b int) bool {
		return c.schedule[reviewKey(owner, name, int64(prs[eligible[a]].Number))].seq <
			c.schedule[reviewKey(owner, name, int64(prs[eligible[b]].Number))].seq
	})
	c.scheduleMu.Unlock()
	if len(eligible) > maxTimelineReads {
		eligible = eligible[:maxTimelineReads]
	}

	return eligible
}

// pruneSchedules drops the cached schedule of owner/name's pull requests that
// are no longer open. open holds the keys the latest complete listing returned.
func (c *Client) pruneSchedules(owner, name string, open map[string]struct{}) {
	prefix := fmt.Sprintf("%s/%s#", owner, name)

	c.scheduleMu.Lock()
	defer c.scheduleMu.Unlock()
	for key := range c.schedule {
		if _, ok := open[key]; !ok && strings.HasPrefix(key, prefix) {
			delete(c.schedule, key)
		}
	}
}

// DisableAutoMerge implements dashboard.PullRequestAutoMergeDisabler: it cancels
// a merge scheduled on the forge (DELETE /repos/{o}/{r}/pulls/{n}/merge). A
// pull request with nothing scheduled answers 404 or 409, which is the state
// the caller wanted, so neither is an error.
func (c *Client) DisableAutoMerge(ctx context.Context, owner, name string, number int) error {
	c = c.withContext(ctx)

	path := fmt.Sprintf("/repos/%s/%s/pulls/%d/merge", owner, name, number)
	slog.Debug("forgejo request", "method", http.MethodDelete, "url", path)
	resp, err := c.sdk.CancelScheduledAutoMerge(owner, name, int64(number))
	if err != nil {
		if resp != nil && (resp.StatusCode == http.StatusNotFound || resp.StatusCode == http.StatusConflict) {
			c.recordRequest(ctx, http.MethodDelete, path, resp.StatusCode, "success")

			return nil
		}

		return c.forgejoError(ctx, http.MethodDelete, path, resp, err)
	}
	c.recordRequest(ctx, http.MethodDelete, path, resp.StatusCode, "success")

	return nil
}

// heldByForge names the forge as the holder of a merge scheduled on it, and
// nobody when nothing is scheduled (#1596).
func heldByForge(scheduled bool) dashboard.AutoMergeHolder {
	if scheduled {
		return dashboard.AutoMergeHeldByForge
	}

	return ""
}
