package dashboard

import (
	"fmt"
	"slices"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// prLabelled is a statement that o/a's pull request number carries exactly
// these labels, made at the given time.
func prLabelled(forge Forge, number int, at int64, labels ...string) Fact {
	return Fact{Kind: FactPullRequestLabels, Forge: forge, Repo: "o/a", Number: number, Labels: LabelSet(labels...), At: at}
}

// issueLabelled is the same of an issue.
func issueLabelled(number int, at int64, labels ...string) Fact {
	f := prLabelled(ForgeGitHub, number, at, labels...)
	f.Kind = FactIssueLabels

	return f
}

func labelBoard(t *testing.T, fs ...Fact) board {
	t.Helper()
	b := factBoard()
	for _, f := range fs {
		b, _ = apply(b, factArrived{fact: f, seq: 5}, applyNow)
	}

	return b
}

func labelsOf(names ...string) []Label {
	out := make([]Label, 0, len(names))
	for _, n := range names {
		out = append(out, Label{Name: n})
	}

	return out
}

// labelRead is a complete read after the statements, in which GitHub's o/a has
// pull request #1 and issue #7 labelled "read", and so do o/b's #5 and #7. The
// other forge's o/a#1 and o/a#7 are labelled "elsewhere", so only the right row
// can make a statement agree.
func labelRead(seq uint64, edit func(*Result)) fullRead {
	return fullRead{seq: seq, forges: []forgeRead{{forge: ForgeGitHub, asked: true, result: Result{
		Health: ForgeHealth{Forge: ForgeGitHub, Reachable: true},
		Repos:  []Repo{{Forge: ForgeGitHub, FullName: "o/a"}, {Forge: ForgeGitHub, FullName: "o/b"}},
		PullRequests: []PullRequest{
			{Forge: ForgeGitHub, Repo: "o/a", Number: 1, Labels: labelsOf("read")},
			{Forge: ForgeGitHub, Repo: "o/b", Number: 5, Labels: labelsOf("read")},
		},
		Issues: []Issue{
			{Forge: ForgeGitHub, Repo: "o/a", Number: 7, Labels: labelsOf("read")},
			{Forge: ForgeGitHub, Repo: "o/b", Number: 7, Labels: labelsOf("read")},
		},
	}}, {forge: ForgeForgejo, asked: true, result: Result{
		Health:       ForgeHealth{Forge: ForgeForgejo, Reachable: true},
		Repos:        []Repo{{Forge: ForgeForgejo, FullName: "o/a"}},
		PullRequests: []PullRequest{{Forge: ForgeForgejo, Repo: "o/a", Number: 1, Labels: labelsOf("elsewhere")}},
		Issues:       []Issue{{Forge: ForgeForgejo, Repo: "o/a", Number: 7, Labels: labelsOf("elsewhere")}},
	}}}}.edited(edit)
}

func TestApply_AStatedLabelSetIsRememberedAndShownNowhere(t *testing.T) {
	for name, f := range map[string]Fact{
		"pull request":    prLabelled(ForgeGitHub, 1, thenUnix, "new"),
		"issue":           issueLabelled(7, thenUnix, "new"),
		"an emptied set":  prLabelled(ForgeGitHub, 1, thenUnix),
		"an emptied list": issueLabelled(7, thenUnix),
	} {
		t.Run(name, func(t *testing.T) {
			got, eff := apply(factBoard(), factArrived{fact: f, seq: 8}, applyNow)

			assert.Equal(t, factBoard().snap, got.snap)
			assert.False(t, eff.wrote)
			require.Len(t, got.pending, 1)
		})
	}
}

func TestApply_ALabelSetWithNoNumberIsNotRemembered(t *testing.T) {
	assert.Empty(t, labelBoard(t, prLabelled(ForgeGitHub, 0, thenUnix, "new")).pending)
}

func TestApply_ALabelSetIsComparedWithTheRowOfALaterCompleteRead(t *testing.T) {
	for name, tc := range map[string]struct {
		fact    Fact
		row     ItemKindRow
		stated  string
		differs bool
	}{
		"pull request, same":      {prLabelled(ForgeGitHub, 1, thenUnix, "read"), ItemPullRequest, "read", false},
		"pull request, not":       {prLabelled(ForgeGitHub, 1, thenUnix, "new"), ItemPullRequest, "new", true},
		"pull request, more":      {prLabelled(ForgeGitHub, 1, thenUnix, "read", "new"), ItemPullRequest, "new, read", true},
		"pull request, emptied":   {prLabelled(ForgeGitHub, 1, thenUnix), ItemPullRequest, "", true},
		"issue, same":             {issueLabelled(7, thenUnix, "read"), ItemIssueRow, "read", false},
		"issue, not":              {issueLabelled(7, thenUnix, "new"), ItemIssueRow, "new", true},
		"a difference of case":    {prLabelled(ForgeGitHub, 1, thenUnix, "Read"), ItemPullRequest, "Read", true},
		"a repeated name is once": {prLabelled(ForgeGitHub, 1, thenUnix, "read", "read"), ItemPullRequest, "read", false},
	} {
		t.Run(name, func(t *testing.T) {
			_, eff := apply(labelBoard(t, tc.fact), labelRead(6, nil), applyNow)

			require.Len(t, eff.compared, 1)
			c := eff.compared[0]
			assert.Equal(t, tc.row, c.Row)
			assert.Equal(t, tc.fact.Number, c.Number)
			assert.Equal(t, tc.stated, c.Stated)
			assert.Equal(t, "read", c.Read)
			assert.Equal(t, tc.differs, c.Differs)
		})
	}
}

// The order a forge lists labels in says nothing, and a read that lists none
// agrees with a set that was emptied.
func TestApply_ALabelSetIsComparedAsASetOfNames(t *testing.T) {
	two := func(r *Result) { r.PullRequests[0].Labels = labelsOf("b", "a", "a") }
	none := func(r *Result) { r.PullRequests[0].Labels = nil }

	_, eff := apply(labelBoard(t, prLabelled(ForgeGitHub, 1, thenUnix, "a", "b")), labelRead(6, two), applyNow)
	require.Len(t, eff.compared, 1)
	assert.False(t, eff.compared[0].Differs)
	assert.Equal(t, "a, b", eff.compared[0].Read)

	_, eff = apply(labelBoard(t, prLabelled(ForgeGitHub, 1, thenUnix, "b", "a")), labelRead(6, two), applyNow)
	require.Len(t, eff.compared, 1)
	assert.False(t, eff.compared[0].Differs)

	_, eff = apply(labelBoard(t, prLabelled(ForgeGitHub, 1, thenUnix)), labelRead(6, none), applyNow)
	require.Len(t, eff.compared, 1)
	assert.False(t, eff.compared[0].Differs)

	_, eff = apply(labelBoard(t, prLabelled(ForgeGitHub, 1, thenUnix, "a")), labelRead(6, none), applyNow)
	require.Len(t, eff.compared, 1)
	assert.True(t, eff.compared[0].Differs)
}

// A set is written once per name, in order, so sets of the same names are the
// same fact; an unordered one is still read as a set.
func TestLabelSet_IsTheNamesOnceEachInOrder(t *testing.T) {
	names := []string{"b", "a", "b"}

	assert.Equal(t, "a\nb", LabelSet(names...))
	assert.Equal(t, []string{"b", "a", "b"}, names, "the argument is left alone")
	assert.Empty(t, LabelSet())
	assert.True(t, sameLabels("b\na\nb", "a\nb"))
	assert.False(t, sameLabels("a", "a\nb"))
	assert.True(t, sameLabels("", ""))
	assert.False(t, sameLabels("", "a"))
	assert.Equal(t, "a, b", labelList("b\na"))
}

func TestApply_ALabelSetIsNotSetAgainstTheOtherKindOfRow(t *testing.T) {
	read := labelRead(6, func(r *Result) {
		r.PullRequests = append(r.PullRequests, PullRequest{Forge: ForgeGitHub, Repo: "o/a", Number: 7, Labels: labelsOf("pull")})
		r.Issues = append(r.Issues, Issue{Forge: ForgeGitHub, Repo: "o/a", Number: 1, Labels: labelsOf("issue")})
	})

	_, eff := apply(labelBoard(t, prLabelled(ForgeGitHub, 7, thenUnix, "pull"), issueLabelled(1, thenUnix, "issue")), read, applyNow)

	require.Len(t, eff.compared, 2)
	for _, c := range eff.compared {
		assert.False(t, c.Differs, "%v", c)
	}
}

func TestApply_ALabelSetIsComparedWithItsOwnForgeAndRepositoryAndNumber(t *testing.T) {
	forgejo := func(f Fact) Fact {
		f.Forge = ForgeForgejo

		return f
	}
	for name, tc := range map[string]struct {
		fact    Fact
		differs bool
	}{
		"the forge's own pull request": {forgejo(prLabelled(ForgeGitHub, 1, thenUnix, "elsewhere")), false},
		"the forge's own issue":        {forgejo(issueLabelled(7, thenUnix, "elsewhere")), false},
		"github, not forgejo's":        {prLabelled(ForgeGitHub, 1, thenUnix, "elsewhere"), true},
		"forgejo, not github's":        {forgejo(prLabelled(ForgeGitHub, 1, thenUnix, "read")), true},
	} {
		t.Run(name, func(t *testing.T) {
			_, eff := apply(labelBoard(t, tc.fact), labelRead(6, nil), applyNow)

			require.Len(t, eff.compared, 1)
			assert.Equal(t, tc.fact.Forge, eff.compared[0].Fact.Forge)
			assert.Equal(t, tc.differs, eff.compared[0].Differs)
		})
	}
}

func TestPendingFact_CompareLabelsMatchesForgeRepoAndNumberExactly(t *testing.T) {
	// The row that matches comes first, and the rows after it differ from the
	// statement in one thing each, so a match that ignores that thing is told.
	prs := []PullRequest{
		{Forge: ForgeGitHub, Repo: "o/a", Number: 1, Labels: labelsOf("old")},
		{Forge: ForgeForgejo, Repo: "o/a", Number: 1, Labels: labelsOf("new")},
		{Forge: ForgeGitHub, Repo: "o/b", Number: 1, Labels: labelsOf("new")},
		{Forge: ForgeGitHub, Repo: "o/a", Number: 2, Labels: labelsOf("new")},
	}
	issues := []Issue{
		{Forge: ForgeGitHub, Repo: "o/a", Number: 7, Labels: labelsOf("old")},
		{Forge: ForgeForgejo, Repo: "o/a", Number: 7, Labels: labelsOf("new")},
		{Forge: ForgeGitHub, Repo: "o/b", Number: 7, Labels: labelsOf("new")},
		{Forge: ForgeGitHub, Repo: "o/a", Number: 8, Labels: labelsOf("new")},
	}

	got := pendingFact{fact: prLabelled(ForgeGitHub, 1, thenUnix, "new")}.compareLabels(prs, issues)
	require.Len(t, got, 1)
	assert.True(t, got[0].Differs)

	got = pendingFact{fact: issueLabelled(7, thenUnix, "new")}.compareLabels(prs, issues)
	require.Len(t, got, 1)
	assert.True(t, got[0].Differs)
}

func TestApply_ALabelSetSaysNothingToCompareWhenTheReadDoesNotListTheRow(t *testing.T) {
	for name, tc := range map[string]struct {
		fact Fact
		edit func(*Result)
	}{
		"pull request closed":  {prLabelled(ForgeGitHub, 1, thenUnix, "new"), func(r *Result) { r.PullRequests = nil }},
		"issue closed":         {issueLabelled(7, thenUnix, "new"), func(r *Result) { r.Issues = nil }},
		"another repo's pull":  {prLabelled(ForgeGitHub, 1, thenUnix, "new"), func(r *Result) { r.PullRequests = r.PullRequests[1:] }},
		"another repo's issue": {issueLabelled(7, thenUnix, "new"), func(r *Result) { r.Issues = r.Issues[1:] }},
	} {
		t.Run(name, func(t *testing.T) {
			got, eff := apply(labelBoard(t, tc.fact), labelRead(6, tc.edit), applyNow)

			assert.Empty(t, eff.compared)
			assert.Empty(t, got.pending, "the read answered, so nothing waits for another")
			assert.Empty(t, got.comparedPullRequestLabels)
			assert.Empty(t, got.comparedIssueLabels)
		})
	}
}

func TestApply_ALabelSetIsComparedOnce(t *testing.T) {
	got, _ := apply(labelBoard(t, prLabelled(ForgeGitHub, 1, thenUnix, "read")), labelRead(6, nil), applyNow)

	assert.Empty(t, got.pending)
}

func TestApply_ALabelSetWaitsForAReadThatCanAnswerForIt(t *testing.T) {
	for name, read := range map[string]change{
		"a read that began before it arrived": labelRead(5, nil),
		"a read that skipped the repo":        labelRead(6, func(r *Result) { r.Unchanged = []string{"o/a"} }),
		"a read that no longer lists the pull requests": labelRead(6, func(r *Result) {
			r.FailedRepos = []FailedRepo{{FullName: "o/a", PullRequests: true}}
		}),
		"a scoped read of another repo": repoRead{forge: ForgeGitHub, seq: 6, fullName: "o/b", branchOK: true},
		"a scoped read without the pull requests and branch": repoRead{
			forge: ForgeGitHub, seq: 6, fullName: "o/a", pullRequests: []PullRequest{{Forge: ForgeGitHub, Repo: "o/a", Number: 1, Labels: labelsOf("x")}},
		},
	} {
		t.Run(name, func(t *testing.T) {
			got, eff := apply(labelBoard(t, prLabelled(ForgeGitHub, 1, thenUnix, "new")), read, applyNow)

			assert.Empty(t, eff.compared)
			assert.Len(t, got.pending, 1)
		})
	}
}

// A pull request's labels need the pull requests and the branch read, an
// issue's only the issues: the other part failing leaves each answerable.
func TestApply_ALabelSetWaitsOnlyForTheListingItIsComparedWith(t *testing.T) {
	issuesFailed := labelRead(6, func(r *Result) { r.FailedRepos = []FailedRepo{{FullName: "o/a", Issues: true}} })
	pullsFailed := labelRead(6, func(r *Result) { r.FailedRepos = []FailedRepo{{FullName: "o/a", PullRequests: true}} })
	pull, issue := prLabelled(ForgeGitHub, 1, thenUnix, "new"), issueLabelled(7, thenUnix, "new")

	_, eff := apply(labelBoard(t, pull), issuesFailed, applyNow)
	assert.Len(t, eff.compared, 1)
	_, eff = apply(labelBoard(t, issue), pullsFailed, applyNow)
	assert.Len(t, eff.compared, 1)
	got, eff := apply(labelBoard(t, issue), issuesFailed, applyNow)
	assert.Empty(t, eff.compared)
	assert.Len(t, got.pending, 1)
}

func TestApply_AScopedReadComparesALabelSetOnlyWithTheListingsItRead(t *testing.T) {
	scoped := repoRead{
		forge: ForgeGitHub, seq: 6, fullName: "o/a", branchOK: true,
		pullRequests: []PullRequest{{Forge: ForgeGitHub, Repo: "o/a", Number: 1, Labels: labelsOf("read")}},
		issues:       []Issue{{Forge: ForgeGitHub, Repo: "o/a", Number: 7, Labels: labelsOf("read")}},
	}

	got, eff := apply(labelBoard(t, prLabelled(ForgeGitHub, 1, thenUnix, "new"), issueLabelled(7, thenUnix, "new")), scoped, applyNow)

	require.Len(t, eff.compared, 2)
	assert.Empty(t, got.pending)

	noBranch := scoped
	noBranch.branchOK = false
	got, eff = apply(labelBoard(t, prLabelled(ForgeGitHub, 1, thenUnix, "new")), noBranch, applyNow)
	assert.Empty(t, eff.compared)
	assert.Len(t, got.pending, 1)
}

func TestApply_TheNewestStatementOfALabelSetIsTheOneKept(t *testing.T) {
	old, now := prLabelled(ForgeGitHub, 1, thenUnix, "old"), prLabelled(ForgeGitHub, 1, thenUnix+60, "read")

	for name, tc := range map[string]struct {
		order []Fact
		want  string
	}{
		"later after earlier": {[]Fact{old, now}, "read"},
		"earlier after later": {[]Fact{now, old}, "read"},
		"a copy":              {[]Fact{old, old}, "old"},
		"a copy in another order": {
			[]Fact{prLabelled(ForgeGitHub, 1, thenUnix, "b", "a"), prLabelled(ForgeGitHub, 1, thenUnix, "a", "b")}, "a, b",
		},
		"unstated, then dated": {[]Fact{prLabelled(ForgeGitHub, 1, 0, "undated"), old}, "old"},
		"dated, then unstated": {[]Fact{old, prLabelled(ForgeGitHub, 1, 0, "undated")}, "old"},
	} {
		t.Run(name, func(t *testing.T) {
			b := labelBoard(t, tc.order...)
			require.Len(t, b.pending, 1)

			read := labelRead(6, func(r *Result) { r.PullRequests[0].Labels = labelsOf("a", "b", "old", "read") })
			_, eff := apply(b, read, applyNow)

			require.Len(t, eff.compared, 1)
			assert.Equal(t, tc.want, eff.compared[0].Stated)
		})
	}
}

// The same time with other labels can't be put in order, so it is not compared.
func TestApply_TwoStatementsOfALabelSetAtTheSameTimeAreNotCompared(t *testing.T) {
	a, c := prLabelled(ForgeGitHub, 1, thenUnix, "a"), prLabelled(ForgeGitHub, 1, thenUnix, "read")

	for name, order := range map[string][]Fact{"first then second": {a, c}, "second then first": {c, a}} {
		t.Run(name, func(t *testing.T) {
			b := labelBoard(t, order...)
			require.Len(t, b.pending, 1)

			got, eff := apply(b, labelRead(6, nil), applyNow)

			assert.Empty(t, eff.compared)
			assert.Empty(t, got.pending)
		})
	}
}

// A pair is answered only by a read that began after both of its statements,
// whichever order they were noted in.
func TestApply_AnUnorderablePairOfLabelSetsIsNotAnsweredByAReadThatBeganBetweenThem(t *testing.T) {
	for name, seqs := range map[string][2]uint64{"newer delivery last": {5, 8}, "older delivery last": {8, 5}} {
		t.Run(name, func(t *testing.T) {
			b := factBoard()
			b, _ = apply(b, factArrived{fact: prLabelled(ForgeGitHub, 1, thenUnix, "a"), seq: seqs[0]}, applyNow)
			b, _ = apply(b, factArrived{fact: prLabelled(ForgeGitHub, 1, thenUnix, "b"), seq: seqs[1]}, applyNow)

			b, eff := apply(b, labelRead(6, nil), applyNow)
			assert.Empty(t, eff.compared)
			require.Len(t, b.pending, 1, "the read began before one of the statements, so it leaves the pair waiting")

			b, _ = apply(b, labelRead(9, nil), applyNow)
			assert.Empty(t, b.pending)
		})
	}
}

// The same labels said again at a later time are the newest statement: they
// take the time and the delivery's place, so a read that began between the two
// deliveries no longer answers for it.
func TestApply_ALaterStatementOfTheSameLabelsRefreshesItsTimeAndPlace(t *testing.T) {
	b := factBoard()
	b, _ = apply(b, factArrived{fact: prLabelled(ForgeGitHub, 1, thenUnix, "read"), seq: 5}, applyNow)
	b, _ = apply(b, factArrived{fact: prLabelled(ForgeGitHub, 1, thenUnix+60, "read"), seq: 8}, applyNow)

	require.Len(t, b.pending, 1)
	assert.Equal(t, thenUnix+60, b.pending[0].fact.At)
	assert.Equal(t, uint64(8), b.pending[0].seq)

	b, eff := apply(b, labelRead(6, nil), applyNow)
	assert.Empty(t, eff.compared)
	assert.Len(t, b.pending, 1)
}

// Statements of one number in another repository, forge or kind keep their own
// place.
func TestApply_LabelStatementsOfOtherSubjectsAreKeptApart(t *testing.T) {
	other := prLabelled(ForgeGitHub, 1, thenUnix, "x")
	other.Repo = "o/b"
	b := labelBoard(t,
		prLabelled(ForgeGitHub, 1, thenUnix, "x"),
		prLabelled(ForgeGitHub, 2, thenUnix, "x"),
		prLabelled(ForgeForgejo, 1, thenUnix, "x"),
		issueLabelled(1, thenUnix, "x"),
		other,
	)

	assert.Len(t, b.pending, 5)
}

// comparedLabels is a board that compared o/a's pull request #1 labelled "read"
// at thenUnix.
func comparedLabels(t *testing.T) board {
	t.Helper()
	b, eff := apply(labelBoard(t, prLabelled(ForgeGitHub, 1, thenUnix, "read")), labelRead(6, nil), applyNow)
	require.Len(t, eff.compared, 1)
	require.Empty(t, b.pending)

	return b
}

func TestApply_ALabelSetDeliveredAgainIsComparedOnce(t *testing.T) {
	for name, tc := range map[string]struct {
		labels  []string
		at      int64
		pending bool
	}{
		"the same":                     {[]string{"read"}, thenUnix, false},
		"an older one saying the same": {[]string{"read"}, thenUnix - 60, false},
		"an older one saying another":  {[]string{"old"}, thenUnix - 60, false},
		"another at the same time":     {[]string{"other"}, thenUnix, false},
		"unstated, saying another":     {[]string{"other"}, 0, false},
		"a newer one saying the same":  {[]string{"read"}, thenUnix + 60, true},
		"a newer one saying another":   {[]string{"other"}, thenUnix + 60, true},
		"a newer one emptied":          {nil, thenUnix + 60, true},
	} {
		t.Run(name, func(t *testing.T) {
			b, _ := apply(comparedLabels(t), factArrived{fact: prLabelled(ForgeGitHub, 1, tc.at, tc.labels...), seq: 7}, applyNow.Add(time.Hour))

			assert.Equal(t, tc.pending, len(b.pending) == 1)
		})
	}
}

// A later set waiting for a read is not displaced by a copy of an older one
// that was compared: the read would then be set against the wrong labels and
// differ for no reason.
func TestApply_ACopyOfAComparedLabelSetDoesNotReplaceANewerOneWaiting(t *testing.T) {
	b, _ := apply(comparedLabels(t), factArrived{fact: prLabelled(ForgeGitHub, 1, thenUnix+60, "newer"), seq: 7}, applyNow)
	b, _ = apply(b, factArrived{fact: prLabelled(ForgeGitHub, 1, thenUnix, "read"), seq: 7}, applyNow)

	require.Len(t, b.pending, 1)
	assert.Equal(t, "newer", b.pending[0].fact.Labels)

	_, eff := apply(b, labelRead(9, func(r *Result) { r.PullRequests[0].Labels = labelsOf("newer") }), applyNow)
	require.Len(t, eff.compared, 1)
	assert.False(t, eff.compared[0].Differs)
}

func TestApply_AComparedLabelSetOnlyHoldsBackItsOwnSubject(t *testing.T) {
	other := prLabelled(ForgeGitHub, 1, thenUnix, "read")
	other.Repo = "o/b"
	for name, f := range map[string]Fact{
		"another number": prLabelled(ForgeGitHub, 2, thenUnix, "read"),
		"another forge":  prLabelled(ForgeForgejo, 1, thenUnix, "read"),
		"another repo":   other,
		"an issue":       issueLabelled(1, thenUnix, "read"),
	} {
		t.Run(name, func(t *testing.T) {
			b, _ := apply(comparedLabels(t), factArrived{fact: f, seq: 7}, applyNow.Add(time.Hour))

			assert.Len(t, b.pending, 1)
		})
	}
}

// Two statements at one time are forgotten unseen once a read has passed them,
// and a redelivery of either must not then be compared as if it stood alone.
func TestApply_ARedeliveryOfAnUnorderablePairOfLabelSetsIsNotComparedAfterwards(t *testing.T) {
	a, c := prLabelled(ForgeGitHub, 1, thenUnix, "a"), prLabelled(ForgeGitHub, 1, thenUnix, "read")

	for name, again := range map[string]Fact{"first side": a, "second side": c} {
		t.Run(name, func(t *testing.T) {
			b, eff := apply(labelBoard(t, a, c), labelRead(6, nil), applyNow)
			require.Empty(t, eff.compared)

			b, _ = apply(b, factArrived{fact: again, seq: 7}, applyNow)

			assert.Empty(t, b.pending)
		})
	}
}

func TestApply_ACopyOfAComparedLabelSetADayLaterIsComparedAsNew(t *testing.T) {
	copyOf := factArrived{fact: prLabelled(ForgeGitHub, 1, thenUnix, "read"), seq: 7}

	b, _ := apply(comparedLabels(t), copyOf, applyNow.Add(pendingLife))
	assert.Len(t, b.pending, 1)

	b, _ = apply(comparedLabels(t), copyOf, applyNow.Add(pendingLife-time.Second))
	assert.Empty(t, b.pending)
}

func TestApply_ARedeliveryOfAnUnorderablePairOfLabelSetsADayLaterIsComparedAsNew(t *testing.T) {
	b, _ := apply(labelBoard(t, prLabelled(ForgeGitHub, 1, thenUnix, "a"), prLabelled(ForgeGitHub, 1, thenUnix, "b")), labelRead(6, nil), applyNow)

	b, _ = apply(b, factArrived{fact: prLabelled(ForgeGitHub, 1, thenUnix, "a"), seq: 7}, applyNow.Add(pendingLife))

	assert.Len(t, b.pending, 1)
}

func TestApply_ALabelSetWaitingADayIsForgotten(t *testing.T) {
	b := labelBoard(t, prLabelled(ForgeGitHub, 1, thenUnix, "new"))

	got, eff := apply(b, labelRead(6, nil), applyNow.Add(pendingLife))

	assert.Empty(t, eff.compared)
	assert.Empty(t, got.pending)
}

func TestApply_ABurstOfLabelSetsKeepsOtherPendingFactsAndEachOther(t *testing.T) {
	comment := fact(FactComment)
	comment.Number, comment.At = 5, thenUnix
	b := labelBoard(t, push("feature", factSHA, ""), issueLabelled(7, thenUnix, "new"), comment)
	// The other three are in the room already, so the label class has room for
	// maxPendingFacts of its own and the bound is hit at the 1000th.
	for i := range maxPendingFacts + 5 {
		b, _ = apply(b, factArrived{fact: prLabelled(ForgeGitHub, i+100, thenUnix, "x"), seq: 5}, applyNow)
		if i+1 >= maxPendingFacts {
			require.Equal(t, maxPendingFacts, pendingByKind(b)[FactPullRequestLabels], "after insert %d", i)
		}
	}

	assert.Equal(t, map[FactKind]int{FactPush: 1, FactIssueLabels: 1, FactComment: 1, FactPullRequestLabels: maxPendingFacts}, pendingByKind(b))
	pending := func(number int) bool {
		return slices.ContainsFunc(b.pending, func(p pendingFact) bool {
			return p.fact.Kind == FactPullRequestLabels && p.fact.Number == number
		})
	}
	for n := 100; n < 105; n++ {
		assert.False(t, pending(n), "the oldest, #%d, is evicted", n)
	}
	assert.True(t, pending(105), "the first one kept")
	assert.True(t, pending(100+maxPendingFacts+4), "the newest")
}

func TestApply_ABurstOfOtherFactsKeepsAPendingLabelSet(t *testing.T) {
	b := labelBoard(t, prLabelled(ForgeGitHub, 1, thenUnix, "new"), issueLabelled(7, thenUnix, "new"))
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
	assert.Equal(t, 1, got[FactPullRequestLabels])
	assert.Equal(t, 1, got[FactIssueLabels])
}

func TestApply_ComparedLabelSetsAreBoundedPrunedAndApartFromOthers(t *testing.T) {
	b := comparedLabels(t)
	for i := range maxComparedFacts + 5 {
		b.rememberComparedLabels(pendingFact{fact: prLabelled(ForgeGitHub, i+100, thenUnix, "x"), at: applyNow}, applyNow)
		require.LessOrEqual(t, len(b.comparedPullRequestLabels), maxComparedFacts)
		if i >= maxComparedFacts {
			require.Len(t, b.comparedPullRequestLabels, maxComparedFacts,
				"passing the bound drops exactly one record, the oldest, every time")
		}
	}
	assert.Len(t, b.comparedPullRequestLabels, maxComparedFacts)
	// The board held one record before the burst, so six went: it, then 100 to 104.
	assert.False(t, b.alreadyComparedLabels(prLabelled(ForgeGitHub, 100, thenUnix, "x"), applyNow),
		"the oldest record went when the bound was passed, so a copy of its delivery is compared again")
	assert.False(t, b.alreadyComparedLabels(prLabelled(ForgeGitHub, 100+4, thenUnix, "x"), applyNow))
	assert.True(t, b.alreadyComparedLabels(prLabelled(ForgeGitHub, 100+5, thenUnix, "x"), applyNow),
		"the oldest record that stays is the one after the last dropped")
	assert.True(t, b.alreadyComparedLabels(prLabelled(ForgeGitHub, 100+maxComparedFacts+4, thenUnix, "x"), applyNow),
		"the newest record stays, so a copy of its delivery is still dropped")
	assert.Empty(t, b.comparedIssueLabels, "a burst of pull request labels leaves the issue ones alone")
	assert.Empty(t, b.comparedStates)
	assert.Empty(t, b.comparedIssueStates)
	assert.Empty(t, b.comparedComments)
	assert.Empty(t, b.compared)

	b.rememberComparedLabels(pendingFact{fact: prLabelled(ForgeGitHub, 1, thenUnix, "x"), at: applyNow.Add(pendingLife)}, applyNow.Add(pendingLife))
	assert.Len(t, b.comparedPullRequestLabels, 1)
}

func TestApply_AComparedIssueLabelSetIsKeptApartFromPullRequestOnes(t *testing.T) {
	var b board
	b.rememberComparedLabels(pendingFact{fact: issueLabelled(7, thenUnix, "x"), at: applyNow}, applyNow)
	b.rememberComparedLabels(pendingFact{fact: issueLabelled(7, thenUnix+60, "y"), at: applyNow}, applyNow)

	assert.Empty(t, b.comparedPullRequestLabels)
	require.Len(t, b.comparedIssueLabels, 1)
	assert.Equal(t, "y", b.comparedIssueLabels[0].fact.Labels)
}

func TestComparedOnly_LabelSetsAreShownNowhere(t *testing.T) {
	assert.True(t, comparedOnly(FactPullRequestLabels))
	assert.True(t, comparedOnly(FactIssueLabels))
}

func TestAggregator_ADeliveredLabelSetIsRememberedOnce(t *testing.T) {
	agg := NewAggregator(nil)

	agg.Delivered(RepoChange{Forge: ForgeGitHub, Repo: "o/a", Facts: []Fact{
		{Kind: FactPullRequestChanged, Forge: ForgeGitHub, Repo: "o/a", Number: 1},
		prLabelled(ForgeGitHub, 1, thenUnix, "new"),
	}})

	assert.Equal(t, map[FactKind]int{FactPullRequestLabels: 1}, pendingByKind(agg.board))
}

// Label comparisons count under their own kinds, per forge, and add to no other
// kind's count, so a run of them can't make a push or a review trusted.
func TestRecordComparisons_ALabelSetCountsOnlyUnderItself(t *testing.T) {
	a := NewAggregator(nil)
	pull, issue := prLabelled(ForgeGitHub, 1, thenUnix, "a"), issueLabelled(7, thenUnix, "a")
	a.recordComparisons([]Comparison{
		{Fact: pull, Row: ItemPullRequest, Stated: "a", Read: "a"},
		{Fact: pull, Row: ItemPullRequest, Stated: "a", Read: "b", Differs: true},
		{Fact: issue, Row: ItemIssueRow, Stated: "a", Read: "a"},
	})

	assert.Equal(t, FactComparisonCount{Agreed: 1, Differed: 1}, a.FactComparisons(ForgeGitHub, FactPullRequestLabels))
	assert.Equal(t, FactComparisonCount{Agreed: 1}, a.FactComparisons(ForgeGitHub, FactIssueLabels))
	assert.Equal(t, FactComparisonCount{}, a.FactComparisons(ForgeForgejo, FactPullRequestLabels))
	for _, kind := range []FactKind{FactPush, factPushHead, FactReview, factReviewVerdict, FactComment, FactVisibility, FactPullRequestChanged, FactIssueChanged} {
		assert.Equal(t, FactComparisonCount{}, a.FactComparisons(ForgeGitHub, kind))
	}
}

// A fact built by hand may list its names out of order: it is still the set.
func TestPendingFact_CompareLabelsReadsAnUnorderedStatementAsASet(t *testing.T) {
	f := prLabelled(ForgeGitHub, 1, thenUnix)
	f.Labels = "b\na\na"
	prs := []PullRequest{{Forge: ForgeGitHub, Repo: "o/a", Number: 1, Labels: labelsOf("a", "b")}}

	got := pendingFact{fact: f}.compareLabels(prs, nil)

	require.Len(t, got, 1)
	assert.False(t, got[0].Differs)
}
