package dashboard_test

import (
	"context"
	"sync"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// issueSource lists whatever issues and pull requests it is told to, so a test
// can play a forge that goes on listing a closed issue for a while.
type issueSource struct {
	mu     sync.Mutex
	issues []dashboard.Issue
	prs    []dashboard.PullRequest
	// issuesFail makes a full read fail to list the repository's issues.
	issuesFail bool
}

func (s *issueSource) Forge() dashboard.Forge { return dashboard.ForgeGitHub }

func (s *issueSource) Fetch(context.Context) dashboard.Result {
	s.mu.Lock()
	defer s.mu.Unlock()

	res := dashboard.Result{
		Health:       dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true},
		Repos:        []dashboard.Repo{{Forge: dashboard.ForgeGitHub, FullName: "o/r"}},
		Issues:       append([]dashboard.Issue(nil), s.issues...),
		PullRequests: append([]dashboard.PullRequest(nil), s.prs...),
	}
	if s.issuesFail {
		res.Issues = nil
		res.FailedRepos = []dashboard.FailedRepo{{FullName: "o/r", Issues: true}}
	}

	return res
}

func (s *issueSource) FetchRepo(context.Context, string, string, string) ([]dashboard.PullRequest, []dashboard.Issue, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	return append([]dashboard.PullRequest(nil), s.prs...), append([]dashboard.Issue(nil), s.issues...), nil
}

func (s *issueSource) list(numbers ...int) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.issues = nil
	for _, n := range numbers {
		s.issues = append(s.issues, dashboard.Issue{Forge: dashboard.ForgeGitHub, Repo: "o/r", Number: n})
	}
}

func boardIssueNumbers(snap dashboard.Snapshot) []int {
	out := []int{}
	for _, i := range snap.Issues {
		out = append(out, i.Number)
	}

	return out
}

// issueFact is a fact about the first issue.
func issueFact(kind dashboard.FactKind) dashboard.Fact {
	return dashboard.Fact{Kind: kind, Forge: dashboard.ForgeGitHub, Repo: "o/r", Number: 1}
}

func TestAggregator_Report_IssueClosed(t *testing.T) {
	t.Parallel()

	t.Run("takes the issue off the board and says what it linked", func(t *testing.T) {
		t.Parallel()
		src := &issueSource{prs: []dashboard.PullRequest{
			{Forge: dashboard.ForgeGitHub, Repo: "o/r", Number: 7, ClosesIssues: []dashboard.IssueRef{{Repo: "o/r", Number: 1}}},
			{Forge: dashboard.ForgeGitHub, Repo: "o/r", Number: 8},
		}}
		src.list(1, 2)
		agg := dashboard.NewAggregator([]dashboard.Source{src})
		agg.Refresh(t.Context())

		fetch := agg.Report(issueFact(dashboard.FactIssueClosed))

		assert.Equal(t, []int{2}, boardIssueNumbers(agg.Get()))
		assert.Equal(t, []dashboard.Item{{Kind: dashboard.ItemPullRequest, Repo: "o/r", Number: 7}}, fetch)
	})

	t.Run("keeps it off while a full read still lists it", func(t *testing.T) {
		t.Parallel()
		src := &issueSource{}
		src.list(1, 2)
		agg := dashboard.NewAggregator([]dashboard.Source{src})
		agg.Refresh(t.Context())
		agg.Report(issueFact(dashboard.FactIssueClosed))

		agg.Refresh(t.Context())

		assert.Equal(t, []int{2}, boardIssueNumbers(agg.Get()))
	})

	t.Run("keeps it off while a scoped read still lists it", func(t *testing.T) {
		t.Parallel()
		src := &issueSource{}
		src.list(1, 2)
		agg := dashboard.NewAggregator([]dashboard.Source{src})
		agg.Refresh(t.Context())
		agg.Report(issueFact(dashboard.FactIssueClosed))

		require.True(t, agg.RefreshRepo(t.Context(), dashboard.ForgeGitHub, "o", "r", "o/r"))

		assert.Equal(t, []int{2}, boardIssueNumbers(agg.Get()))
	})

	t.Run("lets it back once a later read stops listing it and lists it again", func(t *testing.T) {
		t.Parallel()
		src := &issueSource{}
		src.list(1, 2)
		agg := dashboard.NewAggregator([]dashboard.Source{src})
		agg.Refresh(t.Context())
		agg.Report(issueFact(dashboard.FactIssueClosed))
		src.list(2)
		agg.Refresh(t.Context())

		src.list(1, 2)
		agg.Refresh(t.Context())

		assert.Equal(t, []int{1, 2}, boardIssueNumbers(agg.Get()))
	})

	t.Run("a reopened fact lifts the hold", func(t *testing.T) {
		t.Parallel()
		src := &issueSource{}
		src.list(1, 2)
		agg := dashboard.NewAggregator([]dashboard.Source{src})
		agg.Refresh(t.Context())
		agg.Report(issueFact(dashboard.FactIssueClosed))

		agg.Report(issueFact(dashboard.FactIssueReopened))
		agg.Refresh(t.Context())

		assert.Equal(t, []int{1, 2}, boardIssueNumbers(agg.Get()))
	})

	t.Run("leaves a pull request of the same number alone", func(t *testing.T) {
		t.Parallel()
		src := &issueSource{prs: []dashboard.PullRequest{{Forge: dashboard.ForgeGitHub, Repo: "o/r", Number: 5}}}
		src.list(1)
		agg := dashboard.NewAggregator([]dashboard.Source{src})
		agg.Refresh(t.Context())

		agg.Report(issueFact(dashboard.FactIssueClosed))

		assert.Equal(t, []int{5}, numbers(agg.Get()))
	})

	t.Run("a read that could not list issues does not end the hold", func(t *testing.T) {
		t.Parallel()
		src := &issueSource{}
		src.list(1, 2)
		agg := dashboard.NewAggregator([]dashboard.Source{src})
		agg.Refresh(t.Context())
		agg.Report(issueFact(dashboard.FactIssueClosed))
		src.mu.Lock()
		src.issuesFail = true
		src.mu.Unlock()
		agg.Refresh(t.Context())

		src.mu.Lock()
		src.issuesFail = false
		src.mu.Unlock()
		agg.Refresh(t.Context())

		assert.Equal(t, []int{2}, boardIssueNumbers(agg.Get()))
	})
}

func TestAggregator_Report_IssueClosedHold(t *testing.T) {
	t.Parallel()

	held := func(t *testing.T) (*dashboard.Aggregator, *issueSource) {
		t.Helper()
		src := &issueSource{}
		src.list(1, 2)
		agg := dashboard.NewAggregator([]dashboard.Source{src})
		agg.Refresh(t.Context())
		agg.Report(issueFact(dashboard.FactIssueClosed))
		require.Equal(t, []int{2}, boardIssueNumbers(agg.Get()), "the close should start the hold")

		return agg, src
	}

	t.Run("keeps it off across reads that begin after the close and still list it", func(t *testing.T) {
		t.Parallel()
		agg, _ := held(t)
		agg.Refresh(t.Context())

		agg.Refresh(t.Context())

		assert.Equal(t, []int{2}, boardIssueNumbers(agg.Get()))
	})

	t.Run("lets it back once the window has passed, though a read still lists it", func(t *testing.T) {
		t.Parallel()
		src := &issueSource{}
		src.list(1, 2)
		agg := dashboard.NewAggregator([]dashboard.Source{src}, dashboard.WithSettleWindow(-time.Second))
		agg.Refresh(t.Context())
		agg.Report(issueFact(dashboard.FactIssueClosed))
		require.Equal(t, []int{2}, boardIssueNumbers(agg.Get()), "the close should start the hold")

		agg.Refresh(t.Context())

		assert.Equal(t, []int{1, 2}, boardIssueNumbers(agg.Get()))
	})

	t.Run("releases the hold when a later read no longer lists it", func(t *testing.T) {
		t.Parallel()
		agg, src := held(t)
		src.list(2)
		agg.Refresh(t.Context())

		src.list(1, 2)
		agg.Refresh(t.Context())

		assert.Equal(t, []int{1, 2}, boardIssueNumbers(agg.Get()))
	})
}
