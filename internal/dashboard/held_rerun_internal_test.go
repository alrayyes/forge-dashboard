package dashboard

import (
	"testing"

	"github.com/stretchr/testify/assert"
)

const (
	heldRerunHead = "abc1234"
	heldRerunRepo = "o/a"
)

// heldRerunAggregator has one failing pull request and deliveries already
// proven, with the facts given held for its head.
func heldRerunAggregator(forge Forge, facts ...CheckFact) *Aggregator {
	agg := NewAggregator([]Source{})
	agg.snap.PullRequests = []PullRequest{{Forge: forge, Repo: heldRerunRepo, Number: 1, HeadSHA: heldRerunHead, CI: CIFailure}}
	agg.comparisons.counts = map[comparisonKey]FactComparisonCount{{forge, FactCheck}: {Agreed: trustedAgreements}}
	agg.RecordCheckFacts(facts)

	return agg
}

func failedJobFact() CheckFact {
	return CheckFact{
		Forge: ForgeGitHub, Repo: heldRerunRepo, Commit: heldRerunHead, Source: "workflow", Name: "test",
		RunID: 11, Attempt: 1, JobID: 21, Status: CheckStatusCompleted, Conclusion: "failure",
	}
}

func TestHeldFailedJob(t *testing.T) {
	t.Parallel()

	with := func(change func(*CheckFact)) CheckFact {
		f := failedJobFact()
		change(&f)

		return f
	}
	tests := map[string]struct {
		facts []CheckFact
		setup func(*Aggregator)
		want  bool
	}{
		"a failed job of the head": {facts: []CheckFact{failedJobFact()}, want: true},
		"a timed out job":          {facts: []CheckFact{with(func(f *CheckFact) { f.Conclusion = "timed_out" })}, want: true},
		"nothing held":             {},
		"a passed job":             {facts: []CheckFact{with(func(f *CheckFact) { f.Conclusion = "success" })}},
		"another app's check":      {facts: []CheckFact{with(func(f *CheckFact) { f.RunID, f.JobID, f.CheckID = 0, 0, 31 })}},
		"an earlier commit":        {facts: []CheckFact{with(func(f *CheckFact) { f.Commit = "0000000" })}},
		"the run going again": {facts: []CheckFact{failedJobFact(), with(func(f *CheckFact) {
			f.Name, f.Attempt, f.Status, f.Conclusion = "other", 2, CheckStatusQueued, ""
		})}},
		"a later attempt of the run delivered": {
			facts: []CheckFact{failedJobFact()},
			setup: func(a *Aggregator) {
				a.runLedger.record(RunFact{
					Forge: ForgeGitHub, Repo: heldRerunRepo, Commit: heldRerunHead, RunID: 11, Attempt: 2, Status: CheckStatusQueued,
				}, a.now())
			},
		},
		"deliveries not proven": {
			facts: []CheckFact{failedJobFact()},
			setup: func(a *Aggregator) { a.comparisons.counts = nil },
		},
		"a row being rechecked": {
			facts: []CheckFact{failedJobFact()},
			setup: func(a *Aggregator) { a.snap.PullRequests[0].Rechecking = true },
		},
		"a row no longer failing": {
			facts: []CheckFact{failedJobFact()},
			setup: func(a *Aggregator) { a.snap.PullRequests[0].CI = CIPending },
		},
	}

	for name, tc := range tests {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			agg := heldRerunAggregator(ForgeGitHub, tc.facts...)
			if tc.setup != nil {
				tc.setup(agg)
			}

			assert.Equal(t, tc.want, agg.HeldFailedJob(ForgeGitHub, heldRerunRepo, 1))
		})
	}
}
