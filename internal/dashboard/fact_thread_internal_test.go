package dashboard

import (
	"testing"

	"github.com/stretchr/testify/assert"
)

func threaded(s ThreadState) Fact {
	f := fact(FactReview)
	f.Number, f.Thread = 1, s

	return f
}

func openThreads(n int) func(*PullRequest) {
	return func(p *PullRequest) { p.UnresolvedThreads = &n }
}

func TestApply_AnUnresolvedThreadIsComparedWithTheOpenThreadsRead(t *testing.T) {
	compared := func(read string, differs bool) []Comparison {
		return []Comparison{{Fact: threaded(ThreadUnresolved), Row: ItemPullRequest, Number: 1, Stated: "unresolved", Read: read, Differs: differs}}
	}
	for name, tc := range map[string]struct {
		set  func(*PullRequest)
		want []Comparison
	}{
		"one open":                        {openThreads(1), compared("1", false)},
		"several open":                    {openThreads(3), compared("3", false)},
		"none open":                       {openThreads(0), compared("0", true)},
		"a read that can't count threads": {func(p *PullRequest) { p.UnresolvedThreads = nil }, nil},
	} {
		t.Run(name, func(t *testing.T) {
			got, eff := apply(conversed(t, threaded(ThreadUnresolved)), readWith(tc.set), applyNow)

			assert.Equal(t, tc.want, eff.compared)
			assert.Empty(t, got.pending, "a fact is compared once")
		})
	}
}

// The first one still holds for a read that began between the two.
func TestApply_ASecondUnresolvedThreadKeepsTheFirstOneWaiting(t *testing.T) {
	b, _ := apply(conversed(t, threaded(ThreadUnresolved)), factArrived{fact: threaded(ThreadUnresolved), seq: 6}, applyNow)

	_, eff := apply(b, readWith(openThreads(1)), applyNow)

	assert.Len(t, eff.compared, 1)
}

func TestApply_AResolvedThreadTakesBackTheUnresolvedOneWaiting(t *testing.T) {
	b := conversed(t, threaded(ThreadUnresolved), threaded(ThreadResolved))

	assert.Empty(t, b.pending)
}

func TestApply_AResolvedThreadLeavesEverythingElseWaiting(t *testing.T) {
	other := threaded(ThreadUnresolved)
	other.Number = 2
	elsewhere := threaded(ThreadUnresolved)
	elsewhere.Repo = "o/b"
	forgejo := threaded(ThreadUnresolved)
	forgejo.Forge = ForgeForgejo
	kept := []Fact{other, elsewhere, forgejo, verdict(VerdictApproved, thenUnix), commented(FactReview, thenUnix), commented(FactComment, thenUnix)}

	b := conversed(t, append(kept, threaded(ThreadResolved))...)

	var got []Fact
	for _, p := range b.pending {
		got = append(got, p.fact)
	}
	assert.Equal(t, kept, got)
}

func TestApply_AThreadWaitsBesideTheVerdictAndTheReviewTime(t *testing.T) {
	for name, fs := range map[string][]Fact{
		"thread last":  {verdict(VerdictApproved, thenUnix), commented(FactReview, thenUnix), threaded(ThreadUnresolved)},
		"thread first": {threaded(ThreadUnresolved), verdict(VerdictApproved, thenUnix), commented(FactReview, thenUnix)},
	} {
		t.Run(name, func(t *testing.T) {
			assert.Len(t, conversed(t, fs...).pending, 3)
		})
	}
}

func TestAggregator_AThreadIsCountedApartFromReviews(t *testing.T) {
	a := NewAggregator(nil)
	f := threaded(ThreadUnresolved)

	a.recordComparisons([]Comparison{{Fact: f}, {Fact: f, Differs: true}})

	assert.Equal(t, FactComparisonCount{Agreed: 1, Differed: 1}, a.FactComparisons(f.Forge, factReviewThread))
	assert.Zero(t, a.FactComparisons(f.Forge, FactReview))
	assert.Zero(t, a.FactComparisons(f.Forge, factReviewVerdict))
}
