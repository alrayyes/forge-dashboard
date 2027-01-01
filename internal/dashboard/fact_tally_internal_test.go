package dashboard

import (
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func comparison(kind FactKind, row ItemKindRow, differs bool) Comparison {
	return Comparison{Fact: Fact{Forge: ForgeGitHub, Kind: kind}, Row: row, Differs: differs}
}

func TestFactReport_NothingComparedListsNoKind(t *testing.T) {
	t.Parallel()

	got := NewAggregator(nil).FactReport()

	assert.NotNil(t, got.Comparisons)
	assert.Empty(t, got.Comparisons)
}

func TestFactReport_CountsPerForgeAndKindWithTheFieldsThatDiffered(t *testing.T) {
	t.Parallel()

	a := NewAggregator(nil)
	verdict := comparison(FactReview, ItemPullRequest, true)
	verdict.Fact.Verdict = VerdictApproved
	forgejo := comparison(FactPush, ItemMainBranch, false)
	forgejo.Fact.Forge = ForgeForgejo
	a.recordComparisons([]Comparison{
		comparison(FactPush, ItemPullRequest, false),
		comparison(FactPush, ItemMainBranch, true),
		comparison(FactPush, ItemMainBranch, true),
		forgejo,
		verdict,
		comparison(FactReview, ItemPullRequest, true),
		comparison(FactComment, ItemIssueRow, false),
	})

	assert.Equal(t, []FactKindCount{
		{Forge: ForgeForgejo, Kind: FactPush, Agreed: 1, DifferedFields: []FieldDifference{}},
		{Forge: ForgeGitHub, Kind: factIssueComment, Agreed: 1, DifferedFields: []FieldDifference{}},
		{
			Forge: ForgeGitHub, Kind: FactPush, Agreed: 1, Differed: 2,
			DifferedFields:   []FieldDifference{{"main commit", 2}},
			PullRequestHeads: &FactComparisonCount{Agreed: 1},
		},
		{Forge: ForgeGitHub, Kind: FactReview, Differed: 2, DifferedFields: []FieldDifference{{"lastCommentAt", 1}, {"verdict", 1}}},
	}, a.FactReport().Comparisons)
}

func TestFactReport_NamesTheFieldEachKindIsComparedBy(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		kind  FactKind
		row   ItemKindRow
		field string
	}{
		{FactPush, ItemPullRequest, "head commit"},
		{FactRelease, ItemMainBranch, "release"},
		{FactReleaseRemoved, ItemMainBranch, "release"},
		{FactAdvisory, ItemMainBranch, "severity"},
		{FactBranchRule, ItemPullRequest, "upToDate"},
		{FactVisibility, ItemRepository, "visibility"},
		{FactPullRequestLabels, ItemPullRequest, "labels"},
		{FactIssueLabels, ItemIssueRow, "labels"},
		{FactPullRequestTitle, ItemPullRequest, "title"},
		{FactIssueTitle, ItemIssueRow, "title"},
		{FactPullRequestClosed, ItemPullRequest, "state"},
		{FactPullRequestMerged, ItemPullRequest, "state"},
		{FactPullRequestReopened, ItemPullRequest, "state"},
		{FactIssueClosed, ItemIssueRow, "state"},
		{FactIssueReopened, ItemIssueRow, "state"},
		{FactComment, ItemPullRequest, "lastCommentAt"},
		{FactComment, ItemIssueRow, "updatedAt"},
		{FactRepository, ItemRepository, "repository"},
	} {
		assert.Equal(t, tc.field, comparedField(comparison(tc.kind, tc.row, true)), "%s on %s", tc.kind, tc.row)
	}
}

func TestFactReport_CountsCheckFactsAsTrustDoes(t *testing.T) {
	t.Parallel()

	a := NewAggregator(nil)
	a.checkFacts.record(checkFact(func(f *CheckFact) { f.Status = CheckStatusInProgress }), t0)
	read := func(status CheckStatus, attempt int64) {
		a.checkFacts.compare(ForgeGitHub, "o/r", "abc1234",
			[]Check{{Name: "test", RunID: 9, RunAttempt: attempt, Status: status}}, t0.Add(time.Minute), t0.Add(time.Minute))
	}
	read(CheckStatusInProgress, 1)
	read(CheckStatusInProgress, 1)
	read(CheckStatusQueued, 1)
	read(CheckStatusQueued, 2)

	assert.Equal(t, []FactKindCount{{
		Forge: ForgeGitHub, Kind: FactCheck, Agreed: 1, Differed: 1,
		DifferedFields: []FieldDifference{{"status", 1}},
	}}, a.FactReport().Comparisons)
}

func TestService_FactReportOutlivesASettingsSaveAndNotAReset(t *testing.T) {
	t.Parallel()

	s := NewService(time.Hour)
	began := s.FactReport().Since
	assert.WithinDuration(t, time.Now(), began, time.Minute)
	s.Ensure(t.Context(), []Source{connectedSource{"token:a"}})
	t.Cleanup(s.Stop)
	s.aggregator().recordComparisons([]Comparison{comparison(FactPush, ItemMainBranch, false)})

	s.Ensure(t.Context(), []Source{connectedSource{"token:a"}})

	require.Len(t, s.FactReport().Comparisons, 1)
	assert.Equal(t, began, s.FactReport().Since)
	assert.Equal(t, FactComparisonCount{Agreed: 1}, s.aggregator().FactComparisons(ForgeGitHub, FactPush),
		"trust rests on the same counts")

	s.Stop()
	require.Len(t, s.FactReport().Comparisons, 1, "read without a running aggregator")

	s.Reset()
	assert.Empty(t, s.FactReport().Comparisons)
	assert.True(t, s.FactReport().Since.After(began))
}

func TestFactReport_NamesWhichRowAPushDifferedOnAndWhetherTheReadWasBehind(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct {
		row    ItemKindRow
		base   bool
		behind bool
		field  string
	}{
		"a head":          {ItemPullRequest, false, false, "head commit"},
		"a head, behind":  {ItemPullRequest, false, true, "head commit behind"},
		"a base":          {ItemPullRequest, true, false, "base commit"},
		"a base, behind":  {ItemPullRequest, true, true, "base commit behind"},
		"the main branch": {ItemMainBranch, false, false, "main commit"},
		"main, behind":    {ItemMainBranch, false, true, "main commit behind"},
	} {
		c := comparison(FactPush, tc.row, true)
		c.Base, c.Behind = tc.base, tc.behind

		assert.Equal(t, tc.field, comparedField(c), name)
	}
}

func TestRetractComparisons_TakesBackWhatRecordComparisonsCounted(t *testing.T) {
	t.Parallel()

	head := comparison(FactPush, ItemPullRequest, true)
	head.Fact.Commit = "tip"
	base := head
	base.Base = true
	main := head
	main.Row = ItemMainBranch
	other := comparison(FactPush, ItemPullRequest, true)
	other.Fact.Commit = "another"
	agreed := comparison(FactPush, ItemPullRequest, false)

	a := NewAggregator(nil)
	a.recordComparisons([]Comparison{head, base, main, other, agreed})

	a.retractComparisons([]Comparison{head, base, main})

	assert.Equal(t, FactComparisonCount{Agreed: 1, Differed: 1}, a.FactComparisons(ForgeGitHub, FactPush))
	assert.Equal(t, FactComparisonCount{Agreed: 1, Differed: 1}, a.FactComparisons(ForgeGitHub, factPushHead),
		"the push of the other tip still differs")
	assert.Equal(t, FactComparisonCount{}, a.FactComparisons(ForgeGitHub, factPushBase))
	assert.Equal(t, []FieldDifference{{"head commit", 1}}, a.FactReport().Comparisons[0].DifferedFields)
}

func TestRetractComparisons_LeavesAnAgreementCounted(t *testing.T) {
	t.Parallel()

	a := NewAggregator(nil)
	agreed := comparison(FactPush, ItemPullRequest, false)
	a.recordComparisons([]Comparison{agreed, comparison(FactPush, ItemPullRequest, true)})

	a.retractComparisons([]Comparison{agreed})

	assert.Equal(t, FactComparisonCount{Agreed: 1, Differed: 1}, a.FactComparisons(ForgeGitHub, FactPush))
}

func TestRetractComparisons_NeverCountsBelowNothing(t *testing.T) {
	t.Parallel()

	a := NewAggregator(nil)
	a.retractComparisons([]Comparison{comparison(FactPush, ItemPullRequest, true)})

	assert.Equal(t, FactComparisonCount{}, a.FactComparisons(ForgeGitHub, FactPush))
	assert.Empty(t, a.FactReport().Comparisons)
}

func TestReport_ANewerPushWithdrawsTheDifferenceTheLastReadCounted(t *testing.T) {
	t.Parallel()

	now := time.Now()
	first := push("feature", factSHA, "base")
	newer := push("feature", factOtherSHA, factSHA)
	b, _ := apply(factBoard(), factArrived{fact: first, seq: 5}, now)
	b, eff := apply(b, headAt(7, factOtherSHA), now)
	require.True(t, eff.compared[0].Differs)
	a := NewAggregator(nil)
	a.board = b
	a.recordComparisons(eff.compared)
	require.Equal(t, 1, a.FactComparisons(ForgeGitHub, FactPush).Differed)

	a.Report(newer)

	assert.Equal(t, FactComparisonCount{}, a.FactComparisons(ForgeGitHub, FactPush))
	assert.Equal(t, FactComparisonCount{}, a.FactComparisons(ForgeGitHub, factPushHead))
}
