package dashboard

// A delivery that closes or reopens an issue states whether the forge lists it
// as open, which is what a pull request's state states of the pull request. It
// is remembered the same way (fact_pull_request_state.go) and compared with the
// next complete read of its repository that began after it, shown nowhere. A
// closed issue should be absent from the read, a reopened one present. A deleted
// or transferred issue is reported closed by the adapter: it too is no longer
// listed. Taking the row off the board is the separate settle path.

// statesIssue reports whether f says an issue is open or not.
func (f Fact) statesIssue() bool {
	switch f.Kind {
	case FactIssueClosed, FactIssueReopened:
		return f.Number > 0
	default:
		return false
	}
}

// statesSubject reports whether f says a pull request or an issue is open or
// not.
func (f Fact) statesSubject() bool { return f.statesPullRequest() || f.statesIssue() }

// compareIssueState sets the stated state against whether a read lists the
// issue.
func (p pendingFact) compareIssueState(issues []Issue) []Comparison {
	f := p.fact
	listed := false
	for _, i := range issues {
		if i.Forge == f.Forge && i.Repo == f.Repo && i.Number == f.Number {
			listed = true
		}
	}
	stated, read := "closed", "closed"
	if f.Kind == FactIssueReopened {
		stated = "open"
	}
	if listed {
		read = "open"
	}

	return []Comparison{{Fact: f, Row: ItemIssueRow, Number: f.Number, Stated: stated, Read: read, Differs: stated != read}}
}
