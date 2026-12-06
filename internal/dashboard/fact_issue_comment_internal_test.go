package dashboard

import (
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// issueComment is a comment written at thenUnix on issue number of o/a.
func issueComment(forge Forge, number int, at int64) Fact {
	return Fact{Kind: FactComment, Forge: forge, Repo: "o/a", Number: number, At: at}
}

// issueRead is a complete read after the comments, in which GitHub's o/a#7 was
// last updated at updated, as were o/b#7 and the other forge's o/a#7, unless
// edit says otherwise.
func issueRead(seq uint64, updated int64, edit func(*Result)) fullRead {
	when := time.Unix(updated, 0).UTC()

	return fullRead{seq: seq, forges: []forgeRead{{forge: ForgeGitHub, asked: true, result: Result{
		Health: ForgeHealth{Forge: ForgeGitHub, Reachable: true},
		Repos:  []Repo{{Forge: ForgeGitHub, FullName: "o/a"}, {Forge: ForgeGitHub, FullName: "o/b"}},
		PullRequests: []PullRequest{
			{Forge: ForgeGitHub, Repo: "o/a", Number: 1},
		},
		Issues: []Issue{
			{Forge: ForgeGitHub, Repo: "o/a", Number: 7, UpdatedAt: when},
			{Forge: ForgeGitHub, Repo: "o/b", Number: 7, UpdatedAt: time.Unix(updated+3600, 0).UTC()},
		},
	}}, {forge: ForgeForgejo, asked: true, result: Result{
		Health: ForgeHealth{Forge: ForgeForgejo, Reachable: true},
		Repos:  []Repo{{Forge: ForgeForgejo, FullName: "o/a"}},
		Issues: []Issue{{Forge: ForgeForgejo, Repo: "o/a", Number: 7, UpdatedAt: time.Unix(updated+3600, 0).UTC()}},
	}}}}.edited(edit)
}

func (c fullRead) edited(edit func(*Result)) fullRead {
	if edit != nil {
		edit(&c.forges[0].result)
	}

	return c
}

func TestApply_AnIssueCommentIsComparedWithTheIssueUpdateTime(t *testing.T) {
	for name, tc := range map[string]struct {
		updated int64
		differs bool
	}{
		"updated at the comment": {thenUnix, false},
		"updated after it":       {thenUnix + 60, false},
		"updated before it":      {thenUnix - 60, true},
	} {
		t.Run(name, func(t *testing.T) {
			f := issueComment(ForgeGitHub, 7, thenUnix)

			_, eff := apply(conversed(t, f), issueRead(6, tc.updated, nil), applyNow)

			require.Len(t, eff.compared, 1)
			assert.Equal(t, ItemIssueRow, eff.compared[0].Row)
			assert.Equal(t, 7, eff.compared[0].Number)
			assert.Equal(t, tc.differs, eff.compared[0].Differs)
		})
	}
}

func TestApply_AnIssueCommentIsComparedWithItsOwnForgesIssue(t *testing.T) {
	// The other forge's o/a#7 and o/b#7 are updated an hour later, so only the
	// right row can make this one differ.
	got := func(forge Forge) []Comparison {
		_, eff := apply(conversed(t, issueComment(forge, 7, thenUnix)), issueRead(6, thenUnix-60, nil), applyNow)

		return eff.compared
	}

	github := got(ForgeGitHub)
	require.Len(t, github, 1)
	assert.True(t, github[0].Differs)

	forgejo := got(ForgeForgejo)
	require.Len(t, forgejo, 1)
	assert.False(t, forgejo[0].Differs)
	assert.Equal(t, ForgeForgejo, forgejo[0].Fact.Forge)
}

func TestApply_AnIssueCommentIsComparedOnlyWithItsOwnRepository(t *testing.T) {
	read := issueRead(6, thenUnix-60, func(r *Result) {
		r.Issues = []Issue{{Forge: ForgeGitHub, Repo: "o/b", Number: 7, UpdatedAt: time.Unix(thenUnix+60, 0).UTC()}}
	})

	_, eff := apply(conversed(t, issueComment(ForgeGitHub, 7, thenUnix)), read, applyNow)

	assert.Empty(t, eff.compared)
}

func TestApply_AnIssueCommentWithNoUpdateTimeInTheReadComparesWithNothing(t *testing.T) {
	read := issueRead(6, thenUnix, func(r *Result) {
		r.Issues = []Issue{{Forge: ForgeGitHub, Repo: "o/a", Number: 7}}
	})

	_, eff := apply(conversed(t, issueComment(ForgeGitHub, 7, thenUnix)), read, applyNow)

	assert.Empty(t, eff.compared)
}

func TestApply_APullRequestCommentIsStillComparedWithThePullRequestAlone(t *testing.T) {
	read := issueRead(6, thenUnix-60, func(r *Result) {
		r.Issues = append(r.Issues, Issue{Forge: ForgeGitHub, Repo: "o/a", Number: 1, UpdatedAt: time.Unix(thenUnix-60, 0).UTC()})
		when := time.Unix(thenUnix, 0).UTC()
		r.PullRequests[0].LastCommentAt = &when
	})

	_, eff := apply(conversed(t, issueComment(ForgeGitHub, 1, thenUnix)), read, applyNow)

	require.Len(t, eff.compared, 1)
	assert.Equal(t, ItemPullRequest, eff.compared[0].Row)
	assert.False(t, eff.compared[0].Differs)
}

func TestApply_AnIssueReviewIsNeverComparedWithAnIssue(t *testing.T) {
	f := issueComment(ForgeGitHub, 7, thenUnix)
	f.Kind = FactReview

	_, eff := apply(conversed(t, f), issueRead(6, thenUnix-60, nil), applyNow)

	assert.Empty(t, eff.compared)
}

func TestApply_AReadThatBeganBeforeAnIssueCommentDoesNotCompareIt(t *testing.T) {
	b := conversed(t, issueComment(ForgeGitHub, 7, thenUnix))

	got, eff := apply(b, issueRead(5, thenUnix-60, nil), applyNow)

	assert.Empty(t, eff.compared)
	assert.Len(t, got.pending, 1)
}

func TestApply_AnIssueCommentWaitsForAReadThatListedBothIssuesAndPullRequests(t *testing.T) {
	for name, edit := range map[string]func(*Result){
		"issues failed":        func(r *Result) { r.FailedRepos = []FailedRepo{{FullName: "o/a", Issues: true}} },
		"pull requests failed": func(r *Result) { r.FailedRepos = []FailedRepo{{FullName: "o/a", PullRequests: true}} },
		"repository skipped":   func(r *Result) { r.Unchanged = []string{"o/a"} },
	} {
		t.Run(name, func(t *testing.T) {
			got, eff := apply(conversed(t, issueComment(ForgeGitHub, 7, thenUnix)), issueRead(6, thenUnix-60, edit), applyNow)

			assert.Empty(t, eff.compared)
			assert.Len(t, got.pending, 1)
		})
	}
}

func TestApply_AScopedReadComparesAnIssueCommentOnlyWithItsIssues(t *testing.T) {
	scoped := repoRead{
		forge: ForgeGitHub, seq: 6, fullName: "o/a", branchOK: true,
		issues: []Issue{{Forge: ForgeGitHub, Repo: "o/a", Number: 7, UpdatedAt: time.Unix(thenUnix-60, 0).UTC()}},
	}

	got, eff := apply(conversed(t, issueComment(ForgeGitHub, 7, thenUnix)), scoped, applyNow)
	require.Len(t, eff.compared, 1)
	assert.True(t, eff.compared[0].Differs)
	assert.Empty(t, got.pending)

	got, eff = apply(conversed(t, issueComment(ForgeGitHub, 7, thenUnix)), repoRead{forge: ForgeGitHub, seq: 6, fullName: "o/a"}, applyNow)
	assert.Empty(t, eff.compared)
	assert.Len(t, got.pending, 1)
}

// comparedIssueComment is a board on which a comment at thenUnix on o/a#7 has
// been compared.
func comparedIssueComment(t *testing.T) board {
	t.Helper()
	b, eff := apply(conversed(t, issueComment(ForgeGitHub, 7, thenUnix)), issueRead(6, thenUnix, nil), applyNow)
	require.Len(t, eff.compared, 1)
	require.Empty(t, b.pending)

	return b
}

func TestApply_AnIssueCommentDeliveredAgainIsComparedOnce(t *testing.T) {
	for name, tc := range map[string]struct {
		at      int64
		pending bool
	}{
		"the same": {thenUnix, false},
		"an older": {thenUnix - 60, false},
		"a newer":  {thenUnix + 60, true},
		"unstated": {0, false},
	} {
		t.Run(name, func(t *testing.T) {
			b, _ := apply(comparedIssueComment(t), factArrived{fact: issueComment(ForgeGitHub, 7, tc.at), seq: 7}, applyNow.Add(time.Hour))

			assert.Equal(t, tc.pending, len(b.pending) == 1)
		})
	}
}

func TestApply_ACopyOfAComparedIssueCommentADayLaterIsComparedAsNew(t *testing.T) {
	copyOf := factArrived{fact: issueComment(ForgeGitHub, 7, thenUnix), seq: 7}

	b, _ := apply(comparedIssueComment(t), copyOf, applyNow.Add(pendingLife))
	assert.Len(t, b.pending, 1)

	b, _ = apply(comparedIssueComment(t), copyOf, applyNow.Add(pendingLife-time.Second))
	assert.Empty(t, b.pending)
}

func TestApply_AComparedIssueCommentOnlyHoldsBackItsOwnIssue(t *testing.T) {
	for name, f := range map[string]Fact{
		"another number": issueComment(ForgeGitHub, 8, thenUnix),
		"another forge":  issueComment(ForgeForgejo, 7, thenUnix),
		"another repo":   {Kind: FactComment, Forge: ForgeGitHub, Repo: "o/b", Number: 7, At: thenUnix},
	} {
		t.Run(name, func(t *testing.T) {
			b, _ := apply(comparedIssueComment(t), factArrived{fact: f, seq: 7}, applyNow.Add(time.Hour))

			assert.Len(t, b.pending, 1)
		})
	}
}

func TestApply_AComparedPullRequestCommentIsNotRemembered(t *testing.T) {
	b, _ := apply(conversed(t, commented(FactComment, thenUnix)), readWith(func(p *PullRequest) {
		when := time.Unix(thenUnix, 0).UTC()
		p.LastCommentAt = &when
	}), applyNow)

	assert.Empty(t, b.comparedComments)
}

func TestApply_AReviewIsNotHeldBackByAComparedIssueComment(t *testing.T) {
	f := issueComment(ForgeGitHub, 7, thenUnix-60)
	f.Kind = FactReview

	b, _ := apply(comparedIssueComment(t), factArrived{fact: f, seq: 7}, applyNow.Add(time.Hour))

	assert.Len(t, b.pending, 1)
}

func TestPendingFact_CompareIssueCommentMatchesForgeRepoAndNumberExactly(t *testing.T) {
	at := time.Unix(thenUnix, 0).UTC()
	stale := time.Unix(thenUnix-60, 0).UTC()
	issues := []Issue{
		{Forge: ForgeForgejo, Repo: "o/a", Number: 7, UpdatedAt: at},
		{Forge: ForgeGitHub, Repo: "o/b", Number: 7, UpdatedAt: at},
		{Forge: ForgeGitHub, Repo: "o/a", Number: 8, UpdatedAt: at},
		{Forge: ForgeGitHub, Repo: "o/a", Number: 7, UpdatedAt: stale},
	}
	p := pendingFact{fact: issueComment(ForgeGitHub, 7, thenUnix)}

	got := p.compareIssueComment(nil, issues)

	require.Len(t, got, 1)
	assert.True(t, got[0].Differs)
}

func TestPendingFact_CompareIssueCommentLeavesAPullRequestAlone(t *testing.T) {
	issues := []Issue{{Forge: ForgeGitHub, Repo: "o/a", Number: 7, UpdatedAt: time.Unix(thenUnix, 0).UTC()}}
	p := pendingFact{fact: issueComment(ForgeGitHub, 7, thenUnix)}

	assert.Empty(t, p.compareIssueComment([]PullRequest{{Forge: ForgeGitHub, Repo: "o/a", Number: 7}}, issues))
	for name, pr := range map[string]PullRequest{
		"another forge":  {Forge: ForgeForgejo, Repo: "o/a", Number: 7},
		"another repo":   {Forge: ForgeGitHub, Repo: "o/b", Number: 7},
		"another number": {Forge: ForgeGitHub, Repo: "o/a", Number: 8},
	} {
		assert.Len(t, p.compareIssueComment([]PullRequest{pr}, issues), 1, name)
	}
}

func TestApply_AComparedIssueCommentIsKeptOncePerIssue(t *testing.T) {
	var b board
	b.rememberComparedComment(pendingFact{fact: issueComment(ForgeGitHub, 7, thenUnix), at: applyNow}, applyNow)
	b.rememberComparedComment(pendingFact{fact: issueComment(ForgeGitHub, 7, thenUnix+60), at: applyNow}, applyNow)

	require.Len(t, b.comparedComments, 1)
	assert.Equal(t, thenUnix+60, b.comparedComments[0].fact.At)
}

func TestApply_ComparedIssueCommentsAreBoundedAndPruned(t *testing.T) {
	var b board
	for i := range maxComparedFacts + 1 {
		b.rememberComparedComment(pendingFact{fact: issueComment(ForgeGitHub, i+100, thenUnix), at: applyNow}, applyNow)
	}
	assert.Len(t, b.comparedComments, maxComparedFacts)
	assert.Equal(t, 101, b.comparedComments[0].fact.Number)

	b.rememberComparedComment(pendingFact{fact: issueComment(ForgeGitHub, 7, thenUnix), at: applyNow.Add(pendingLife)}, applyNow.Add(pendingLife))
	assert.Len(t, b.comparedComments, 1)
}

func TestApply_AnIssueCommentKeepsOnePerIssueAndTheNewestWins(t *testing.T) {
	b := conversed(t, issueComment(ForgeGitHub, 7, thenUnix), issueComment(ForgeGitHub, 7, thenUnix+60), issueComment(ForgeGitHub, 7, thenUnix+30))

	require.Len(t, b.pending, 1)
	assert.Equal(t, thenUnix+60, b.pending[0].fact.At)
}

func TestAggregator_IssueCommentsAreCountedApartFromPullRequestComments(t *testing.T) {
	agg := NewAggregator(nil)
	issue := Comparison{Fact: issueComment(ForgeGitHub, 7, thenUnix), Row: ItemIssueRow, Number: 7}
	onPull := Comparison{Fact: issueComment(ForgeGitHub, 1, thenUnix), Row: ItemPullRequest, Number: 1}
	differs := issue
	differs.Differs = true
	forgejo := issue
	forgejo.Fact.Forge = ForgeForgejo

	agg.recordComparisons([]Comparison{issue, onPull, differs, forgejo})

	assert.Equal(t, FactComparisonCount{Agreed: 1, Differed: 1}, agg.FactComparisons(ForgeGitHub, factIssueComment))
	assert.Equal(t, FactComparisonCount{Agreed: 1}, agg.FactComparisons(ForgeForgejo, factIssueComment))
	assert.Equal(t, FactComparisonCount{Agreed: 1}, agg.FactComparisons(ForgeGitHub, FactComment))
	assert.Equal(t, FactComparisonCount{}, agg.FactComparisons(ForgeForgejo, FactComment))
}

func TestApply_AnIssueCommentShowsAndChangesNothing(t *testing.T) {
	got, eff := apply(factBoard(), factArrived{fact: issueComment(ForgeGitHub, 7, thenUnix), seq: 5}, applyNow)

	assert.Equal(t, factBoard().snap, got.snap)
	assert.False(t, eff.wrote)
}
