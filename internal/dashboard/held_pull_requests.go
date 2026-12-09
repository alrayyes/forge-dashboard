package dashboard

import (
	"context"
	"log/slog"
	"time"
)

// PullRequestKey names one pull request across forges.
type PullRequestKey struct {
	Forge  Forge
	Repo   string
	Number int
}

type heldKey struct{}

// WithHeldPullRequests marks the pull requests a Source must not read one by
// one (#6484): the ones the user hid. The value is the row the snapshot last had
// for each, nil when it had none. A Source still reads each repo's list, which
// names its open pull requests, so one that closed or merged leaves; for a held
// one it keeps the stored facts instead of reading reviews, checks and runs. A
// Fetch without the mark reads every pull request, as a webhook's scoped read does.
func WithHeldPullRequests(ctx context.Context, held map[PullRequestKey]*PullRequest) context.Context {
	if len(held) == 0 {
		return ctx
	}

	return context.WithValue(ctx, heldKey{}, held)
}

// HeldPullRequest reports whether the pull request is held, and the row the
// snapshot had for it (nil when it had none).
func HeldPullRequest(ctx context.Context, forge Forge, repo string, number int) (prev *PullRequest, held bool) {
	m, _ := ctx.Value(heldKey{}).(map[PullRequestKey]*PullRequest)
	prev, held = m[PullRequestKey{Forge: forge, Repo: repo, Number: number}]

	return prev, held
}

// HiddenPullRequestLister is what the Aggregator asks which pull requests the
// user hid. It names the ones still hidden at now: a hide that has run out is
// not in it.
type HiddenPullRequestLister interface {
	HiddenPullRequestKeys(ctx context.Context, now time.Time) ([]PullRequestKey, error)
}

// WithHiddenPullRequests makes the periodic refresh hold the pull requests the
// lister names (#6484).
func WithHiddenPullRequests(l HiddenPullRequestLister) AggregatorOption {
	return func(a *Aggregator) { a.hidden = l }
}

// earlierHeld is the snapshot before this pass, and ctx marked with the pull
// requests the pass holds.
func (a *Aggregator) earlierHeld(ctx context.Context) (Snapshot, context.Context) {
	a.mu.RLock()
	earlier := a.snap
	a.mu.RUnlock()

	return earlier, a.heldContext(ctx, earlier)
}

// heldContext marks ctx with the pull requests to hold, each with the row the
// last snapshot had. A lister that fails holds nothing: reading too much is
// the safe error.
func (a *Aggregator) heldContext(ctx context.Context, earlier Snapshot) context.Context {
	if a.hidden == nil {
		return ctx
	}
	keys, err := a.hidden.HiddenPullRequestKeys(ctx, a.now())
	if err != nil {
		slog.Warn("could not list hidden pull requests, reading them all", "error", err)

		return ctx
	}
	if len(keys) == 0 {
		return ctx
	}
	held := make(map[PullRequestKey]*PullRequest, len(keys))
	for _, k := range keys {
		held[k] = nil
	}
	for i := range earlier.PullRequests {
		pr := &earlier.PullRequests[i]
		k := PullRequestKey{Forge: pr.Forge, Repo: pr.Repo, Number: pr.Number}
		if _, ok := held[k]; ok {
			held[k] = pr
		}
	}

	return WithHeldPullRequests(ctx, held)
}
