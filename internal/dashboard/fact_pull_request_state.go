package dashboard

import (
	"slices"
	"time"
)

// A delivery that closes, merges or reopens a pull request states whether the
// forge lists it as open. That is remembered and compared with the next complete
// read of its repository that began after it, as a push is. The comparison
// shows and changes nothing; the row is taken off or let back by the settle
// path, which is separate, and the delivery still has the repository fetched.
// A closed or merged pull request should be absent from the read, a reopened
// one present.

// statesPullRequest reports whether f says a pull request is open or not.
func (f Fact) statesPullRequest() bool {
	switch f.Kind {
	case FactPullRequestClosed, FactPullRequestMerged, FactPullRequestReopened:
		return f.Number > 0
	default:
		return false
	}
}

// reportState hands a delivery's state to the board to be compared later.
func (a *Aggregator) reportState(f Fact) {
	a.mu.Lock()
	defer a.mu.Unlock()
	a.board, _ = apply(a.board, factArrived{fact: f, seq: a.currentSeq(), noteOnly: true}, time.Now())
}

// sameStateAs says whether f and o state the same of one pull request or issue:
// open, or not open. A close and a merge both say it is no longer listed.
func (f Fact) sameStateAs(o Fact) bool {
	return f.statesOpen() == o.statesOpen()
}

// statesOpen says whether f, a state, says its subject is open again.
func (f Fact) statesOpen() bool {
	return f.Kind == FactPullRequestReopened || f.Kind == FactIssueReopened
}

// sameSubject says whether f and o state something of the same pull request,
// or of the same issue: one number can name both on a forge that numbers them
// apart, and a state of one says nothing of the other.
func (f Fact) sameSubject(o Fact) bool {
	return o.statesSubject() && f.statesPullRequest() == o.statesPullRequest() &&
		o.Forge == f.Forge && o.Repo == f.Repo && o.Number == f.Number
}

// Forges deliver at least once, so a state that was compared may arrive again.
// The state compared last for each pull request is kept for a day, and an
// arrival that says the same is dropped. The limit: these facts carry no time,
// so the order of deliveries can't be told. The newest arrival is taken as the
// newest state, and a copy of an older state arriving after a newer one was
// compared is compared as new.

// rememberComparedState keeps p, the newest per pull request, and forgets what
// has expired.
func (b *board) rememberComparedState(p pendingFact, at time.Time) {
	room := b.comparedRoom(p.fact)
	kept := slices.DeleteFunc(slices.Clone(*room), func(o pendingFact) bool {
		return at.Sub(o.at) >= pendingLife || p.fact.sameSubject(o.fact)
	})
	if len(kept) >= maxComparedFacts {
		kept = kept[len(kept)-maxComparedFacts+1:]
	}
	*room = slices.Concat(kept, []pendingFact{p})
}

// comparedRoom is the list of compared states f belongs in: pull requests and
// issues each have one.
func (b *board) comparedRoom(f Fact) *[]pendingFact {
	if f.statesIssue() {
		return &b.comparedIssueStates
	}

	return &b.comparedStates
}

// alreadyComparedState says whether f states what was compared last for its
// pull request.
func (b *board) alreadyComparedState(f Fact, at time.Time) bool {
	return slices.ContainsFunc(*b.comparedRoom(f), func(o pendingFact) bool {
		return at.Sub(o.at) < pendingLife && f.sameSubject(o.fact) && f.sameStateAs(o.fact)
	})
}

// supersedesPending says whether a state waiting for a read says something
// other than f about the same pull request. Such a state is newer than the one
// compared last, so f is a new state and not a copy of the compared one.
func (b *board) supersedesPending(f Fact) bool {
	return slices.ContainsFunc(b.pending, func(p pendingFact) bool {
		return f.sameSubject(p.fact) && !f.sameStateAs(p.fact)
	})
}

// noteState remembers c, one per pull request or issue: the newest arrival
// wins. A state already compared is not remembered again, unless a different
// state of the pull request has arrived since and is still waiting.
func (b *board) noteState(c factArrived, at time.Time) {
	f := c.fact
	if !f.statesSubject() || b.alreadyComparedState(f, at) && !b.supersedesPending(f) {
		return
	}
	b.keepPending(c, at, func(p pendingFact) bool { return f.sameSubject(p.fact) })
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
