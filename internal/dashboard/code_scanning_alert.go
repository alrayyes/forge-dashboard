package dashboard

import (
	"context"
	"slices"
	"strings"
	"sync"
	"time"
)

// CodeScanningAlert is one open code scanning finding. It has no field for the
// code, the path or the message of the finding, only for the rule that fired. It
// is read live for a signed-in person and is never part of a Snapshot, which API
// tokens and MCP can read.
type CodeScanningAlert struct {
	Forge  Forge  `json:"forge"`
	Repo   string `json:"fullName"`
	Number int    `json:"number"`
	// Rule is the rule's readable description, or its id where it has none.
	Rule string `json:"rule"`
	// Severity is empty where the rule has none.
	Severity  AdvisorySeverity `json:"severity,omitempty"`
	CreatedAt time.Time        `json:"createdAt"`
	URL       string           `json:"url"`
}

// CodeScanningAlertReader is a Source that can read a repository's open code
// scanning alerts. A repository where they can't be had, because code scanning
// isn't set up or the permission isn't granted, has none and no error.
type CodeScanningAlertReader interface {
	ReadCodeScanningAlerts(ctx context.Context, owner, name string) ([]CodeScanningAlert, error)
}

// ReadCodeScanningAlerts reads the open alerts of repos, given as owner/name, a
// few at a time: the most severe first, an unrated one last, the oldest first
// within a level. A repository that fails keeps only what its reader still
// returns with the error, so one failure never hides the others.
func ReadCodeScanningAlerts(ctx context.Context, reader CodeScanningAlertReader, repos []string) []CodeScanningAlert {
	var (
		mu  sync.Mutex
		wg  sync.WaitGroup
		out = []CodeScanningAlert{}
	)
	slots := make(chan struct{}, DefaultMaxConcurrency)
	for _, repo := range repos {
		owner, name, ok := strings.Cut(repo, "/")
		if !ok {
			continue
		}
		slots <- struct{}{}
		wg.Go(func() {
			defer func() { <-slots }()
			// The reader logs its own failures.
			alerts, _ := reader.ReadCodeScanningAlerts(ctx, owner, name)
			mu.Lock()
			defer mu.Unlock()
			out = append(out, alerts...)
		})
	}
	wg.Wait()
	slices.SortFunc(out, func(a, b CodeScanningAlert) int {
		if c := b.Severity.Rank() - a.Severity.Rank(); c != 0 {
			return c
		}
		if c := a.CreatedAt.Compare(b.CreatedAt); c != 0 {
			return c
		}
		if c := strings.Compare(a.Repo, b.Repo); c != 0 {
			return c
		}

		return a.Number - b.Number
	})

	return out
}
