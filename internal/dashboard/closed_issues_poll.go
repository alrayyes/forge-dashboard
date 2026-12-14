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
		if !ok {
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

// RunClosedIssues runs PollClosedIssues on a fixed interval until ctx is
// cancelled, and starts no poll after that. Meant to run in its own goroutine
// beside Run.
func (a *Aggregator) RunClosedIssues(ctx context.Context, ledger *ClosedIssues, interval time.Duration) {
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
