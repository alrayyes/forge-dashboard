package push

import (
	"context"
	"fmt"
	"net/url"
	"sync"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// branchKey names one default branch.
type branchKey struct {
	forge dashboard.Forge
	repo  string
}

// branchWatch remembers just enough of each default branch's history to tell
// a branch that went red from one that was already red. It lives in memory: a
// restart forgets it, and a branch red before the restart is not announced.
type branchWatch struct {
	mu sync.Mutex
	// settled is the last status that was a verdict, passed or failed.
	settled map[branchKey]dashboard.MainBranchStatus
	// redSince is when a branch last went red.
	redSince map[branchKey]time.Time
	// held is the branches whose run is waiting for approval.
	held map[branchKey]bool
}

func newBranchWatch() *branchWatch {
	return &branchWatch{
		settled:  map[branchKey]dashboard.MainBranchStatus{},
		redSince: map[branchKey]time.Time{},
		held:     map[branchKey]bool{},
	}
}

type branchEvent int

const (
	branchNothing branchEvent = iota
	branchWentRed
	branchWentGreen
	branchRunHeld
)

// observe folds one change in and says what, if anything, is news.
func (w *branchWatch) observe(c dashboard.BranchStatusChange) (branchEvent, time.Duration) {
	w.mu.Lock()
	defer w.mu.Unlock()
	k := branchKey{c.Forge, c.Repo}
	prior := c.From
	if prior == dashboard.MainBranchPassed || prior == dashboard.MainBranchFailed {
		w.settled[k] = prior
	} else {
		prior = w.settled[k]
	}
	if c.From == dashboard.MainBranchAwaitingApproval && c.To != dashboard.MainBranchAwaitingApproval {
		delete(w.held, k)
	}
	switch c.To {
	case dashboard.MainBranchFailed:
		return w.failed(k, prior, c.At)
	case dashboard.MainBranchPassed:
		return w.passed(k, prior, c.At)
	case dashboard.MainBranchAwaitingApproval:
		// A deployment review is announced from its delivery, which can tell
		// whose it is.
		if !c.Review && !w.held[k] {
			w.held[k] = true

			return branchRunHeld, 0
		}
	}

	return branchNothing, 0
}

// failed is observe's case for a branch that now fails. The caller holds the lock.
func (w *branchWatch) failed(k branchKey, prior dashboard.MainBranchStatus, at time.Time) (branchEvent, time.Duration) {
	w.settled[k] = dashboard.MainBranchFailed
	if prior == dashboard.MainBranchFailed {
		return branchNothing, 0
	}
	w.redSince[k] = at
	if prior == dashboard.MainBranchPassed {
		return branchWentRed, 0
	}

	return branchNothing, 0
}

// passed is observe's case for a branch that now passes. The caller holds the lock.
func (w *branchWatch) passed(k branchKey, prior dashboard.MainBranchStatus, at time.Time) (branchEvent, time.Duration) {
	w.settled[k] = dashboard.MainBranchPassed
	since, wasRed := w.redSince[k]
	delete(w.redSince, k)
	if prior != dashboard.MainBranchFailed {
		return branchNothing, 0
	}
	if wasRed {
		return branchWentGreen, at.Sub(since)
	}

	return branchWentGreen, 0
}

// BranchStatusChanged tells the service a default branch's status moved. It
// sends what is news and wanted: a branch that went red, one that passes
// again, a run that waits for approval.
func (s *Service) BranchStatusChanged(ctx context.Context, c dashboard.BranchStatusChange) {
	s.Observe(c)(ctx)
}

// Observe notes c in the order it arrives and gives back what to send for it,
// which can wait for a goroutine. Observing is quick and in memory, so a caller
// that has to keep changes in order does it inline, and sends later.
func (s *Service) Observe(c dashboard.BranchStatusChange) func(context.Context) {
	event, red := s.branches.observe(c)

	return func(ctx context.Context) { s.send(ctx, c, event, red) }
}

func (s *Service) send(ctx context.Context, c dashboard.BranchStatusChange, event branchEvent, red time.Duration) {
	switch event {
	case branchWentRed:
		s.notify(ctx, func(p Preferences) bool { return p.BranchRed }, Payload{
			Title: fmt.Sprintf("%s: %s is red", c.Repo, c.Branch),
			Body:  "Open Forge Board to see what failed",
			Tag:   branchTag(c), URL: branchURL(c.Forge, c.Repo),
		})
	case branchWentGreen:
		body := "Open Forge Board to see it"
		if red > 0 {
			body = "Red for " + sinceText(red)
		}
		s.notify(ctx, func(p Preferences) bool { return p.BranchGreen }, Payload{
			Title: fmt.Sprintf("%s: %s is green again", c.Repo, c.Branch),
			Body:  body, Tag: branchTag(c), URL: branchURL(c.Forge, c.Repo),
		})
	case branchRunHeld:
		s.notify(ctx, func(p Preferences) bool { return p.RunHeld }, Payload{
			Title: c.Repo + ": a run needs your approval",
			Body:  fmt.Sprintf("A run on %s is waiting to start", c.Branch),
			Tag:   "held:" + branchTag(c), URL: dialogURL(c.Forge, c.Repo, dialogPipeline),
		})
	case branchNothing:
	}
}

// branchTag is shared by the red and the green notification of one branch, so
// the second replaces the first on the phone.
func branchTag(c dashboard.BranchStatusChange) string {
	return "branch:" + string(c.Forge) + ":" + c.Repo
}

// needsYouURL opens the page of what needs the person, where a line with no
// place on the Branches page is.
const needsYouURL = "/needs-you.html"

// branchURL opens the Branches page filtered to the repository's row. The
// page's address filter ignores a repository named without its forge.
func branchURL(forge dashboard.Forge, repo string) string {
	return "/?" + rowQuery(forge, repo).Encode()
}

// The dialogs of a row that a tapped notification can open.
const (
	dialogAlerts   = "alerts"
	dialogPipeline = "pipeline"
)

// dialogURL is branchURL with one of the row's dialogs open over it.
func dialogURL(forge dashboard.Forge, repo, dialog string) string {
	query := rowQuery(forge, repo)
	query.Set("open", dialog)

	return "/?" + query.Encode()
}

func rowQuery(forge dashboard.Forge, repo string) url.Values {
	return url.Values{"repo": {string(forge) + ":" + repo}}
}

// sinceText is a duration the way a lock screen reads it: "1 minute",
// "42 minutes", "3 hours", "2 days".
func sinceText(d time.Duration) string {
	switch {
	case d < 2*time.Minute:
		return "1 minute"
	case d < 2*time.Hour:
		return fmt.Sprintf("%d minutes", int(d.Minutes()))
	case d < 48*time.Hour:
		return fmt.Sprintf("%d hours", int(d.Hours()))
	default:
		return fmt.Sprintf("%d days", int(d.Hours()/24))
	}
}
