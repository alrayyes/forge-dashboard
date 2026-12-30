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

// allKindsSource answers a full Fetch with one row of each kind per repo it
// lists. When held, it reads the list first and answers only once released, as
// a slow account-wide fetch does.
type allKindsSource struct {
	mu      sync.Mutex
	repos   []string
	started chan struct{}
	release chan struct{}
}

func (s *allKindsSource) Forge() dashboard.Forge { return dashboard.ForgeGitHub }

func (s *allKindsSource) Fetch(context.Context) dashboard.Result {
	s.mu.Lock()
	repos, started, release := s.repos, s.started, s.release
	s.started, s.release = nil, nil
	s.mu.Unlock()
	if started != nil {
		close(started)
		<-release
	}

	res := dashboard.Result{Health: dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true, RepoCount: len(repos)}}
	for _, repo := range repos {
		res.PullRequests = append(res.PullRequests, dashboard.PullRequest{Forge: dashboard.ForgeGitHub, Repo: repo, Number: 1})
		res.Issues = append(res.Issues, dashboard.Issue{Forge: dashboard.ForgeGitHub, Repo: repo, Number: 2})
		res.Repos = append(res.Repos, dashboard.Repo{Forge: dashboard.ForgeGitHub, FullName: repo})
		res.MainBranches = append(res.MainBranches, dashboard.MainBranch{Forge: dashboard.ForgeGitHub, FullName: repo, Branch: "main"})
	}

	return res
}

// hold makes the next Fetch wait, and returns when it has read and how to let
// it answer.
func (s *allKindsSource) hold() (started <-chan struct{}, release func()) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.started, s.release = make(chan struct{}), make(chan struct{})
	ch := s.release

	return s.started, func() { close(ch) }
}

func deletedAggregator(t *testing.T, opts ...dashboard.AggregatorOption) (*dashboard.Aggregator, *allKindsSource) {
	t.Helper()
	src := &allKindsSource{repos: []string{"demo-lab/portal", "demo-lab/keep"}}
	agg := dashboard.NewAggregator([]dashboard.Source{src}, opts...)
	agg.Refresh(t.Context())

	return agg, src
}

func deletion() dashboard.RepoChange {
	return dashboard.RepoChange{Forge: dashboard.ForgeGitHub, Repo: "demo-lab/portal", Relisted: true, Deleted: true}
}

// rowRepos names the repo of every row, by the list it is in.
func rowRepos(snap dashboard.Snapshot) map[string][]string {
	rows := map[string][]string{}
	for _, pr := range snap.PullRequests {
		rows["pull requests"] = append(rows["pull requests"], pr.Repo)
	}
	for _, issue := range snap.Issues {
		rows["issues"] = append(rows["issues"], issue.Repo)
	}
	for _, repo := range snap.Repos {
		rows["repos"] = append(rows["repos"], repo.FullName)
	}
	for _, branch := range snap.MainBranches {
		rows["branches"] = append(rows["branches"], branch.FullName)
	}

	return rows
}

func onlyKeep() map[string][]string {
	keep := []string{"demo-lab/keep"}

	return map[string][]string{"pull requests": keep, "issues": keep, "repos": keep, "branches": keep}
}

// A deleted repository's rows leave at once, without waiting for the full
// refresh the delivery also asks for (#9210).
func TestAggregator_Delivered_ADeletedRepositorysRowsLeaveAtOnce(t *testing.T) {
	t.Parallel()

	agg, _ := deletedAggregator(t)
	updates, unsubscribe := agg.Subscribe()
	defer unsubscribe()

	agg.Delivered(deletion())

	t.Run("from the snapshot", func(t *testing.T) {
		t.Parallel()
		assert.Equal(t, onlyKeep(), rowRepos(agg.Get()))
	})
	t.Run("and subscribers are told", func(t *testing.T) {
		t.Parallel()
		select {
		case snap := <-updates:
			assert.Equal(t, onlyKeep(), rowRepos(snap))
		case <-time.After(time.Second):
			t.Fatal("no snapshot sent")
		}
	})
}

// Another change to which repositories there are leaves the rows to the full
// refresh.
func TestAggregator_Delivered_ARelistedRepositoryKeepsItsRows(t *testing.T) {
	t.Parallel()

	agg, _ := deletedAggregator(t)

	agg.Delivered(dashboard.RepoChange{Forge: dashboard.ForgeGitHub, Repo: "demo-lab/portal", Relisted: true})

	assert.Len(t, agg.Get().Repos, 2)
}

// A full refresh that read the repository before it was deleted doesn't bring
// it back, however long it takes to answer.
func TestAggregator_AFullRefreshBegunBeforeADeletionDoesNotRestoreTheRepository(t *testing.T) {
	t.Parallel()

	for name, window := range map[string]time.Duration{"inside the settle window": time.Hour, "past the settle window": time.Nanosecond} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			agg, src := deletedAggregator(t, dashboard.WithSettleWindow(window))
			started, release := src.hold()
			done := make(chan struct{})
			go func() {
				defer close(done)
				agg.Refresh(t.Context())
			}()
			<-started

			agg.Delivered(deletion())
			release()
			<-done

			assert.Equal(t, onlyKeep(), rowRepos(agg.Get()))
		})
	}
}

// The forge may still list the repository just after saying it was deleted.
// A repository of the same name listed past the settle window is a new one.
func TestAggregator_ADeletedRepositoryStillListed(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct {
		window time.Duration
		repos  int
	}{
		"stays off inside the settle window": {window: time.Hour, repos: 1},
		"shows again past it":                {window: time.Nanosecond, repos: 2},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			agg, _ := deletedAggregator(t, dashboard.WithSettleWindow(tc.window))
			agg.Delivered(deletion())

			agg.Refresh(t.Context())

			require.NotEmpty(t, agg.Get().Repos)
			assert.Len(t, agg.Get().Repos, tc.repos)
		})
	}
}
