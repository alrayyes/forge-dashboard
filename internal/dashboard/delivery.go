package dashboard

import (
	"context"
	"slices"
	"strings"
)

// RepoChange is what one webhook delivery says moved in a repository. The
// forge's adapter reads it from the signed body.
type RepoChange struct {
	Forge Forge
	Repo  string
	// DefaultBranch is the repository's, as the delivery names it.
	DefaultBranch string
	// Facts is what happened. None means nothing the dashboard shows can move.
	Facts []Fact
	// UnlistedTag is the tag of a release no row can show as the latest one, a
	// draft or a pre-release. It matters only to a row showing that tag already.
	UnlistedTag string
	// Unfiltered marks a change the stored rows can't be matched against.
	Unfiltered bool
	// Relisted marks a change to which repositories there are, a rename or an
	// archive say. A scoped fetch can't take one off the board.
	Relisted bool
}

// allRepos is the debouncer's key for a refresh of everything. No repository's
// key can be the same: those all hold a slash.
const allRepos = "*"

// RefreshDebounced is the scheduled refresh asked for by a webhook delivery,
// held back and merged with others like it as RefreshRepoDebounced does for one
// repository. Nobody is waiting for it, so it leaves a forge at its reserve
// alone, for the schedule to read after the reset, and it may skip unchanged
// repositories. It reports false once the Aggregator's owner has ended.
func (a *Aggregator) RefreshDebounced(ctx context.Context) bool {
	return a.debounce.Submit(ctx, allRepos, func() { a.refreshBackground(ctx) })
}

// FactForgetter is a Source that remembers answers between reads, and can drop
// the ones a fact makes stale.
type FactForgetter interface {
	Forget(f Fact)
}

// Delivered has the sources forget what c made stale, then reports whether
// anything shown can have moved, and so whether the repository is worth
// fetching. Anything it can't rule out counts as moved.
func (a *Aggregator) Delivered(c RepoChange) bool {
	for _, src := range a.sources {
		forgetter, ok := src.(FactForgetter)
		if !ok || src.Forge() != c.Forge {
			continue
		}
		for _, f := range c.Facts {
			forgetter.Forget(f)
		}
	}
	if len(c.Facts) == 0 {
		return false
	}
	if c.Unfiltered {
		return true
	}

	a.mu.RLock()
	defer a.mu.RUnlock()
	listed := slices.ContainsFunc(a.snap.Repos, func(r Repo) bool { return r.Forge == c.Forge && r.FullName == c.Repo })

	return !listed || slices.ContainsFunc(c.Facts, func(f Fact) bool { return a.moves(f, c) })
}

// moves reports whether f, part of c, can change a row of a repository the
// board lists.
func (b *board) moves(f Fact, c RepoChange) bool {
	switch f.Kind {
	case FactPush:
		return f.Branch == c.DefaultBranch || len(b.reach(f)) > 0
	case FactBranchRule:
		// No name, or a pattern: which branches it covers isn't worth working out.
		return f.Branch == "" || strings.ContainsAny(f.Branch, `*?[\`) || f.Branch == c.DefaultBranch || len(b.reach(f)) > 0
	case FactCheck:
		return len(b.reach(f)) > 0
	case FactRelease:
		return c.UnlistedTag == "" || slices.ContainsFunc(b.snap.MainBranches, func(m MainBranch) bool {
			return m.Forge == c.Forge && m.FullName == c.Repo && m.LatestRelease != nil && m.LatestRelease.Tag == c.UnlistedTag
		})
	default:
		return true
	}
}
