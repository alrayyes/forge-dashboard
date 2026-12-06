package dashboard

import "time"

// A delivery that closes, merges or reopens a pull request states whether the
// forge lists it as open. That is remembered and compared with the next complete
// read of its repository that began after it, as a push is, and shown nowhere:
// the delivery still has the repository fetched. A closed or merged pull request
// should be absent from the read, a reopened one present.

// statesPullRequest reports whether f says a pull request is open or not.
func (f Fact) statesPullRequest() bool {
	switch f.Kind {
	case FactPullRequestClosed, FactPullRequestMerged, FactPullRequestReopened:
		return f.Number > 0
	default:
		return false
	}
}

// reportState hands a delivery's state of a pull request to the board to be
// compared with a later read.
func (a *Aggregator) reportState(f Fact) {
	a.mu.Lock()
	defer a.mu.Unlock()
	a.board, _ = apply(a.board, factArrived{fact: f, seq: a.currentSeq(), noteOnly: true}, time.Now())
}

// notePullRequestState remembers c, one per pull request: the newest arrival
// wins.
func (b *board) notePullRequestState(c factArrived, at time.Time) {
	f := c.fact
	if !f.statesPullRequest() {
		return
	}
	b.keepPending(c, at, func(p pendingFact) bool {
		o := p.fact

		return o.statesPullRequest() && o.Forge == f.Forge && o.Repo == f.Repo && o.Number == f.Number
	})
}

// compareState sets the stated state against whether a read lists the pull
// request.
func (p pendingFact) compareState(prs []PullRequest) []Comparison {
	f := p.fact
	listed := false
	for _, pr := range prs {
		if pr.Forge == f.Forge && pr.Repo == f.Repo && pr.Number == f.Number {
			listed = true
		}
	}
	stated, read := "closed", "closed"
	if f.Kind == FactPullRequestReopened {
		stated = "open"
	}
	if listed {
		read = "open"
	}

	return []Comparison{{Fact: f, Row: ItemPullRequest, Number: f.Number, Stated: stated, Read: read, Differs: stated != read}}
}
