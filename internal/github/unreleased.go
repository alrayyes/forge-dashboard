package github

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"sync"
	"sync/atomic"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	ghsdk "github.com/google/go-github/v75/github"
)

// refusalMemory is how long a comparison the forge refused (a 403 that isn't a
// rate limit, or a 404) stays unasked. A refusal can lift, such as a token
// scope that is granted later, so it expires.
const refusalMemory = time.Hour

// comparison is the last answer read for a repository, and the release commit
// and head commit it was read for.
type comparison struct {
	base, head string
	value      *dashboard.MainBranchUnreleased
	// refused marks a comparison the forge won't make; value is then nil.
	refused   bool
	refusedAt time.Time
}

// unanswered is what a read that can't be made leaves on the row: the last
// answer for the same release, nothing after a refusal, else unknown.
func (last comparison) unanswered(base string) *dashboard.MainBranchUnreleased {
	switch {
	case last.base == base && last.value != nil:
		return last.value
	case last.refused:
		return nil
	}

	return &dashboard.MainBranchUnreleased{Unknown: true}
}

// unreleasedSpan gives the release commit and the head to compare, when there are
// two and they differ.
func unreleasedSpan(release *graphqlRelease, ref *graphqlBranchRef) (base, head string, ok bool) {
	if release.asRow() == nil || ref == nil {
		return "", "", false
	}
	base, head = release.TagCommit.OID, ref.Target.OID

	return base, head, base != "" && head != "" && base != head
}

// unreleasedFor says what the branch ref holds beyond release, or nil for
// nothing and for no release. It costs a request only when the release or the
// head commit moved since the last one: a release tagged at the head has
// nothing to compare. The comparison starts from the commit the tag names, so
// a tag moved or deleted since doesn't change what is asked.
//
// A failed read keeps the last answer for the same release, or says Unknown
// when there is none, and is asked again. A refusal (403 or 404) is remembered
// for refusalMemory. A rate limit sets stop, which ends the sweep's
// comparisons; a nil stop is a sweep of one.
func (c *Client) unreleasedFor(ctx context.Context, owner, name string, release *graphqlRelease, ref *graphqlBranchRef, stop *atomic.Bool) *dashboard.MainBranchUnreleased {
	base, head, ok := unreleasedSpan(release, ref)
	if !ok {
		return nil
	}
	fullName := owner + "/" + name
	var last comparison
	if held, ok := c.comparisons.Load(fullName); ok {
		last, _ = held.(comparison)
	}
	if last.base == base && last.head == head && (!last.refused || time.Since(last.refusedAt) < refusalMemory) {
		return last.value
	}
	if stop != nil && stop.Load() {
		return last.unanswered(base)
	}

	path := fmt.Sprintf("/repos/%s/compare/%s...%s", fullName, base, head)
	// One commit per page: the first is the oldest, and ahead_by counts all.
	compared, resp, err := c.restClient.Repositories.CompareCommits(ctx, owner, name, base, head, &ghsdk.ListOptions{PerPage: 1})
	if err != nil {
		warnUnreadable(ctx, path, resp, err)
		_ = c.restError(ctx, http.MethodGet, path, resp, err)
		if throttled(err) && stop != nil {
			stop.Store(true)
		}
		if wontCompare(err) {
			c.comparisons.Store(fullName, comparison{base: base, head: head, refused: true, refusedAt: time.Now()})

			return nil
		}

		return last.unanswered(base)
	}
	c.recordRESTSuccess(ctx, http.MethodGet, path, resp)

	value := unreleasedFrom(compared)
	c.comparisons.Store(fullName, comparison{base: base, head: head, value: value})

	return value
}

// wontCompare reports whether the forge answered that it won't compare these two
// commits, which asking again won't change. A rate limit is its own error type.
func wontCompare(err error) bool {
	reply, ok := errors.AsType[*ghsdk.ErrorResponse](err)

	return ok && reply.Response != nil &&
		(reply.Response.StatusCode == http.StatusForbidden || reply.Response.StatusCode == http.StatusNotFound)
}

func unreleasedFrom(compared *ghsdk.CommitsComparison) *dashboard.MainBranchUnreleased {
	if compared.GetAheadBy() == 0 {
		return nil
	}
	out := &dashboard.MainBranchUnreleased{Commits: compared.GetAheadBy()}
	if len(compared.Commits) > 0 {
		if date := compared.Commits[0].GetCommit().GetCommitter().GetDate(); !date.IsZero() {
			out.OldestCommittedAt = &date.Time
		}
	}

	return out
}

// unreleasedForAll is unreleasedFor over every repository read, bounded
// concurrently, keyed by "owner/name".
func (c *Client) unreleasedForAll(ctx context.Context, repos []graphqlRepo) map[string]*dashboard.MainBranchUnreleased {
	result := make(map[string]*dashboard.MainBranchUnreleased, len(repos))
	var mu sync.Mutex
	sem := make(chan struct{}, dashboard.DefaultMaxConcurrency)
	var wg sync.WaitGroup
	var stop atomic.Bool
	for _, r := range repos {
		sem <- struct{}{}
		wg.Go(func() {
			defer func() { <-sem }()
			value := c.unreleasedFor(ctx, r.Owner.Login, r.Name, r.LatestRelease, r.DefaultBranchRef, &stop)
			mu.Lock()
			defer mu.Unlock()
			result[r.Owner.Login+"/"+r.Name] = value
		})
	}
	wg.Wait()

	return result
}
