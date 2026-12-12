package dashboard

import (
	"slices"
	"sync"
	"time"
)

// keptDetailsWindow is how long a read of a pull request or an issue may be
// called current without asking the forge. It bounds what no delivery reports:
// a reaction, which no event is sent for.
const keptDetailsWindow = time.Minute

// maxKeptDetails bounds the reads remembered, so the store cannot grow with
// every row a person opens. The oldest read goes first.
const maxKeptDetails = 64

// detailsEventNames are the events that say a kept read is out of date. A hook
// lacking one of them leaves changes unheard.
var detailsEventNames = []string{
	"pull_request", "issues", "issue_comment", "milestone",
	"pull_request_review", "pull_request_review_comment", "pull_request_review_thread",
}

type detailsRow struct {
	forge  Forge
	repo   string
	number int
}

// keptRead is the read whose content was saved last for a row: when it began,
// when it was saved and whether the repo's webhooks worked then. The save time
// is what ties it to a body.
type keptRead struct {
	began  time.Time
	readAt time.Time
	hooked bool
}

type detailsRepoKey struct {
	forge Forge
	repo  string
}

// keptDetailsStore is when the last read of each pull request's or issue's
// details began, and when a delivery last touched what those reads show. The
// reads' content is saved elsewhere; this only says whether it can be vouched
// for. In memory only: a restart forgets what was delivered while it was down,
// so it must forget the reads too. The zero value is ready.
type keptDetailsStore struct {
	mu      sync.Mutex
	began   map[detailsRow]keptRead
	touched map[detailsRow]time.Time
	doubted map[detailsRepoKey]time.Time
}

// webhooksWork says the last fetch found the app's own webhook on the repo,
// sending every event that can put a kept read out of date. As in
// webhooksCover, a delivery that once arrived proves nothing about the hook.
func (a *Aggregator) webhooksWork(forge Forge, repo string) bool {
	hooked := slices.ContainsFunc(a.Get().Repos, func(r Repo) bool {
		return r.Forge == forge && r.FullName == repo && r.HasWebhook
	})
	if !hooked {
		return false
	}
	reporter := a.webhookEventsFor(forge)
	if reporter == nil {
		return true
	}
	events, confirmed := reporter.WebhookEvents(repo)
	if !confirmed {
		return false
	}
	if slices.Contains(events, "*") {
		return true
	}

	return !slices.ContainsFunc(detailsEventNames, func(e string) bool { return !slices.Contains(events, e) })
}

// KeepDetails notes that a read of the pull request's or issue's details, which
// began at began, was saved at readAt. A read saved earlier than the one already
// noted is ignored, so concurrent saves leave the later one.
func (a *Aggregator) KeepDetails(forge Forge, repo string, number int, began, readAt time.Time) {
	hooked := a.webhooksWork(forge, repo)
	s := &a.keptDetails
	s.mu.Lock()
	defer s.mu.Unlock()

	if s.began == nil {
		s.began = map[detailsRow]keptRead{}
	}
	row := detailsRow{forge, repo, number}
	if kept, ok := s.began[row]; ok && kept.readAt.After(readAt) {
		return
	}
	s.began[row] = keptRead{began: began, readAt: readAt, hooked: hooked}
	for len(s.began) > maxKeptDetails {
		var oldest detailsRow
		var oldestAt time.Time
		for k, v := range s.began {
			if oldestAt.IsZero() || v.began.Before(oldestAt) {
				oldest, oldestAt = k, v.began
			}
		}
		delete(s.began, oldest)
	}
}

// DetailsCurrent says the saved read of the pull request's or issue's details,
// the one saved at readAt, can be shown as current: it is no more than keptDetailsWindow old, and no
// delivery that changes what it shows arrived for the row, or for its repo with
// no row to name, since the read began. A forge whose comment, review and label
// events don't arrive by webhook is never current, nor is a repo whose webhook
// didn't work when the read was saved or has been seen not to since. A delivery in the same
// instant counts as since, so doubt is false. A read saved at another time than
// the one noted, because a newer read has replaced it, is never current: its
// start isn't known.
func (a *Aggregator) DetailsCurrent(forge Forge, repo string, number int, readAt time.Time) bool {
	if c, _ := CapabilitiesOf(forge); !c.DetailsViaWebhook {
		return false
	}
	works := a.webhooksWork(forge, repo)
	s := &a.keptDetails
	s.mu.Lock()
	defer s.mu.Unlock()

	row := detailsRow{forge, repo, number}
	kept, ok := s.began[row]
	if ok && !works {
		// What the hook missed while it was broken stays missed once repaired.
		kept.hooked = false
		s.began[row] = kept
	}
	if !ok || !kept.hooked || kept.readAt.UnixMicro() != readAt.UnixMicro() {
		return false
	}
	began := kept.began
	if a.now().Sub(began) >= keptDetailsWindow {
		return false
	}
	if at, seen := s.touched[row]; seen && !at.Before(began) {
		return false
	}
	if at, seen := s.doubted[detailsRepoKey{forge, repo}]; seen && !at.Before(began) {
		return false
	}

	return true
}

// RecordDetailsDoubt notes that something arrived for the repo that may have
// changed any of its pull requests or issues and names none of them: a change
// no row can be matched against, or an event nothing classed.
func (a *Aggregator) RecordDetailsDoubt(forge Forge, repo string) {
	s := &a.keptDetails
	s.mu.Lock()
	defer s.mu.Unlock()

	if s.doubted == nil {
		s.doubted = map[detailsRepoKey]time.Time{}
	}
	now := a.now()
	s.doubted[detailsRepoKey{forge, repo}] = now
	s.prune(now)
}

// recordDetailsDelivery notes the facts of a delivery that change what a
// details dialog shows, against the row each names.
func (a *Aggregator) recordDetailsDelivery(c RepoChange) {
	var rows []int
	for _, f := range c.Facts {
		if !changesDetails(f.Kind) {
			continue
		}
		if f.Number == 0 {
			a.RecordDetailsDoubt(c.Forge, c.Repo)

			continue
		}
		rows = append(rows, f.Number)
	}
	if c.Unfiltered || c.Relisted {
		a.RecordDetailsDoubt(c.Forge, c.Repo)
	}
	if len(rows) == 0 {
		return
	}
	s := &a.keptDetails
	s.mu.Lock()
	defer s.mu.Unlock()

	if s.touched == nil {
		s.touched = map[detailsRow]time.Time{}
	}
	now := a.now()
	for _, n := range rows {
		s.touched[detailsRow{c.Forge, c.Repo, n}] = now
	}
	s.prune(now)
}

// prune drops the marks too old to matter: a read within the window began less
// than a window ago, so a mark older than that is never at or after it. The
// caller holds s.mu.
func (s *keptDetailsStore) prune(now time.Time) {
	for k, at := range s.touched {
		if now.Sub(at) >= keptDetailsWindow {
			delete(s.touched, k)
		}
	}
	for k, at := range s.doubted {
		if now.Sub(at) >= keptDetailsWindow {
			delete(s.doubted, k)
		}
	}
}

// changesDetails is whether a fact of this kind can change what a pull request
// or issue dialog shows: its text, state, labels, comments or reviews.
func changesDetails(k FactKind) bool {
	switch k {
	case FactPullRequestChanged, FactPullRequestMerged, FactPullRequestClosed, FactPullRequestReopened,
		FactReview, FactComment,
		FactIssueChanged, FactIssueClosed, FactIssueReopened,
		FactPullRequestLabels, FactIssueLabels, FactPullRequestTitle, FactIssueTitle:
		return true
	default:
		return false
	}
}
