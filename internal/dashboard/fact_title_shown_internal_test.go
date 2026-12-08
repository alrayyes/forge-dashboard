package dashboard

import (
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// titleShownBoard has pull request o/a#1 and issue o/a#7 titled "old", both last
// updated a minute before thenUnix.
func titleShownBoard() board {
	b := newBoard()
	updated := time.Unix(thenUnix-60, 0)
	b.snap.PullRequests = []PullRequest{{Forge: ForgeGitHub, Repo: "o/a", Number: 1, Title: "old", UpdatedAt: updated}}
	b.snap.Issues = []Issue{{Forge: ForgeGitHub, Repo: "o/a", Number: 7, Title: "old", UpdatedAt: updated}}

	return b
}

func trustedTitle(b board, f Fact) (board, effects) {
	return apply(b, factArrived{fact: f, seq: 8, trusted: true}, applyNow)
}

func rowTitles(b board) (pr, issue string) {
	return b.snap.PullRequests[0].Title, b.snap.Issues[0].Title
}

func TestApply_AProvenTitleIsShownOnItsRow(t *testing.T) {
	before := titleShownBoard()

	b, eff := trustedTitle(before, prTitled(ForgeGitHub, 1, "new", thenUnix))

	pr, issue := rowTitles(b)
	assert.True(t, eff.wrote)
	assert.Equal(t, "new", pr)
	assert.Equal(t, "old", issue)
	assert.Equal(t, "old", before.snap.PullRequests[0].Title, "the board it was applied to is left as it was")

	b, eff = trustedTitle(b, issueTitled(7, "newer", thenUnix))

	_, issue = rowTitles(b)
	assert.True(t, eff.wrote)
	assert.Equal(t, "newer", issue)
}

func TestApply_ATitleIsNotShownWhenItMayBeOld(t *testing.T) {
	for name, f := range map[string]Fact{
		"older than the row": prTitled(ForgeGitHub, 1, "new", thenUnix-120),
		"no time":            prTitled(ForgeGitHub, 1, "new", 0),
		"another forge":      prTitled(ForgeForgejo, 1, "new", thenUnix),
	} {
		t.Run(name, func(t *testing.T) {
			b, eff := trustedTitle(titleShownBoard(), f)

			pr, _ := rowTitles(b)
			assert.False(t, eff.wrote)
			assert.Equal(t, "old", pr)
		})
	}
}

func TestApply_AnOlderTitleDeliveredLateDoesNotReplaceTheNewer(t *testing.T) {
	b, _ := trustedTitle(titleShownBoard(), prTitled(ForgeGitHub, 1, "second", thenUnix+60))

	b, eff := trustedTitle(b, prTitled(ForgeGitHub, 1, "first", thenUnix))

	pr, _ := rowTitles(b)
	assert.False(t, eff.wrote)
	assert.Equal(t, "second", pr)
}

func TestApply_ARedeliveredTitleAlreadyComparedIsNotShown(t *testing.T) {
	b := titleShownBoard()
	b.rememberComparedTitle(pendingFact{fact: prTitled(ForgeGitHub, 1, "new", thenUnix), at: applyNow}, applyNow)

	b, eff := trustedTitle(b, prTitled(ForgeGitHub, 1, "new", thenUnix))

	pr, _ := rowTitles(b)
	assert.False(t, eff.wrote)
	assert.Equal(t, "old", pr)
}

// listing is a complete read of o/a numbered seq, with both rows titled "read"
// and last updated at the given time.
func listing(seq uint64, updated int64) fullRead {
	at := time.Unix(updated, 0)

	return fullRead{seq: seq, forges: []forgeRead{{forge: ForgeGitHub, asked: true, result: Result{
		Health:       ForgeHealth{Forge: ForgeGitHub, Reachable: true},
		Repos:        []Repo{{Forge: ForgeGitHub, FullName: "o/a"}},
		PullRequests: []PullRequest{{Forge: ForgeGitHub, Repo: "o/a", Number: 1, Title: "read", UpdatedAt: at}},
		Issues:       []Issue{{Forge: ForgeGitHub, Repo: "o/a", Number: 7, Title: "read", UpdatedAt: at}},
	}}}}
}

func TestApply_AReadBegunBeforeAShownTitleDoesNotTakeItBack(t *testing.T) {
	older := listing(8, thenUnix-60)
	for name, c := range map[string]change{
		"full": older,
		"late": lateRead{seq: 8, read: older.forges[0]},
		"scoped": repoRead{
			forge: ForgeGitHub, seq: 8, fullName: "o/a", branchOK: true,
			pullRequests: older.forges[0].result.PullRequests, issues: older.forges[0].result.Issues,
		},
		"poll": pollRead{forge: ForgeGitHub, seq: 8, result: PendingResult{Pulls: older.forges[0].result.PullRequests}},
	} {
		t.Run(name, func(t *testing.T) {
			b, _ := trustedTitle(titleShownBoard(), prTitled(ForgeGitHub, 1, "new", thenUnix))
			b, _ = trustedTitle(b, issueTitled(7, "new", thenUnix))

			b, _ = apply(b, c, applyNow)

			pr, issue := rowTitles(b)
			assert.Equal(t, "new", pr)
			assert.Equal(t, "new", issue)
			assert.Equal(t, "read", older.forges[0].result.PullRequests[0].Title, "what was read is not edited")
		})
	}
}

func TestApply_AReadBegunAfterAShownTitleDecides(t *testing.T) {
	b, _ := trustedTitle(titleShownBoard(), prTitled(ForgeGitHub, 1, "new", thenUnix))

	b, _ = apply(b, listing(9, thenUnix-60), applyNow)

	pr, _ := rowTitles(b)
	assert.Equal(t, "read", pr)
}

func TestApply_AnOlderReadThatSawALaterEditKeepsItsTitle(t *testing.T) {
	b, _ := trustedTitle(titleShownBoard(), prTitled(ForgeGitHub, 1, "new", thenUnix))

	b, _ = apply(b, listing(8, thenUnix+60), applyNow)

	pr, _ := rowTitles(b)
	assert.Equal(t, "read", pr)
}

func TestApply_AShownTitleIsForgottenAfterADay(t *testing.T) {
	b, _ := trustedTitle(titleShownBoard(), prTitled(ForgeGitHub, 1, "new", thenUnix))

	b, _ = apply(b, listing(8, thenUnix-60), applyNow.Add(pendingLife))

	pr, _ := rowTitles(b)
	assert.Equal(t, "read", pr)
}

func TestAggregator_ATitleIsShownOnceItsKindIsProvenForItsForge(t *testing.T) {
	for name, tc := range map[string]struct {
		count FactComparisonCount
		kind  FactKind
		want  string
	}{
		"proven":             {FactComparisonCount{Agreed: trustedAgreements}, FactPullRequestTitle, "new"},
		"too few":            {FactComparisonCount{Agreed: trustedAgreements - 1}, FactPullRequestTitle, "old"},
		"one differed":       {FactComparisonCount{Agreed: trustedAgreements, Differed: 1}, FactPullRequestTitle, "old"},
		"only issues proven": {FactComparisonCount{Agreed: trustedAgreements}, FactIssueTitle, "old"},
	} {
		t.Run(name, func(t *testing.T) {
			agg := NewAggregator(nil)
			agg.board = titleShownBoard()
			agg.comparisons.counts = map[comparisonKey]FactComparisonCount{{ForgeGitHub, tc.kind}: tc.count}

			agg.Delivered(RepoChange{Forge: ForgeGitHub, Repo: "o/a", Facts: []Fact{prTitled(ForgeGitHub, 1, "new", thenUnix)}})

			require.Len(t, agg.snap.PullRequests, 1)
			assert.Equal(t, tc.want, agg.snap.PullRequests[0].Title)
		})
	}
}

func TestApply_ATitleOlderThanOneStillToBeComparedIsNotShown(t *testing.T) {
	b, _ := apply(titleShownBoard(), factArrived{fact: prTitled(ForgeGitHub, 1, "second", thenUnix+60), seq: 8}, applyNow)

	b, eff := trustedTitle(b, prTitled(ForgeGitHub, 1, "first", thenUnix))

	pr, _ := rowTitles(b)
	assert.False(t, eff.wrote)
	assert.Equal(t, "old", pr)
}

func TestApply_ASecondTitleOfTheSameSecondIsNotShown(t *testing.T) {
	b, _ := apply(titleShownBoard(), factArrived{fact: prTitled(ForgeGitHub, 1, "one", thenUnix), seq: 8}, applyNow)

	for _, title := range []string{"other", "other", "one"} {
		var eff effects
		b, eff = trustedTitle(b, prTitled(ForgeGitHub, 1, title, thenUnix))

		pr, _ := rowTitles(b)
		assert.False(t, eff.wrote, title)
		assert.Equal(t, "old", pr, title)
	}
}

func TestApply_AShownTitleWithARivalOfTheSameSecondIsNotHeldAgainstReads(t *testing.T) {
	for name, trusted := range map[string]bool{"trusted": true, "no longer trusted": false} {
		t.Run(name, func(t *testing.T) {
			b, _ := trustedTitle(titleShownBoard(), prTitled(ForgeGitHub, 1, "one", thenUnix))
			b, _ = apply(b, factArrived{fact: prTitled(ForgeGitHub, 1, "other", thenUnix), seq: 8, trusted: trusted}, applyNow)

			b, _ = apply(b, listing(8, thenUnix-60), applyNow)

			pr, _ := rowTitles(b)
			assert.Equal(t, "read", pr)
		})
	}
}
