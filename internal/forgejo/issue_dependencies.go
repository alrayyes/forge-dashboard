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
)

// Forgejo's issue list says nothing about dependencies, so what blocks an issue
// is read from its own dependency list, one request per page (#8047):
//
//   - an issue with no dependencies at all is remembered against its update
//     time, which Forgejo moves when one is added, so it isn't read again;
//   - an issue with any is read on every refresh, since closing or reopening a
//     blocker leaves the blocked issue's update time alone;
//   - a refresh reads at most dependencyReadBudget issues it has nothing to go
//     on for, and reaches the rest later;
//   - a read that fails keeps the last answer and is tried again.

// dependencyReadBudget is how many new or changed issues one listing of a
// repository may read the dependencies of.
const dependencyReadBudget = 50

// blockerNames is how many blockers a row names, as for a GitHub issue.
const blockerNames = 3

// maxDependencyPages bounds one issue's read.
const maxDependencyPages = 4

// dependency is one blocker as far as a row or the dialog reads it.
type dependency struct {
	Number     int    `json:"number"`
	Title      string `json:"title"`
	State      string `json:"state"`
	Repository *struct {
		FullName string `json:"full_name"`
	} `json:"repository"`
}

// knownDependencies is what the last read of an issue's dependencies said.
type knownDependencies struct {
	updatedAt time.Time
	none      bool
	blockedBy *dashboard.BlockedBy
}

type dependencyCache struct {
	mu    sync.Mutex
	byKey map[string]knownDependencies
}

func newDependencyCache() *dependencyCache {
	return &dependencyCache{byKey: map[string]knownDependencies{}}
}

// prune forgets the issues of a repository a complete listing no longer had.
func (d *dependencyCache) prune(owner, name string, open map[string]struct{}) {
	d.mu.Lock()
	defer d.mu.Unlock()
	for key := range d.byKey {
		if _, keep := open[key]; !keep && strings.HasPrefix(key, owner+"/"+name+"#") {
			delete(d.byKey, key)
		}
	}
}

// issueBlockedBy is what still blocks an open issue, read when it must and may.
// budget is what a listing has left for issues it must read before it knows
// anything about them as they are now.
func (c *Client) issueBlockedBy(ctx context.Context, owner, name string, index int64, updated time.Time, budget *int) *dashboard.BlockedBy {
	key := reviewKey(owner, name, index)
	c.dependencies.mu.Lock()
	known, ok := c.dependencies.byKey[key]
	c.dependencies.mu.Unlock()

	current := ok && known.updatedAt.Equal(updated)
	if current && known.none {
		return nil
	}
	if !current {
		if *budget <= 0 {
			return known.blockedBy
		}
		*budget--
	}

	all, err := c.readDependencies(ctx, owner, name, index)
	if err != nil {
		slog.Debug("forgejo dependencies unavailable", "repo", owner+"/"+name, "issue", index, "err", err)

		return known.blockedBy
	}
	read := knownDependencies{updatedAt: updated, none: len(all) == 0, blockedBy: openBlockedBy(all)}
	c.dependencies.mu.Lock()
	c.dependencies.byKey[key] = read
	c.dependencies.mu.Unlock()

	return read.blockedBy
}

// openBlockers leaves out what blocks nothing: a closed issue. It also leaves
// out the blank entry Forgejo stands in for a blocker the token may not see,
// which says nothing of whether that one is still open.
func openBlockers(all []dependency) []dependency {
	var open []dependency
	for _, d := range all {
		if d.State == string(gitea.StateOpen) && d.Number > 0 && d.Repository != nil {
			open = append(open, d)
		}
	}

	return open
}

func openBlockedBy(all []dependency) *dashboard.BlockedBy {
	open := openBlockers(all)
	if len(open) == 0 {
		return nil
	}
	blockedBy := &dashboard.BlockedBy{Open: len(open)}
	for _, d := range open[:min(len(open), blockerNames)] {
		blockedBy.Blockers = append(blockedBy.Blockers, dashboard.Blocker{Repo: d.Repository.FullName, Number: d.Number})
	}

	return blockedBy
}

// blockerLinks is an issue's open blockers as the dialog lists them.
func blockerLinks(all []dependency) []dashboard.IssueLink {
	var links []dashboard.IssueLink
	for _, d := range openBlockers(all) {
		if len(links) == dashboard.MaxIssueLinks {
			break
		}
		links = append(links, dashboard.IssueLink{
			Repo: d.Repository.FullName, Number: d.Number, Title: d.Title, State: dashboard.IssueStateOpen,
		})
	}

	return links
}

// readDependencies lists the issues that block one, open and closed. Forgejo
// sends no page count for the list, so it is read until an empty page. A
// repository with dependencies turned off answers 404, which is no dependencies.
func (c *Client) readDependencies(ctx context.Context, owner, name string, index int64) ([]dependency, error) {
	var all []dependency
	for page := 1; page <= maxDependencyPages; page++ {
		path := fmt.Sprintf("/repos/%s/%s/issues/%d/dependencies?page=%d&limit=%d", owner, name, index, page, pageLimit)
		slog.Debug("forgejo request", "method", http.MethodGet, "url", path)
		body, resp, err := c.rawRequest(ctx, http.MethodGet, path, nil)
		if err != nil {
			if resp != nil && resp.StatusCode == http.StatusNotFound {
				c.recordRequest(ctx, http.MethodGet, path, resp.StatusCode, string(dashboard.ForgeErrorNotFound))

				return nil, nil
			}

			return nil, c.forgejoError(ctx, http.MethodGet, path, resp, err)
		}
		var batch []dependency
		if err := decodeRaw(ctx, path, resp, body, &batch); err != nil {
			return nil, fmt.Errorf("forgejo: read dependencies: %w", err)
		}
		if len(batch) == 0 {
			break
		}
		all = append(all, batch...)
	}

	return all, nil
}
