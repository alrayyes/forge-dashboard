package github

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"sync"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	ghsdk "github.com/google/go-github/v75/github"
)

// comparison is the last answer read for a repository, and the release tag and
// head commit it was read for.
type comparison struct {
	tag, head string
	value     *dashboard.MainBranchUnreleased
}

// unreleasedFor says what the branch ref holds beyond release, or nil for
// nothing and for no release. It costs a request only when the release or the
// head commit moved since the last one: a release tagged at the head has
// nothing to compare. A failed read keeps the last answer for the same release
// and is asked again; a 403 or 404 is remembered for those commits.
func (c *Client) unreleasedFor(ctx context.Context, owner, name string, release *graphqlRelease, ref *graphqlBranchRef) *dashboard.MainBranchUnreleased {
	if release.asRow() == nil || ref == nil || ref.Target.OID == "" || release.TagCommit.OID == ref.Target.OID {
		return nil
	}
	fullName := owner + "/" + name
	tag, head := release.TagName, ref.Target.OID
	var last comparison
	if held, ok := c.comparisons.Load(fullName); ok {
		last, _ = held.(comparison)
	}
	if last.tag == tag && last.head == head {
		return last.value
	}

	path := fmt.Sprintf("/repos/%s/compare/%s...%s", fullName, tag, head)
	// One commit per page: the first is the oldest, and ahead_by counts all.
	compared, resp, err := c.restClient.Repositories.CompareCommits(ctx, owner, name, tag, head, &ghsdk.ListOptions{PerPage: 1})
	if err != nil {
		warnUnreadable(ctx, path, resp, err)
		_ = c.restError(ctx, http.MethodGet, path, resp, err)
		if wontCompare(err) {
			c.comparisons.Store(fullName, comparison{tag: tag, head: head})

			return nil
		}
		if last.tag == tag {
			return last.value
		}

		return nil
	}
	c.recordRESTSuccess(ctx, http.MethodGet, path, resp)

	value := unreleasedFrom(compared)
	c.comparisons.Store(fullName, comparison{tag: tag, head: head, value: value})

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
	for _, r := range repos {
		sem <- struct{}{}
		wg.Go(func() {
			defer func() { <-sem }()
			value := c.unreleasedFor(ctx, r.Owner.Login, r.Name, r.LatestRelease, r.DefaultBranchRef)
			mu.Lock()
			defer mu.Unlock()
			result[r.Owner.Login+"/"+r.Name] = value
		})
	}
	wg.Wait()

	return result
}
