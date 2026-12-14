package dashboard

import (
	"context"
	"log/slog"
	"time"
)

// PollClosedIssues reads, for each source that can say what closed, the
// issues closed since the last read of its forge, over the repositories the
// latest snapshot holds for that forge. A forge whose read fails keeps its
// cursor, so the next poll asks for the same span again. A forge with no
// repository known yet is left alone, so its first read isn't spent on nothing.
func (a *Aggregator) PollClosedIssues(ctx context.Context, ledger *ClosedIssues) {
	repos := a.Get().Repos
	for _, src := range a.sources {
		reader, ok := src.(ClosedIssueReader)
		if !ok || !readsClosedIssues(src) {
			continue
		}
		forge := src.Forge()
		var names []string
		for _, r := range repos {
			if r.Forge == forge {
				names = append(names, r.FullName)
			}
		}
		if len(names) == 0 {
			continue
		}
		if err := FillClosedIssues(ctx, ledger, reader, forge, names, a.now()); err != nil {
			slog.Warn("closed issues poll failed", "forge", string(forge), "error", err)
		}
	}
}

// closedIssuesFirstRefreshWait is how long the first read waits for the first
// refresh, which is where the repositories come from.
const closedIssuesFirstRefreshWait = 2 * time.Minute

// RunClosedIssues reads once as soon as the first refresh has landed, so a
// start or a rebuild doesn't leave the ledger empty for a whole interval, then
// runs PollClosedIssues on a fixed interval until ctx is cancelled, and starts
// no poll after that. Meant to run in its own goroutine beside Run.
func (a *Aggregator) RunClosedIssues(ctx context.Context, ledger *ClosedIssues, interval time.Duration) {
	a.WaitFirstRefresh(ctx, closedIssuesFirstRefreshWait)
	if ctx.Err() != nil {
		return
	}
	a.PollClosedIssues(ctx, ledger)

	ticker := time.NewTicker(interval)
	defer ticker.Stop()

	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			if ctx.Err() != nil {
				return
			}
			a.PollClosedIssues(ctx, ledger)
		}
	}
}

// readsClosedIssues is false for a source that has the method but whose client
// lacks the capability. A source that doesn't say is taken at its word.
func readsClosedIssues(src Source) bool {
	s, ok := src.(interface{ ReadsClosedIssues() bool })

	return !ok || s.ReadsClosedIssues()
}
