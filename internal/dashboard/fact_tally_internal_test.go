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
		{Forge: ForgeGitHub, Kind: FactPush, Agreed: 1, Differed: 2, DifferedFields: []FieldDifference{{"commit", 2}}},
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
		{FactPush, ItemPullRequest, "commit"},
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
