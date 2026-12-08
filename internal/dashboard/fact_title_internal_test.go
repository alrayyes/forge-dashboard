package dashboard

import (
	"fmt"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// prTitled is a statement that o/a's pull request number is titled title, made
// at the given time.
func prTitled(forge Forge, number int, title string, at int64) Fact {
	return Fact{Kind: FactPullRequestTitle, Forge: forge, Repo: "o/a", Number: number, Title: title, At: at}
}

// issueTitled is the same of an issue.
func issueTitled(number int, title string, at int64) Fact {
	f := prTitled(ForgeGitHub, number, title, at)
	f.Kind = FactIssueTitle

	return f
}

func titleBoard(t *testing.T, fs ...Fact) board {
	t.Helper()
	b := factBoard()
	for _, f := range fs {
		b, _ = apply(b, factArrived{fact: f, seq: 5}, applyNow)
	}

	return b
}

// titleRead is a complete read after the statements, in which GitHub's o/a has
// pull request #1 and issue #7 titled "read", and so do o/b's #5 and #7. The
// other forge's o/a#1 and o/a#7 are titled "elsewhere", so only the right row
// can make a statement agree.
func titleRead(seq uint64, edit func(*Result)) fullRead {
	return fullRead{seq: seq, forges: []forgeRead{{forge: ForgeGitHub, asked: true, result: Result{
		Health: ForgeHealth{Forge: ForgeGitHub, Reachable: true},
		Repos:  []Repo{{Forge: ForgeGitHub, FullName: "o/a"}, {Forge: ForgeGitHub, FullName: "o/b"}},
		PullRequests: []PullRequest{
			{Forge: ForgeGitHub, Repo: "o/a", Number: 1, Title: "read"},
			{Forge: ForgeGitHub, Repo: "o/b", Number: 5, Title: "read"},
		},
		Issues: []Issue{
			{Forge: ForgeGitHub, Repo: "o/a", Number: 7, Title: "read"},
			{Forge: ForgeGitHub, Repo: "o/b", Number: 7, Title: "read"},
		},
	}}, {forge: ForgeForgejo, asked: true, result: Result{
		Health:       ForgeHealth{Forge: ForgeForgejo, Reachable: true},
		Repos:        []Repo{{Forge: ForgeForgejo, FullName: "o/a"}},
		PullRequests: []PullRequest{{Forge: ForgeForgejo, Repo: "o/a", Number: 1, Title: "elsewhere"}},
		Issues:       []Issue{{Forge: ForgeForgejo, Repo: "o/a", Number: 7, Title: "elsewhere"}},
	}}}}.edited(edit)
}

func TestApply_AStatedTitleIsRememberedAndShownNowhere(t *testing.T) {
	for name, f := range map[string]Fact{
		"pull request": prTitled(ForgeGitHub, 1, "new", thenUnix),
		"issue":        issueTitled(7, "new", thenUnix),
	} {
		t.Run(name, func(t *testing.T) {
			got, eff := apply(factBoard(), factArrived{fact: f, seq: 8}, applyNow)

			assert.Equal(t, factBoard().snap, got.snap)
			assert.False(t, eff.wrote)
			require.Len(t, got.pending, 1)
		})
	}
}

func TestApply_ATitleThatStatesNothingIsNotRemembered(t *testing.T) {
	for name, f := range map[string]Fact{
		"no title":  prTitled(ForgeGitHub, 1, "", thenUnix),
		"no number": prTitled(ForgeGitHub, 0, "new", thenUnix),
	} {
		t.Run(name, func(t *testing.T) {
			assert.Empty(t, titleBoard(t, f).pending)
		})
	}
}

func TestApply_ATitleIsComparedWithTheRowOfALaterCompleteRead(t *testing.T) {
	for name, tc := range map[string]struct {
		fact    Fact
		row     ItemKindRow
		differs bool
	}{
		"pull request, same": {prTitled(ForgeGitHub, 1, "read", thenUnix), ItemPullRequest, false},
		"pull request, not":  {prTitled(ForgeGitHub, 1, "new", thenUnix), ItemPullRequest, true},
		"issue, same":        {issueTitled(7, "read", thenUnix), ItemIssueRow, false},
		"issue, not":         {issueTitled(7, "new", thenUnix), ItemIssueRow, true},
		"a difference of case": {
			prTitled(ForgeGitHub, 1, "Read", thenUnix), ItemPullRequest, true,
		},
	} {
		t.Run(name, func(t *testing.T) {
			_, eff := apply(titleBoard(t, tc.fact), titleRead(6, nil), applyNow)

			require.Len(t, eff.compared, 1)
			c := eff.compared[0]
			assert.Equal(t, tc.row, c.Row)
			assert.Equal(t, tc.fact.Number, c.Number)
			assert.Equal(t, tc.fact.Title, c.Stated)
			assert.Equal(t, "read", c.Read)
			assert.Equal(t, tc.differs, c.Differs)
		})
	}
}

// One number can be a pull request on one side and an issue on the other of a
// forge that numbers them apart: a title is set against its own kind alone.
func TestApply_ATitleIsNotSetAgainstTheOtherKindOfRow(t *testing.T) {
	read := titleRead(6, func(r *Result) {
		r.PullRequests = append(r.PullRequests, PullRequest{Forge: ForgeGitHub, Repo: "o/a", Number: 7, Title: "pull"})
		r.Issues = append(r.Issues, Issue{Forge: ForgeGitHub, Repo: "o/a", Number: 1, Title: "issue"})
	})

	_, eff := apply(titleBoard(t, prTitled(ForgeGitHub, 7, "pull", thenUnix), issueTitled(1, "issue", thenUnix)), read, applyNow)

	require.Len(t, eff.compared, 2)
	for _, c := range eff.compared {
		assert.False(t, c.Differs, "%v", c)
	}
}

func TestApply_ATitleIsComparedWithItsOwnForgeAndRepositoryAndNumber(t *testing.T) {
	forgejo := func(f Fact) Fact {
		f.Forge = ForgeForgejo

		return f
	}
	for name, tc := range map[string]struct {
		fact    Fact
		differs bool
	}{
		"the forge's own pull request": {forgejo(prTitled(ForgeGitHub, 1, "elsewhere", thenUnix)), false},
		"the forge's own issue":        {forgejo(issueTitled(7, "elsewhere", thenUnix)), false},
		"github, not forgejo's title":  {prTitled(ForgeGitHub, 1, "elsewhere", thenUnix), true},
		"forgejo, not github's title":  {forgejo(prTitled(ForgeGitHub, 1, "read", thenUnix)), true},
	} {
		t.Run(name, func(t *testing.T) {
			_, eff := apply(titleBoard(t, tc.fact), titleRead(6, nil), applyNow)

			require.Len(t, eff.compared, 1)
			assert.Equal(t, tc.fact.Forge, eff.compared[0].Fact.Forge)
			assert.Equal(t, tc.differs, eff.compared[0].Differs)
		})
	}
}

func TestPendingFact_CompareTitleMatchesForgeRepoAndNumberExactly(t *testing.T) {
	prs := []PullRequest{
		{Forge: ForgeForgejo, Repo: "o/a", Number: 1, Title: "new"},
		{Forge: ForgeGitHub, Repo: "o/b", Number: 1, Title: "new"},
		{Forge: ForgeGitHub, Repo: "o/a", Number: 2, Title: "new"},
		{Forge: ForgeGitHub, Repo: "o/a", Number: 1, Title: "old"},
	}
	issues := []Issue{
		{Forge: ForgeForgejo, Repo: "o/a", Number: 7, Title: "new"},
		{Forge: ForgeGitHub, Repo: "o/b", Number: 7, Title: "new"},
		{Forge: ForgeGitHub, Repo: "o/a", Number: 8, Title: "new"},
		{Forge: ForgeGitHub, Repo: "o/a", Number: 7, Title: "old"},
	}

	got := pendingFact{fact: prTitled(ForgeGitHub, 1, "new", thenUnix)}.compareTitle(prs, issues)
	require.Len(t, got, 1)
	assert.True(t, got[0].Differs)

	got = pendingFact{fact: issueTitled(7, "new", thenUnix)}.compareTitle(prs, issues)
	require.Len(t, got, 1)
	assert.True(t, got[0].Differs)
}

func TestApply_ATitleSaysNothingToCompareWhenTheReadDoesNotListTheRowOrItsTitle(t *testing.T) {
	for name, tc := range map[string]struct {
		fact Fact
		edit func(*Result)
	}{
		"pull request closed":   {prTitled(ForgeGitHub, 1, "new", thenUnix), func(r *Result) { r.PullRequests = nil }},
		"issue closed":          {issueTitled(7, "new", thenUnix), func(r *Result) { r.Issues = nil }},
		"no pull request title": {prTitled(ForgeGitHub, 1, "new", thenUnix), func(r *Result) { r.PullRequests[0].Title = "" }},
		"no issue title":        {issueTitled(7, "new", thenUnix), func(r *Result) { r.Issues[0].Title = "" }},
		"another repo's pull":   {prTitled(ForgeGitHub, 1, "new", thenUnix), func(r *Result) { r.PullRequests = r.PullRequests[1:] }},
		"another repo's issue":  {issueTitled(7, "new", thenUnix), func(r *Result) { r.Issues = r.Issues[1:] }},
	} {
		t.Run(name, func(t *testing.T) {
			got, eff := apply(titleBoard(t, tc.fact), titleRead(6, tc.edit), applyNow)

			assert.Empty(t, eff.compared)
			assert.Empty(t, got.pending, "the read answered, so nothing waits for another")
			assert.Empty(t, got.comparedPullRequestTitles)
			assert.Empty(t, got.comparedIssueTitles)
		})
	}
}

func TestApply_ATitleIsComparedOnce(t *testing.T) {
	got, _ := apply(titleBoard(t, prTitled(ForgeGitHub, 1, "read", thenUnix)), titleRead(6, nil), applyNow)

	assert.Empty(t, got.pending)
}

func TestApply_ATitleWaitsForAReadThatCanAnswerForIt(t *testing.T) {
	for name, read := range map[string]change{
		"a read that began before it arrived": titleRead(5, nil),
		"a read that skipped the repo":        titleRead(6, func(r *Result) { r.Unchanged = []string{"o/a"} }),
		"a read that no longer lists the pull requests": titleRead(6, func(r *Result) {
			r.FailedRepos = []FailedRepo{{FullName: "o/a", PullRequests: true}}
		}),
		"a scoped read of another repo": repoRead{forge: ForgeGitHub, seq: 6, fullName: "o/b", branchOK: true},
		"a scoped read without the pull requests and branch": repoRead{
			forge: ForgeGitHub, seq: 6, fullName: "o/a", pullRequests: []PullRequest{{Forge: ForgeGitHub, Repo: "o/a", Number: 1, Title: "x"}},
		},
	} {
		t.Run(name, func(t *testing.T) {
			got, eff := apply(titleBoard(t, prTitled(ForgeGitHub, 1, "new", thenUnix)), read, applyNow)

			assert.Empty(t, eff.compared)
			assert.Len(t, got.pending, 1)
		})
	}
}

// A pull request's title needs the pull requests and the branch read, an
// issue's only the issues: the other part failing leaves each answerable.
func TestApply_ATitleWaitsOnlyForTheListingItIsComparedWith(t *testing.T) {
	issuesFailed := titleRead(6, func(r *Result) { r.FailedRepos = []FailedRepo{{FullName: "o/a", Issues: true}} })
	pullsFailed := titleRead(6, func(r *Result) { r.FailedRepos = []FailedRepo{{FullName: "o/a", PullRequests: true}} })
	pull, issue := prTitled(ForgeGitHub, 1, "new", thenUnix), issueTitled(7, "new", thenUnix)

	_, eff := apply(titleBoard(t, pull), issuesFailed, applyNow)
	assert.Len(t, eff.compared, 1)
	_, eff = apply(titleBoard(t, issue), pullsFailed, applyNow)
	assert.Len(t, eff.compared, 1)
	got, eff := apply(titleBoard(t, issue), issuesFailed, applyNow)
	assert.Empty(t, eff.compared)
	assert.Len(t, got.pending, 1)
}

func TestApply_AScopedReadComparesATitleOnlyWithTheListingsItRead(t *testing.T) {
	scoped := repoRead{
		forge: ForgeGitHub, seq: 6, fullName: "o/a", branchOK: true,
		pullRequests: []PullRequest{{Forge: ForgeGitHub, Repo: "o/a", Number: 1, Title: "read"}},
		issues:       []Issue{{Forge: ForgeGitHub, Repo: "o/a", Number: 7, Title: "read"}},
	}

	got, eff := apply(titleBoard(t, prTitled(ForgeGitHub, 1, "new", thenUnix), issueTitled(7, "new", thenUnix)), scoped, applyNow)

	require.Len(t, eff.compared, 2)
	assert.Empty(t, got.pending)

	noBranch := scoped
	noBranch.branchOK = false
	got, eff = apply(titleBoard(t, prTitled(ForgeGitHub, 1, "new", thenUnix)), noBranch, applyNow)
	assert.Empty(t, eff.compared)
	assert.Len(t, got.pending, 1)
}

func TestApply_TheNewestStatementOfATitleIsTheOneKept(t *testing.T) {
	old, now := prTitled(ForgeGitHub, 1, "old", thenUnix), prTitled(ForgeGitHub, 1, "read", thenUnix+60)

	for name, tc := range map[string]struct {
		order []Fact
		want  string
	}{
		"later after earlier": {[]Fact{old, now}, "read"},
		"earlier after later": {[]Fact{now, old}, "read"},
		"a copy":              {[]Fact{old, old}, "old"},
		"unstated, then dated": {
			[]Fact{prTitled(ForgeGitHub, 1, "undated", 0), old}, "old",
		},
		"dated, then unstated": {
			[]Fact{old, prTitled(ForgeGitHub, 1, "undated", 0)}, "old",
		},
	} {
		t.Run(name, func(t *testing.T) {
			b := titleBoard(t, tc.order...)
			require.Len(t, b.pending, 1)

			_, eff := apply(b, titleRead(6, nil), applyNow)

			require.Len(t, eff.compared, 1)
			assert.Equal(t, tc.want, eff.compared[0].Stated)
		})
	}
}

// The same time with another title can't be put in order, so it is not compared.
func TestApply_TwoStatementsOfATitleAtTheSameTimeAreNotCompared(t *testing.T) {
	a, c := prTitled(ForgeGitHub, 1, "a", thenUnix), prTitled(ForgeGitHub, 1, "read", thenUnix)

	for name, order := range map[string][]Fact{"first then second": {a, c}, "second then first": {c, a}} {
		t.Run(name, func(t *testing.T) {
			b := titleBoard(t, order...)
			require.Len(t, b.pending, 1)

			got, eff := apply(b, titleRead(6, nil), applyNow)

			assert.Empty(t, eff.compared)
			assert.Empty(t, got.pending)
		})
	}
}

// A pair is answered only by a read that began after both of its statements,
// whichever order they were noted in.
func TestApply_AnUnorderablePairOfTitlesIsNotAnsweredByAReadThatBeganBetweenThem(t *testing.T) {
	for name, seqs := range map[string][2]uint64{"newer delivery last": {5, 8}, "older delivery last": {8, 5}} {
		t.Run(name, func(t *testing.T) {
			b := factBoard()
			b, _ = apply(b, factArrived{fact: prTitled(ForgeGitHub, 1, "a", thenUnix), seq: seqs[0]}, applyNow)
			b, _ = apply(b, factArrived{fact: prTitled(ForgeGitHub, 1, "b", thenUnix), seq: seqs[1]}, applyNow)

			b, eff := apply(b, titleRead(6, nil), applyNow)
			assert.Empty(t, eff.compared)
			require.Len(t, b.pending, 1, "the read began before one of the statements, so it leaves the pair waiting")

			b, _ = apply(b, titleRead(9, nil), applyNow)
			assert.Empty(t, b.pending)
		})
	}
}

// The same title said again at a later time is the newest statement: it takes
// the time and the delivery's place, so a read that began between the two
// deliveries no longer answers for it.
func TestApply_ALaterStatementOfTheSameTitleRefreshesItsTimeAndPlace(t *testing.T) {
	b := factBoard()
	b, _ = apply(b, factArrived{fact: prTitled(ForgeGitHub, 1, "read", thenUnix), seq: 5}, applyNow)
	b, _ = apply(b, factArrived{fact: prTitled(ForgeGitHub, 1, "read", thenUnix+60), seq: 8}, applyNow)

	require.Len(t, b.pending, 1)
	assert.Equal(t, thenUnix+60, b.pending[0].fact.At)
	assert.Equal(t, uint64(8), b.pending[0].seq)

	b, eff := apply(b, titleRead(6, nil), applyNow)
	assert.Empty(t, eff.compared)
	assert.Len(t, b.pending, 1)
}

// Titles of one number in another repository, forge or kind are other
// statements and keep their own place.
func TestApply_StatementsOfOtherSubjectsAreKeptApart(t *testing.T) {
	other := prTitled(ForgeGitHub, 1, "x", thenUnix)
	other.Repo = "o/b"
	b := titleBoard(t,
		prTitled(ForgeGitHub, 1, "x", thenUnix),
		prTitled(ForgeGitHub, 2, "x", thenUnix),
		prTitled(ForgeForgejo, 1, "x", thenUnix),
		issueTitled(1, "x", thenUnix),
		other,
	)

	assert.Len(t, b.pending, 5)
}

// comparedTitle is a board that compared o/a's pull request #1 titled "read" at
// thenUnix.
func comparedTitle(t *testing.T) board {
	t.Helper()
	b, eff := apply(titleBoard(t, prTitled(ForgeGitHub, 1, "read", thenUnix)), titleRead(6, nil), applyNow)
	require.Len(t, eff.compared, 1)
	require.Empty(t, b.pending)

	return b
}

func TestApply_ATitleDeliveredAgainIsComparedOnce(t *testing.T) {
	for name, tc := range map[string]struct {
		title   string
		at      int64
		pending bool
	}{
		"the same":                       {"read", thenUnix, false},
		"an older one saying the same":   {"read", thenUnix - 60, false},
		"an older one saying another":    {"old", thenUnix - 60, false},
		"another at the same time":       {"other", thenUnix, false},
		"unstated, saying another":       {"other", 0, false},
		"a newer one saying the same":    {"read", thenUnix + 60, true},
		"a newer one saying another one": {"other", thenUnix + 60, true},
	} {
		t.Run(name, func(t *testing.T) {
			b, _ := apply(comparedTitle(t), factArrived{fact: prTitled(ForgeGitHub, 1, tc.title, tc.at), seq: 7}, applyNow.Add(time.Hour))

			assert.Equal(t, tc.pending, len(b.pending) == 1)
		})
	}
}

// A later title waiting for a read is not displaced by a copy of an older one
// that was compared: the read would then be set against the wrong title and
// differ for no reason.
func TestApply_ACopyOfAComparedTitleDoesNotReplaceANewerOneWaiting(t *testing.T) {
	b, _ := apply(comparedTitle(t), factArrived{fact: prTitled(ForgeGitHub, 1, "newer", thenUnix+60), seq: 7}, applyNow)
	b, _ = apply(b, factArrived{fact: prTitled(ForgeGitHub, 1, "read", thenUnix), seq: 7}, applyNow)

	require.Len(t, b.pending, 1)
	assert.Equal(t, "newer", b.pending[0].fact.Title)

	_, eff := apply(b, titleRead(9, func(r *Result) { r.PullRequests[0].Title = "newer" }), applyNow)
	require.Len(t, eff.compared, 1)
	assert.False(t, eff.compared[0].Differs)
}

func TestApply_AComparedTitleOnlyHoldsBackItsOwnSubject(t *testing.T) {
	other := prTitled(ForgeGitHub, 1, "read", thenUnix)
	other.Repo = "o/b"
	for name, f := range map[string]Fact{
		"another number": prTitled(ForgeGitHub, 2, "read", thenUnix),
		"another forge":  prTitled(ForgeForgejo, 1, "read", thenUnix),
		"another repo":   other,
		"an issue":       issueTitled(1, "read", thenUnix),
	} {
		t.Run(name, func(t *testing.T) {
			b, _ := apply(comparedTitle(t), factArrived{fact: f, seq: 7}, applyNow.Add(time.Hour))

			assert.Len(t, b.pending, 1)
		})
	}
}

// Two statements at one time are forgotten unseen once a read has passed them,
// and a redelivery of either must not then be compared as if it stood alone.
func TestApply_ARedeliveryOfAnUnorderablePairOfTitlesIsNotComparedAfterwards(t *testing.T) {
	a, c := prTitled(ForgeGitHub, 1, "a", thenUnix), prTitled(ForgeGitHub, 1, "read", thenUnix)

	for name, again := range map[string]Fact{"first side": a, "second side": c} {
		t.Run(name, func(t *testing.T) {
			b, eff := apply(titleBoard(t, a, c), titleRead(6, nil), applyNow)
			require.Empty(t, eff.compared)

			b, _ = apply(b, factArrived{fact: again, seq: 7}, applyNow)

			assert.Empty(t, b.pending)
		})
	}
}

func TestApply_ACopyOfAComparedTitleADayLaterIsComparedAsNew(t *testing.T) {
	copyOf := factArrived{fact: prTitled(ForgeGitHub, 1, "read", thenUnix), seq: 7}

	b, _ := apply(comparedTitle(t), copyOf, applyNow.Add(pendingLife))
	assert.Len(t, b.pending, 1)

	b, _ = apply(comparedTitle(t), copyOf, applyNow.Add(pendingLife-time.Second))
	assert.Empty(t, b.pending)
}

func TestApply_ARedeliveryOfAnUnorderablePairOfTitlesADayLaterIsComparedAsNew(t *testing.T) {
	b, _ := apply(titleBoard(t, prTitled(ForgeGitHub, 1, "a", thenUnix), prTitled(ForgeGitHub, 1, "b", thenUnix)), titleRead(6, nil), applyNow)

	b, _ = apply(b, factArrived{fact: prTitled(ForgeGitHub, 1, "a", thenUnix), seq: 7}, applyNow.Add(pendingLife))

	assert.Len(t, b.pending, 1)
}

func TestApply_ATitleWaitingADayIsForgotten(t *testing.T) {
	b := titleBoard(t, prTitled(ForgeGitHub, 1, "new", thenUnix))

	got, eff := apply(b, titleRead(6, nil), applyNow.Add(pendingLife))

	assert.Empty(t, eff.compared)
	assert.Empty(t, got.pending)
}

func TestApply_ABurstOfTitlesKeepsOtherPendingFactsAndEachOther(t *testing.T) {
	comment := fact(FactComment)
	comment.Number, comment.At = 5, thenUnix
	b := titleBoard(t, push("feature", factSHA, ""), issueTitled(7, "new", thenUnix), comment)
	for i := range maxPendingFacts + 5 {
		b, _ = apply(b, factArrived{fact: prTitled(ForgeGitHub, i+100, "x", thenUnix), seq: 5}, applyNow)
	}

	assert.Equal(t, map[FactKind]int{FactPush: 1, FactIssueTitle: 1, FactComment: 1, FactPullRequestTitle: maxPendingFacts}, pendingByKind(b))
}

func TestApply_ABurstOfOtherFactsKeepsAPendingTitle(t *testing.T) {
	b := titleBoard(t, prTitled(ForgeGitHub, 1, "new", thenUnix), issueTitled(7, "new", thenUnix))
	for i := range maxPendingFacts + 5 {
		f := seen(VisibilityPrivate, thenUnix)
		f.Repo = fmt.Sprintf("o/many%d", i)
		b, _ = apply(b, factArrived{fact: f, seq: 5}, applyNow)
		c := fact(FactPullRequestClosed)
		c.Number = i + 100
		b, _ = apply(b, factArrived{fact: c, seq: 5, noteOnly: true}, applyNow)
		m := fact(FactComment)
		m.Number, m.At = i+100, thenUnix
		b, _ = apply(b, factArrived{fact: m, seq: 5}, applyNow)
	}

	got := pendingByKind(b)
	assert.Equal(t, 1, got[FactPullRequestTitle])
	assert.Equal(t, 1, got[FactIssueTitle])
}

func TestApply_ComparedTitlesAreBoundedPrunedAndApartFromOthers(t *testing.T) {
	b := comparedTitle(t)
	for i := range maxComparedFacts + 5 {
		b.rememberComparedTitle(pendingFact{fact: prTitled(ForgeGitHub, i+100, "x", thenUnix), at: applyNow}, applyNow)
		require.LessOrEqual(t, len(b.comparedPullRequestTitles), maxComparedFacts)
		if i >= maxComparedFacts {
			require.Len(t, b.comparedPullRequestTitles, maxComparedFacts,
				"passing the bound drops exactly one record, the oldest, every time")
		}
	}
	assert.Len(t, b.comparedPullRequestTitles, maxComparedFacts)
	// The board held one record before the burst, so six went: it, then 100 to 104.
	assert.False(t, b.alreadyComparedTitle(prTitled(ForgeGitHub, 100, "x", thenUnix), applyNow),
		"the oldest record went when the bound was passed, so a copy of its delivery is compared again")
	assert.False(t, b.alreadyComparedTitle(prTitled(ForgeGitHub, 100+4, "x", thenUnix), applyNow))
	assert.True(t, b.alreadyComparedTitle(prTitled(ForgeGitHub, 100+5, "x", thenUnix), applyNow),
		"the oldest record that stays is the one after the last dropped")
	assert.True(t, b.alreadyComparedTitle(prTitled(ForgeGitHub, 100+maxComparedFacts+4, "x", thenUnix), applyNow),
		"the newest record stays, so a copy of its delivery is still dropped")
	assert.Empty(t, b.comparedIssueTitles, "a burst of pull request titles leaves the issue ones alone")
	assert.Empty(t, b.comparedStates)
	assert.Empty(t, b.comparedIssueStates)
	assert.Empty(t, b.comparedComments)
	assert.Empty(t, b.compared)

	b.rememberComparedTitle(pendingFact{fact: prTitled(ForgeGitHub, 1, "x", thenUnix), at: applyNow.Add(pendingLife)}, applyNow.Add(pendingLife))
	assert.Len(t, b.comparedPullRequestTitles, 1)
}

func TestApply_AComparedIssueTitleIsKeptApartFromPullRequestTitles(t *testing.T) {
	var b board
	b.rememberComparedTitle(pendingFact{fact: issueTitled(7, "x", thenUnix), at: applyNow}, applyNow)
	b.rememberComparedTitle(pendingFact{fact: issueTitled(7, "y", thenUnix+60), at: applyNow}, applyNow)

	assert.Empty(t, b.comparedPullRequestTitles)
	require.Len(t, b.comparedIssueTitles, 1)
	assert.Equal(t, "y", b.comparedIssueTitles[0].fact.Title)
}

func TestComparedOnly_TitlesAreReportedForComparison(t *testing.T) {
	assert.True(t, comparedOnly(FactPullRequestTitle))
	assert.True(t, comparedOnly(FactIssueTitle))
}

// A delivery's title fact is remembered once, however the aggregator is given
// it, and the change fact of the same delivery stays the one that has the row
// fetched.
func TestAggregator_ADeliveredTitleIsRememberedOnce(t *testing.T) {
	agg := NewAggregator(nil)

	agg.Delivered(RepoChange{Forge: ForgeGitHub, Repo: "o/a", Facts: []Fact{
		{Kind: FactPullRequestChanged, Forge: ForgeGitHub, Repo: "o/a", Number: 1},
		prTitled(ForgeGitHub, 1, "new", thenUnix),
	}})

	assert.Equal(t, map[FactKind]int{FactPullRequestTitle: 1}, pendingByKind(agg.board))
}

// Title comparisons count under their own kinds, per forge, and add to no other
// kind's count, so a run of them can't make a push or a review trusted.
func TestRecordComparisons_ATitleCountsOnlyUnderItself(t *testing.T) {
	a := NewAggregator(nil)
	pull, issue := prTitled(ForgeGitHub, 1, "a", thenUnix), issueTitled(7, "a", thenUnix)
	a.recordComparisons([]Comparison{
		{Fact: pull, Row: ItemPullRequest, Stated: "a", Read: "a"},
		{Fact: pull, Row: ItemPullRequest, Stated: "a", Read: "b", Differs: true},
		{Fact: issue, Row: ItemIssueRow, Stated: "a", Read: "a"},
	})

	assert.Equal(t, FactComparisonCount{Agreed: 1, Differed: 1}, a.FactComparisons(ForgeGitHub, FactPullRequestTitle))
	assert.Equal(t, FactComparisonCount{Agreed: 1}, a.FactComparisons(ForgeGitHub, FactIssueTitle))
	assert.Equal(t, FactComparisonCount{}, a.FactComparisons(ForgeForgejo, FactPullRequestTitle))
	for _, kind := range []FactKind{FactPush, factPushHead, FactReview, factReviewVerdict, FactComment, FactVisibility, FactPullRequestChanged, FactIssueChanged} {
		assert.Equal(t, FactComparisonCount{}, a.FactComparisons(ForgeGitHub, kind))
	}
}
