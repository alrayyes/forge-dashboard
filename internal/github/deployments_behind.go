package github

import (
	"context"
	"fmt"
	"net/http"
	"slices"
	"sync"
	"sync/atomic"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	ghsdk "github.com/google/go-github/v75/github"
)

// behindEntry is the last count read for one environment of a repository, and
// the two commits it was read for.
type behindEntry struct {
	live, head string
	behind     int
	// refused marks a comparison the forge won't make.
	refused   bool
	refusedAt time.Time
}

// withBehind returns deployments with each one's Behind filled in, asking the
// forge only for an environment whose live commit or whose branch head moved
// since the last answer. The kept slice is never changed: it is shared with
// later refreshes. A failed read leaves that environment's count out.
// A rate limit sets stop, which ends the sweep's comparisons; a nil stop is a
// sweep of one.
func (c *Client) withBehind(ctx context.Context, owner, name string, ref *graphqlBranchRef, deployments []dashboard.MainBranchDeployment, stop *atomic.Bool) []dashboard.MainBranchDeployment {
	if len(deployments) == 0 || ref == nil || ref.Target.OID == "" {
		return deployments
	}
	out := slices.Clone(deployments)
	for i := range out {
		out[i].Behind = c.behindFor(ctx, owner, name, out[i].Environment, out[i].LiveOID, ref.Target.OID, stop)
	}

	return out
}

func (c *Client) behindFor(ctx context.Context, owner, name, environment, live, head string, stop *atomic.Bool) int {
	if live == "" || live == head {
		return 0
	}
	key := owner + "/" + name + "|" + environment
	var last behindEntry
	if held, ok := c.deployedBehind.Load(key); ok {
		last, _ = held.(behindEntry)
	}
	if last.live == live && last.head == head && (!last.refused || time.Since(last.refusedAt) < refusalMemory) {
		return last.behind
	}
	if stop != nil && stop.Load() {
		return 0
	}

	path := fmt.Sprintf("/repos/%s/%s/compare/%s...%s", owner, name, live, head)
	compared, resp, err := c.restClient.Repositories.CompareCommits(ctx, owner, name, live, head, &ghsdk.ListOptions{PerPage: 1})
	if err != nil {
		warnUnreadable(ctx, path, resp, err)
		_ = c.restError(ctx, http.MethodGet, path, resp, err)
		if throttled(err) && stop != nil {
			stop.Store(true)
		}
		if wontCompare(err) {
			c.deployedBehind.Store(key, behindEntry{live: live, head: head, refused: true, refusedAt: time.Now()})
		}

		return 0
	}
	c.recordRESTSuccess(ctx, http.MethodGet, path, resp)

	behind := max(compared.GetAheadBy(), 0)
	c.deployedBehind.Store(key, behindEntry{live: live, head: head, behind: behind})

	return behind
}

// withBehindForAll is withBehind over every repository read, bounded
// concurrently, keyed by "owner/name".
func (c *Client) withBehindForAll(ctx context.Context, repos []graphqlRepo, deployments map[string][]dashboard.MainBranchDeployment) map[string][]dashboard.MainBranchDeployment {
	result := make(map[string][]dashboard.MainBranchDeployment, len(repos))
	var mu sync.Mutex
	sem := make(chan struct{}, dashboard.DefaultMaxConcurrency)
	var wg sync.WaitGroup
	var stop atomic.Bool
	for _, r := range repos {
		full := r.Owner.Login + "/" + r.Name
		sem <- struct{}{}
		wg.Go(func() {
			defer func() { <-sem }()
			value := c.withBehind(ctx, r.Owner.Login, r.Name, r.DefaultBranchRef, deployments[full], &stop)
			mu.Lock()
			defer mu.Unlock()
			result[full] = value
		})
	}
	wg.Wait()

	return result
}
