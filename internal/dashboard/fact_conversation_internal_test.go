package dashboard

import (
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

var thenUnix = time.Date(2026, 12, 1, 10, 0, 0, 0, time.UTC).Unix()

func verdict(v ReviewVerdict, at int64) Fact {
	f := fact(FactReview)
	f.Number, f.Verdict, f.At = 1, v, at

	return f
}

func commented(kind FactKind, at int64) Fact {
	f := fact(kind)
	f.Number, f.At = 1, at

	return f
}

// conversed is a board that took each fact after read 5 began.
func conversed(t *testing.T, fs ...Fact) board {
	t.Helper()
	b := factBoard()
	for _, f := range fs {
		b, _ = apply(b, factArrived{fact: f, seq: 5}, applyNow)
	}

	return b
}

// readWith is a complete read after the facts, in which pull request #1 has
// been changed by set.
func readWith(set func(*PullRequest)) change {
	return completeRead(6, func(r *Result) {
		for i := range r.PullRequests {
			if r.PullRequests[i].Repo == "o/a" && r.PullRequests[i].Number == 1 {
				set(&r.PullRequests[i])
			}
		}
	})
}

func TestApply_AReviewOrCommentIsNeverShown(t *testing.T) {
	for _, f := range []Fact{verdict(VerdictApproved, thenUnix), commented(FactComment, thenUnix), commented(FactReview, thenUnix)} {
		got, eff := apply(factBoard(), factArrived{fact: f, seq: 5}, applyNow)

		assert.Equal(t, factBoard().snap, got.snap)
		assert.False(t, eff.wrote)
		assert.Equal(t, []Item{pr(1)}, eff.fetch[:1])
	}
}

func TestApply_AReviewVerdictIsComparedWithALaterCompleteRead(t *testing.T) {
	approved := func(n int) func(*PullRequest) {
		return func(p *PullRequest) { p.Review = &ReviewState{Decision: ReviewApproved, Approvals: n} }
	}
	for name, tc := range map[string]struct {
		fact Fact
		set  func(*PullRequest)
		want []Comparison
	}{
		"approved and read approved": {
			verdict(VerdictApproved, thenUnix), approved(1),
			[]Comparison{{Fact: verdict(VerdictApproved, thenUnix), Row: ItemPullRequest, Number: 1, Stated: "approved", Read: "approved"}},
		},
		"approved and read with none": {
			verdict(VerdictApproved, thenUnix), func(p *PullRequest) { p.Review = &ReviewState{Decision: ReviewRequired} },
			[]Comparison{{Fact: verdict(VerdictApproved, thenUnix), Row: ItemPullRequest, Number: 1, Stated: "approved", Read: "review_required", Differs: true}},
		},
		"changes requested and read so": {
			verdict(VerdictChangesRequested, thenUnix), func(p *PullRequest) { p.Review = &ReviewState{Decision: ReviewChangesRequested} },
			[]Comparison{{Fact: verdict(VerdictChangesRequested, thenUnix), Row: ItemPullRequest, Number: 1, Stated: "changesRequested", Read: "changes_requested"}},
		},
		"changes requested and read approved": {
			verdict(VerdictChangesRequested, thenUnix), approved(1),
			[]Comparison{{Fact: verdict(VerdictChangesRequested, thenUnix), Row: ItemPullRequest, Number: 1, Stated: "changesRequested", Read: "approved", Differs: true}},
		},
		"a read that can't report review state": {verdict(VerdictApproved, thenUnix), func(p *PullRequest) { p.Review = nil }, nil},
	} {
		t.Run(name, func(t *testing.T) {
			got, eff := apply(conversed(t, tc.fact), readWith(tc.set), applyNow)

			assert.Equal(t, tc.want, eff.compared)
			assert.Empty(t, got.pending, "a fact is compared once")
		})
	}
}

func TestApply_ACommentIsComparedWithTheNewestCommentRead(t *testing.T) {
	at := func(s int64) func(*PullRequest) {
		return func(p *PullRequest) { when := time.Unix(s, 0).UTC(); p.LastCommentAt = &when }
	}
	for name, tc := range map[string]struct {
		set     func(*PullRequest)
		differs bool
		compare bool
	}{
		"read as new":        {at(thenUnix), false, true},
		"read as newer":      {at(thenUnix + 60), false, true},
		"read as older":      {at(thenUnix - 60), true, true},
		"read with no times": {func(p *PullRequest) { p.LastCommentAt = nil }, false, false},
	} {
		for _, kind := range []FactKind{FactComment, FactReview} {
			t.Run(name+" "+string(kind), func(t *testing.T) {
				_, eff := apply(conversed(t, commented(kind, thenUnix)), readWith(tc.set), applyNow)

				if !tc.compare {
					assert.Empty(t, eff.compared)

					return
				}
				require.Len(t, eff.compared, 1)
				assert.Equal(t, tc.differs, eff.compared[0].Differs)
				assert.Equal(t, 1, eff.compared[0].Number)
			})
		}
	}
}

func TestApply_AFactThatStatesNothingIsNotRemembered(t *testing.T) {
	for name, f := range map[string]Fact{
		"a review with no verdict or time": commented(FactReview, 0),
		"a comment with no time":           commented(FactComment, 0),
	} {
		t.Run(name, func(t *testing.T) {
			assert.Empty(t, conversed(t, f).pending)
		})
	}
}

func TestApply_ACommentOnAnIssueComparesWithNothing(t *testing.T) {
	f := Fact{Kind: FactComment, Forge: ForgeGitHub, Repo: "o/a", Number: 7, At: thenUnix}

	_, eff := apply(conversed(t, f), readWith(func(*PullRequest) {}), applyNow)

	assert.Empty(t, eff.compared)
}

// Whatever order and however often a forge delivers, the board and what it
// waits to compare are those of one in-order delivery.
func TestApply_ConversationFactsGiveTheSameBoardInAnyOrder(t *testing.T) {
	older := verdict(VerdictChangesRequested, thenUnix)
	newer := verdict(VerdictApproved, thenUnix+30)
	c1, c2 := commented(FactComment, thenUnix), commented(FactComment, thenUnix+30)
	want := conversed(t, older, newer, c1, c2)

	for name, order := range map[string][]Fact{
		"reversed":      {c2, c1, newer, older},
		"repeated":      {older, older, newer, c1, newer, c2, c2, c1},
		"interleaved":   {newer, c1, older, c2},
		"newest first":  {c2, newer, older, c1},
		"all but twice": {newer, older, newer, c2, c1, c2},
	} {
		t.Run(name, func(t *testing.T) {
			got := conversed(t, order...)

			assert.Equal(t, want.snap, got.snap)
			assert.ElementsMatch(t, factsOf(want.pending), factsOf(got.pending))
			assert.Len(t, got.pending, 2)
		})
	}
}

func factsOf(p []pendingFact) []Fact {
	out := make([]Fact, len(p))
	for i, x := range p {
		out[i] = x.fact
	}

	return out
}
