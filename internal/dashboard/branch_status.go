package dashboard

import (
	"context"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/apistats"
)

// Where a read of a default branch came from, as the server event log says it.
const (
	// BranchSourceWebhook is the scoped refresh a delivery asks for.
	BranchSourceWebhook = "webhook"
	// BranchSourcePoll is the CI poll's read of a running branch.
	BranchSourcePoll = "poll"
	// BranchSourceRefresh is any other read: a full refresh, or one a person
	// asked for.
	BranchSourceRefresh = "refresh"
)

// BranchStatusChange is a default branch whose rolled-up status a read moved
// (#7919). It names the statuses and the source, never a check's output.
type BranchStatusChange struct {
	At       time.Time
	Forge    Forge
	Repo     string
	Branch   string
	From, To MainBranchStatus
	Source   string
	// Review marks a change to awaiting approval for a deployment review.
	Review bool
}

// BranchStatusDiscard is a read of a default branch the board dropped because a
// read that began after it had already been written. At is when the dropped
// read landed, and KeptAt when the one that stayed did.
type BranchStatusDiscard struct {
	At         time.Time
	Forge      Forge
	Repo       string
	Branch     string
	Source     string
	KeptSource string
	KeptAt     time.Time
}

// BranchStatusRecorder is where a branch's status changes are handed. It must
// not block.
type BranchStatusRecorder interface {
	RecordBranchStatusChange(ctx context.Context, c BranchStatusChange)
	RecordBranchStatusDiscard(ctx context.Context, d BranchStatusDiscard)
}

// WithBranchStatusRecorder makes the aggregator hand r each change a read makes
// to a default branch's status, and each read of one it drops as too old.
// Without it, nothing is recorded.
func WithBranchStatusRecorder(r BranchStatusRecorder) AggregatorOption {
	return func(a *Aggregator) { a.branchStatus.to = r }
}

// branchOutcome is what a read did to one repo's default branch row: wrote it,
// or was dropped because a newer read had written it.
type branchOutcome struct {
	key       repoKey
	discarded bool
}

type branchKept struct {
	source string
	at     time.Time
}

// branchNotes remembers which source last wrote each default branch row.
type branchNotes struct {
	// to is nil without WithBranchStatusRecorder.
	to   BranchStatusRecorder
	kept map[repoKey]branchKept
}

// branchSourceOf names the source of a read from why it was made.
func branchSourceOf(ctx context.Context) string {
	switch apistats.KindFrom(ctx) {
	case apistats.KindScopedWebhook:
		return BranchSourceWebhook
	case apistats.KindCIPoll:
		return BranchSourcePoll
	default:
		return BranchSourceRefresh
	}
}

// branchStatusNews is what a merge told the recorder, gathered under the
// aggregator's lock and handed over after it.
type branchStatusNews struct {
	changes  []BranchStatusChange
	discards []BranchStatusDiscard
	requests []ReviewRequest
	alerts   []SecurityAlert
}

// noteBranchOutcomes works out, under a.mu, what the log should hear of a read
// that left before and after as the board's rows. A row first seen has no
// earlier status, so it says nothing.
func (a *Aggregator) noteBranchOutcomes(ctx context.Context, before, after []MainBranch, outcomes []branchOutcome, at time.Time) branchStatusNews {
	var news branchStatusNews
	if a.branchStatus.to == nil || len(outcomes) == 0 {
		return news
	}
	source := branchSourceOf(ctx)
	if a.branchStatus.kept == nil {
		a.branchStatus.kept = map[repoKey]branchKept{}
	}
	for _, o := range outcomes {
		now, was := mainRowOf(after, o.key), mainRowOf(before, o.key)
		if o.discarded {
			news.discards = append(news.discards, discardOf(o.key, now, a.branchStatus.kept[o.key], source, at))

			continue
		}
		a.branchStatus.kept[o.key] = branchKept{source: source, at: at}
		if now != nil && was != nil && now.Status != was.Status {
			news.changes = append(news.changes, BranchStatusChange{
				At: at, Forge: o.key.forge, Repo: o.key.repo, Branch: now.Branch, From: was.Status, To: now.Status, Source: source,
				Review: now.AwaitingReview,
			})
		}
	}

	return news
}

// branchOutcomes is one outcome for key when the read carried its default
// branch, else none.
func branchOutcomes(read bool, key repoKey, discarded bool) []branchOutcome {
	if !read {
		return nil
	}

	return []branchOutcome{{key: key, discarded: discarded}}
}

// mainRowOf is k's row of rows, or nil.
func mainRowOf(rows []MainBranch, k repoKey) *MainBranch {
	for i := range rows {
		if rows[i].Forge == k.forge && rows[i].FullName == k.repo {
			return &rows[i]
		}
	}

	return nil
}

func discardOf(k repoKey, now *MainBranch, kept branchKept, source string, at time.Time) BranchStatusDiscard {
	d := BranchStatusDiscard{At: at, Forge: k.forge, Repo: k.repo, Source: source, KeptSource: kept.source, KeptAt: kept.at}
	if now != nil {
		d.Branch = now.Branch
	}

	return d
}

// noteRecorders puts into news what going from before to after tells the
// recorders other than the branch status one. It runs under a.mu.
func (a *Aggregator) noteRecorders(news *branchStatusNews, before, after Snapshot, at time.Time) {
	a.noteReviewRequests(news, before, after, at)
	a.noteSecurityAlerts(news, before, after, at)
}

func (a *Aggregator) sayBranchStatus(ctx context.Context, news branchStatusNews) {
	for _, c := range news.changes {
		a.branchStatus.to.RecordBranchStatusChange(ctx, c)
	}
	for _, d := range news.discards {
		a.branchStatus.to.RecordBranchStatusDiscard(ctx, d)
	}
	for _, r := range news.requests {
		a.reviewRequests.RecordReviewRequest(ctx, r)
	}
	for _, s := range news.alerts {
		a.securityAlerts.RecordSecurityAlert(ctx, s)
	}
}
