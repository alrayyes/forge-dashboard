package dashboard

import (
	"context"
	"log/slog"
	"slices"
	"time"
)

// askAgainAfter is how old a rebase request has to be before a person turning
// the Bots page's setting on has it sent once more.
const askAgainAfter = time.Hour

// rebaseAsk is one "@dependabot rebase" the pass posted.
type rebaseAsk struct {
	at   time.Time
	head string
	// again is set by a person turning the setting on, and cleared by the
	// pass before it posts, so a refresh never sends a request of its own.
	again bool
	// unmarked is a request the pass didn't send, or a recreate: it counts as
	// asked, and no row says the pass asked for a rebase.
	unmarked bool
}

// answered is whether the bot has pushed since the request.
func (r rebaseAsk) answered(pr PullRequest) bool {
	return r.head != "" && pr.HeadSHA != "" && pr.HeadSHA != r.head
}

// PageTurnOn says what turning the Bots page's setting on found behind. It
// matches components.schemas.PageAutoUpdateOutcome.
type PageTurnOn struct {
	// Asked are sent a request now.
	Asked int `json:"asked"`
	// Waiting were asked already.
	Waiting int `json:"waiting"`
	// Failed have a branch update that didn't go through and isn't due yet.
	Failed int `json:"failed"`
}

// TurnOnBotsPage acts on a person turning the Bots page's setting on, which
// must be saved already: it allows one more request for each that is an hour
// old with no push, or that Dependabot has pushed to and is behind again,
// starts a pass and reports what that pass will find. A refresh or a webhook
// never does the first of these.
func (a *Aggregator) TurnOnBotsPage(ctx context.Context) PageTurnOn {
	var out PageTurnOn
	if a.autoUpdate == nil {
		return out
	}
	renovateAuthors, err := a.autoUpdate.lister.RenovateAuthors(ctx)
	if err != nil {
		slog.WarnContext(ctx, "auto-update-branch: could not load renovate authors", "error", err)

		return out
	}
	label, err := a.autoUpdate.lister.RenovateRebaseLabel(ctx)
	if err != nil {
		slog.WarnContext(ctx, "auto-update-branch: could not load renovate rebase label", "error", err)

		return out
	}
	page := a.pageSetting(ctx)
	page.PullRequests = false
	snap := a.Get()
	for _, pr := range snap.PullRequests {
		if pr.Behind && !pr.Draft && !pr.queued() && page.Covers(pr, renovateAuthors, snap.Forges) {
			a.turnOnOne(pr, renovateAuthors, label, &out)
		}
	}
	a.WriteSoon(ctx)

	return out
}

// turnOnOne counts pr into out, and marks its request as due again.
func (a *Aggregator) turnOnOne(pr PullRequest, renovateAuthors []string, label string, out *PageTurnOn) {
	switch {
	case isDependabotPR(pr) && !pr.EditedByOthers:
		switch {
		case a.commenterFor(pr.Forge) == nil:
		case a.askDependabotAgain(pr):
			out.Asked++
		default:
			out.Waiting++
		}
	case isRenovatePR(pr, renovateAuthors):
		labelled := slices.ContainsFunc(pr.Labels, func(l Label) bool { return l.Name == label })
		switch {
		case a.labelerFor(pr.Forge) == nil:
		case labelled || pr.RenovateRebaseRequested || botRequestPending(pr, BotRenovate):
			out.Waiting++
		default:
			out.Asked++
		}
	case a.branchUpdaterFor(pr.Forge) == nil:
	case !a.updateStillLanding(pr) && a.updateWouldBeTried(pr):
		out.Asked++
	case a.updateFailureOf(pr) != nil:
		out.Failed++
	default:
		out.Waiting++
	}
}

// askDependabotAgain reports whether the coming pass sends pr a request: one
// not asked yet, or one whose request is answered or old enough, which it marks
// as due. Never while a person's own request is pending.
func (a *Aggregator) askDependabotAgain(pr PullRequest) bool {
	if botRequestPending(pr, BotDependabot) {
		return false
	}
	key := dependabotPRKey(pr)

	a.autoUpdate.dependabotWatchMu.Lock()
	defer a.autoUpdate.dependabotWatchMu.Unlock()
	ask, asked := a.autoUpdate.dependabotAttempted[key]
	if !asked || ask.again {
		return true
	}
	if !ask.answered(pr) && a.now().Sub(ask.at) < askAgainAfter {
		return false
	}
	ask.again = true
	a.autoUpdate.dependabotAttempted[key] = ask

	return true
}

// claimDependabotAsk reports whether pr may be sent a rebase now: never asked,
// or marked as due again. The mark is spent here, so a failed post leaves the
// earlier request standing and no refresh retries it.
func (a *Aggregator) claimDependabotAsk(pr PullRequest) bool {
	if botRequestPending(pr, BotDependabot) {
		return false
	}
	key := dependabotPRKey(pr)

	a.autoUpdate.dependabotWatchMu.Lock()
	defer a.autoUpdate.dependabotWatchMu.Unlock()
	if ask, asked := a.autoUpdate.dependabotAttempted[key]; asked {
		due := ask.again
		ask.again = false
		a.autoUpdate.dependabotAttempted[key] = ask

		return due
	}
	_, watched := a.autoUpdate.dependabotWatch[key]

	return !watched
}

// noteAsked counts pr as asked now, for a command the pass must not follow with
// a rebase of its own: a person's request, which stays asked after it expires,
// or the pass's recreate.
func (a *Aggregator) noteAsked(pr PullRequest) {
	if a.autoUpdate == nil {
		return
	}
	a.autoUpdate.dependabotWatchMu.Lock()
	defer a.autoUpdate.dependabotWatchMu.Unlock()
	a.autoUpdate.dependabotAttempted[dependabotPRKey(pr)] = rebaseAsk{at: a.now(), head: pr.HeadSHA, unmarked: true}
}

// autoRebaseRequestedAtOf is when the pass asked for the rebase pr is still
// waiting for, or nil.
func (a *Aggregator) autoRebaseRequestedAtOf(pr PullRequest) *time.Time {
	if a.autoUpdate == nil || !pr.Behind {
		return nil
	}
	a.autoUpdate.dependabotWatchMu.Lock()
	defer a.autoUpdate.dependabotWatchMu.Unlock()
	ask, asked := a.autoUpdate.dependabotAttempted[dependabotPRKey(pr)]
	if !asked || ask.unmarked || ask.answered(pr) {
		return nil
	}

	return &ask.at
}
