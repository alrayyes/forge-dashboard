package dashboard

import (
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
)

// trustedComment applies a comment the record proves, which arrived after read 8
// began.
func trustedComment(b board, f Fact) (board, effects) {
	return apply(b, factArrived{fact: f, seq: 8, trusted: true}, applyNow)
}

// commentedAt is the newest comment time of pull request o/a#1, 0 for none.
func commentedAt(b board) int64 {
	for _, pr := range b.snap.PullRequests {
		if pr.Repo == "o/a" && pr.Number == 1 && pr.LastCommentAt != nil {
			return pr.LastCommentAt.Unix()
		}
	}

	return 0
}

func boardCommentedAt(unix int64) board {
	b := factBoard()
	at := time.Unix(unix, 0).UTC()
	b.snap.PullRequests[0].LastCommentAt = &at

	return b
}

func TestApply_AProvenCommentDatesItsPullRequest(t *testing.T) {
	for name, before := range map[string]board{"no comment yet": factBoard(), "an older comment": boardCommentedAt(thenUnix - 60)} {
		t.Run(name, func(t *testing.T) {
			was := commentedAt(before)

			b, eff := trustedComment(before, commented(FactComment, thenUnix))

			assert.True(t, eff.wrote)
			assert.Equal(t, thenUnix, commentedAt(b))
			assert.Equal(t, was, commentedAt(before), "the board it was applied to is left as it was")
			assert.Equal(t, []Item{pr(1)}, eff.fetch[:1], "what the delivery doesn't state is still fetched")
		})
	}
}

func TestApply_ACommentThatSaysNothingNewIsNotShown(t *testing.T) {
	forgejo := commented(FactComment, thenUnix)
	forgejo.Forge = ForgeForgejo
	for name, f := range map[string]Fact{
		"older than the row": commented(FactComment, thenUnix-120),
		"no time":            commented(FactComment, 0),
		"another forge":      forgejo,
		"a review comment":   commented(FactReview, thenUnix),
	} {
		t.Run(name, func(t *testing.T) {
			b, eff := trustedComment(boardCommentedAt(thenUnix-60), f)

			assert.False(t, eff.wrote)
			assert.Equal(t, thenUnix-60, commentedAt(b))
		})
	}
}

// commentListing is a complete read of o/a#1, numbered seq, with no comment.
func commentListing(seq uint64) change {
	return completeRead(seq, func(*Result) {})
}

func TestApply_AReadBegunBeforeAShownCommentKeepsIt(t *testing.T) {
	b, _ := trustedComment(factBoard(), commented(FactComment, thenUnix))

	b, _ = apply(b, commentListing(8), applyNow)

	assert.Equal(t, thenUnix, commentedAt(b))

	b, _ = apply(b, commentListing(9), applyNow)

	assert.Zero(t, commentedAt(b), "a later read decides, as after a deleted comment")
}

func TestReport_ACommentIsShownOnlyOnceProven(t *testing.T) {
	for name, tc := range map[string]struct {
		count FactComparisonCount
		want  int64
	}{
		"proven":     {FactComparisonCount{Agreed: trustedAgreements}, thenUnix},
		"not enough": {FactComparisonCount{Agreed: trustedAgreements - 1}, 0},
		"differed":   {FactComparisonCount{Agreed: trustedAgreements, Differed: 1}, 0},
	} {
		t.Run(name, func(t *testing.T) {
			agg := NewAggregator(nil)
			agg.board = factBoard()
			agg.comparisons.counts = map[comparisonKey]FactComparisonCount{{ForgeGitHub, FactComment}: tc.count}

			agg.Report(commented(FactComment, thenUnix))

			assert.Equal(t, tc.want, commentedAt(agg.board))
		})
	}
}
