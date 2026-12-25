package dashboard

import (
	"context"
	"errors"
	"log/slog"
	"time"
)

// PollClosedIssues reads, for each source that can say what closed, the
// issues closed since the last read of its forge, as pollClosed says.
func (a *Aggregator) PollClosedIssues(ctx context.Context, ledger *ClosedIssues) bool {
	settled := a.pollClosed("issues", func(src Source, forge Forge, names []string) (bool, error) {
		reader, ok := src.(ClosedIssueReader)
		if !ok || !readsClosedIssues(src) {
			return false, nil
		}
		if len(names) == 0 {
			return true, errNoRepositoryYet
		}

		return true, FillClosedIssues(ctx, ledger, reader, forge, names, a.now())
	})
	// An issue open again since it closed isn't a close any more. Checking
	// here also catches a stale close read after the reopening.
	ledger.DropReopened(a.Get().Issues)

	return settled
}

// errNoRepositoryYet marks a forge with nothing to read yet, which is left
// alone so its first read isn't spent on nothing.
var errNoRepositoryYet = errors.New("no repository known yet")

// pollClosed calls fill for each source, with the repositories the latest
// snapshot holds for its forge. fill says whether the source can make the read.
// It reports whether every forge was read: false when one failed or had no
// repository known yet, so the caller can try again soon. A forge whose read
// fails keeps its cursor, so the next poll asks for the same span again.
func (a *Aggregator) pollClosed(what string, fill func(src Source, forge Forge, names []string) (bool, error)) bool {
	settled := true
	repos := a.Get().Repos
	for _, src := range a.sources {
		forge := src.Forge()
		var names []string
		for _, r := range repos {
			if r.Forge == forge {
				names = append(names, r.FullName)
			}
		}
		reads, err := fill(src, forge, names)
		if !reads || err == nil {
			continue
		}
		if !errors.Is(err, errNoRepositoryYet) {
			slog.Warn("closed "+what+" poll failed", "forge", string(forge), "error", err)
		}
		settled = false
	}

	return settled
}

// closedIssuesRetryAfter is how soon a poll that didn't settle runs again,
// so a failed first fill doesn't leave the ledger filling for a whole interval.
const closedIssuesRetryAfter = time.Minute

// closedIssuesFirstRefreshWait is how long the first read waits for the first
// refresh, which is where the repositories come from.
const closedIssuesFirstRefreshWait = 2 * time.Minute

// RunClosedIssues runs PollClosedIssues as runClosedPolls says.
func (a *Aggregator) RunClosedIssues(ctx context.Context, ledger *ClosedIssues, interval time.Duration) {
	a.runClosedPolls(ctx, interval, func() bool { return a.PollClosedIssues(ctx, ledger) })
}

// runClosedPolls polls once as soon as the first refresh has landed, so a
// start or a rebuild doesn't leave a ledger empty for a whole interval, then
// every interval until ctx is cancelled, and starts no poll after that. A poll
// that didn't settle runs again after a minute, and each one that fails in a
// row waits twice as long, up to the interval, so a dead forge isn't asked
// every minute. Meant to run in its own goroutine beside Run.
func (a *Aggregator) runClosedPolls(ctx context.Context, interval time.Duration, poll func() bool) {
	a.WaitFirstRefresh(ctx, closedIssuesFirstRefreshWait)

	retry := closedIssuesRetryAfter
	for ctx.Err() == nil {
		wait := interval
		if poll() {
			retry = closedIssuesRetryAfter
		} else {
			wait = min(interval, retry)
			retry *= 2
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(wait):
		}
	}
}

// readsClosedIssues is false for a source that has the method but whose client
// lacks the capability. A source that doesn't say is taken at its word.
func readsClosedIssues(src Source) bool {
	s, ok := src.(interface{ ReadsClosedIssues() bool })

	return !ok || s.ReadsClosedIssues()
}
