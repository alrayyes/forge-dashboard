package dashboard

import (
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// labelsShownBoard has pull request o/a#1 and issue o/a#7 carrying "old", both
// last updated a minute before thenUnix.
func labelsShownBoard() board {
	b := newBoard()
	updated := time.Unix(thenUnix-60, 0)
	old := []Label{{Name: "old", Color: "111111"}}
	b.snap.PullRequests = []PullRequest{{Forge: ForgeGitHub, Repo: "o/a", Number: 1, Labels: old, UpdatedAt: updated}}
	b.snap.Issues = []Issue{{Forge: ForgeGitHub, Repo: "o/a", Number: 7, Labels: old, UpdatedAt: updated}}

	return b
}

// coloured is a labels statement that also says the colours, as a delivery does.
func coloured(f Fact, labels ...Label) Fact {
	names := make([]string, 0, len(labels))
	for _, l := range labels {
		names = append(names, l.Name)
	}
	f.Labels, f.LabelColours = LabelSet(names...), LabelColours(labels...)

	return f
}

func trustedLabels(b board, f Fact) (board, effects) {
	return apply(b, factArrived{fact: f, seq: 8, trusted: true}, applyNow)
}

func rowLabels(b board) (pr, issue []Label) {
	return b.snap.PullRequests[0].Labels, b.snap.Issues[0].Labels
}

var newLabels = []Label{{Name: "bug", Color: "d73a4a"}, {Name: "ui", Color: "0075ca"}}

func TestApply_AProvenLabelSetIsShownOnItsRow(t *testing.T) {
	before := labelsShownBoard()

	b, eff := trustedLabels(before, coloured(prLabelled(ForgeGitHub, 1, thenUnix), newLabels...))

	pr, issue := rowLabels(b)
	assert.True(t, eff.wrote)
	assert.Equal(t, newLabels, pr)
	assert.Equal(t, []Label{{Name: "old", Color: "111111"}}, issue)
	assert.Equal(t, []Label{{Name: "old", Color: "111111"}}, before.snap.PullRequests[0].Labels, "the board it was applied to is left as it was")

	b, eff = trustedLabels(b, coloured(issueLabelled(7, thenUnix), newLabels[:1]...))

	_, issue = rowLabels(b)
	assert.True(t, eff.wrote)
	assert.Equal(t, newLabels[:1], issue)
}

func TestApply_AnEmptiedLabelSetIsShown(t *testing.T) {
	b, eff := trustedLabels(labelsShownBoard(), coloured(prLabelled(ForgeGitHub, 1, thenUnix)))

	pr, _ := rowLabels(b)
	assert.True(t, eff.wrote)
	assert.Empty(t, pr)
}

func TestApply_ALabelSetIsNotShownWhenItMayBeOldOrIncomplete(t *testing.T) {
	complete := coloured(prLabelled(ForgeGitHub, 1, thenUnix), newLabels...)
	noColours := complete
	noColours.LabelColours = ""
	missing := complete
	missing.LabelColours = LabelColours(newLabels[0])

	for name, f := range map[string]Fact{
		"older than the row": coloured(prLabelled(ForgeGitHub, 1, thenUnix-120), newLabels...),
		"no time":            coloured(prLabelled(ForgeGitHub, 1, 0), newLabels...),
		"another forge":      coloured(prLabelled(ForgeForgejo, 1, thenUnix), newLabels...),
		"no colours":         noColours,
		"a colour missing":   missing,
	} {
		t.Run(name, func(t *testing.T) {
			b, eff := trustedLabels(labelsShownBoard(), f)

			pr, _ := rowLabels(b)
			assert.False(t, eff.wrote)
			assert.Equal(t, []Label{{Name: "old", Color: "111111"}}, pr)
		})
	}
}

func TestApply_AnUnprovenLabelSetIsNotShown(t *testing.T) {
	b, eff := apply(labelsShownBoard(), factArrived{fact: coloured(prLabelled(ForgeGitHub, 1, thenUnix), newLabels...), seq: 8}, applyNow)

	pr, _ := rowLabels(b)
	assert.False(t, eff.wrote)
	assert.Equal(t, []Label{{Name: "old", Color: "111111"}}, pr)
}

func TestApply_AnOlderLabelSetDeliveredLateDoesNotReplaceTheNewer(t *testing.T) {
	b, _ := trustedLabels(labelsShownBoard(), coloured(prLabelled(ForgeGitHub, 1, thenUnix+60), newLabels[:1]...))

	b, eff := trustedLabels(b, coloured(prLabelled(ForgeGitHub, 1, thenUnix), newLabels...))

	pr, _ := rowLabels(b)
	assert.False(t, eff.wrote)
	assert.Equal(t, newLabels[:1], pr)
}

func TestApply_ASecondLabelSetOfTheSameSecondIsNotShown(t *testing.T) {
	b, _ := apply(labelsShownBoard(), factArrived{fact: coloured(prLabelled(ForgeGitHub, 1, thenUnix), newLabels[:1]...), seq: 8}, applyNow)

	b, eff := trustedLabels(b, coloured(prLabelled(ForgeGitHub, 1, thenUnix), newLabels...))

	pr, _ := rowLabels(b)
	assert.False(t, eff.wrote)
	assert.Equal(t, []Label{{Name: "old", Color: "111111"}}, pr)
}

func TestApply_AReadBegunBeforeAShownLabelSetDoesNotTakeItBack(t *testing.T) {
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
			b, _ := trustedLabels(labelsShownBoard(), coloured(prLabelled(ForgeGitHub, 1, thenUnix), newLabels...))
			b, _ = trustedLabels(b, coloured(issueLabelled(7, thenUnix), newLabels...))

			b, _ = apply(b, c, applyNow)

			pr, issue := rowLabels(b)
			assert.Equal(t, newLabels, pr)
			assert.Equal(t, newLabels, issue)
			assert.Empty(t, older.forges[0].result.PullRequests[0].Labels, "what was read is not edited")
		})
	}
}

func TestApply_AReadBegunAfterAShownLabelSetDecides(t *testing.T) {
	b, _ := trustedLabels(labelsShownBoard(), coloured(prLabelled(ForgeGitHub, 1, thenUnix), newLabels...))

	b, _ = apply(b, listing(9, thenUnix-60), applyNow)

	pr, _ := rowLabels(b)
	assert.Empty(t, pr)
}

func TestApply_AShownLabelSetIsForgottenAfterADay(t *testing.T) {
	b, _ := trustedLabels(labelsShownBoard(), coloured(prLabelled(ForgeGitHub, 1, thenUnix), newLabels...))

	b, _ = apply(b, listing(8, thenUnix-60), applyNow.Add(pendingLife))

	pr, _ := rowLabels(b)
	assert.Empty(t, pr)
}

func TestAggregator_ALabelSetIsShownOnceItsKindIsProvenForItsForge(t *testing.T) {
	for name, tc := range map[string]struct {
		count FactComparisonCount
		kind  FactKind
		want  []Label
	}{
		"proven":             {FactComparisonCount{Agreed: trustedAgreements}, FactPullRequestLabels, newLabels},
		"too few":            {FactComparisonCount{Agreed: trustedAgreements - 1}, FactPullRequestLabels, []Label{{Name: "old", Color: "111111"}}},
		"one differed":       {FactComparisonCount{Agreed: trustedAgreements, Differed: 1}, FactPullRequestLabels, []Label{{Name: "old", Color: "111111"}}},
		"only issues proven": {FactComparisonCount{Agreed: trustedAgreements}, FactIssueLabels, []Label{{Name: "old", Color: "111111"}}},
	} {
		t.Run(name, func(t *testing.T) {
			agg := NewAggregator(nil)
			agg.board = labelsShownBoard()
			agg.comparisons.counts = map[comparisonKey]FactComparisonCount{{ForgeGitHub, tc.kind}: tc.count}

			agg.Delivered(RepoChange{
				Forge: ForgeGitHub, Repo: "o/a",
				Facts: []Fact{coloured(prLabelled(ForgeGitHub, 1, thenUnix), newLabels...)},
			})

			require.Len(t, agg.snap.PullRequests, 1)
			assert.Equal(t, tc.want, agg.snap.PullRequests[0].Labels)
		})
	}
}
