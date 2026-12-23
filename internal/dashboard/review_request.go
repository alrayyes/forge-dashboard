package dashboard

import (
	"context"
	"strings"
	"time"
)

// ReviewRequest is someone newly asked to review a pull request (#8043). It
// names who and where, never the pull request's title: the push service shows
// it on a lock screen.
type ReviewRequest struct {
	At       time.Time
	Forge    Forge
	Repo     string
	Number   int
	Reviewer string
}

// ReviewRequestRecorder is where new review requests are handed. It must not
// block.
type ReviewRequestRecorder interface {
	RecordReviewRequest(ctx context.Context, r ReviewRequest)
}

// WithReviewRequestRecorder makes the aggregator hand r each reviewer a read
// finds newly asked on a pull request. Without it, nothing is recorded.
func WithReviewRequestRecorder(r ReviewRequestRecorder) AggregatorOption {
	return func(a *Aggregator) { a.reviewRequests = r }
}

type prKey struct {
	forge  Forge
	repo   string
	number int
}

// askedOf is who a pull request is waiting on, by lower-cased login. A draft
// waits on no one: its request counts once it is marked ready.
func askedOf(pr PullRequest) map[string]string {
	if pr.Draft {
		return nil
	}
	asked := make(map[string]string, len(pr.RequestedReviewerLogins))
	for _, l := range pr.RequestedReviewerLogins {
		asked[strings.ToLower(l)] = l
	}

	return asked
}

// reviewRequestsBetween is the reviewers after asks that before did not. A
// pull request the board never saw counts only in a repo it already tracked,
// so the first read after a start (every repo new) announces nothing.
func reviewRequestsBetween(before, after Snapshot, at time.Time) []ReviewRequest {
	known := make(map[prKey]PullRequest, len(before.PullRequests))
	for _, pr := range before.PullRequests {
		known[prKey{pr.Forge, pr.Repo, pr.Number}] = pr
	}
	tracked := make(map[repoKey]bool, len(before.Repos))
	for _, r := range before.Repos {
		tracked[repoKey{r.Forge, r.FullName}] = true
	}
	var out []ReviewRequest
	for _, pr := range after.PullRequests {
		prev, seen := known[prKey{pr.Forge, pr.Repo, pr.Number}]
		if !seen && !tracked[repoKey{pr.Forge, pr.Repo}] {
			continue
		}
		was := askedOf(prev)
		for key, login := range askedOf(pr) {
			if _, ok := was[key]; !ok {
				out = append(out, ReviewRequest{At: at, Forge: pr.Forge, Repo: pr.Repo, Number: pr.Number, Reviewer: login})
			}
		}
	}

	return out
}

// noteReviewRequests puts into news the review requests that going from before
// to after made. It runs under a.mu and says nothing: sayBranchStatus does,
// once the lock is released.
func (a *Aggregator) noteReviewRequests(news *branchStatusNews, before, after Snapshot, at time.Time) {
	if a.reviewRequests == nil {
		return
	}
	news.requests = reviewRequestsBetween(before, after, at)
}
