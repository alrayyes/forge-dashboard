package dashboard_test

import (
	"context"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// gatedBatchSource holds a full Fetch's answer back, as gatedFullFetchSource
// does, and answers the CI poll in one batch meanwhile.
type gatedBatchSource struct {
	*batchSource
	started chan struct{}
	release chan struct{}
}

func (g *gatedBatchSource) Fetch(ctx context.Context) dashboard.Result {
	result := g.batchSource.Fetch(ctx)
	if g.started != nil {
		close(g.started)
		<-g.release
	}

	return result
}

// A CI poll asks about single pull requests, so what a full refresh reads for
// the first time in the same repository must still be shown (#5261).
func TestAggregator_ACIPollDuringAFullRefreshKeepsItsNewRows(t *testing.T) {
	t.Parallel()

	pr := func(number int, title string, ci dashboard.CIStatus) dashboard.PullRequest {
		return dashboard.PullRequest{Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a", Number: number, Title: title, CI: ci}
	}
	src := &gatedBatchSource{batchSource: newBatchSource()}
	src.setRepo("alrayyes/a", []dashboard.PullRequest{pr(1, "running", dashboard.CIPending)})
	agg := dashboard.NewAggregator([]dashboard.Source{src})
	agg.Refresh(t.Context())

	// The full refresh reads a second pull request while the first is still
	// running its checks.
	src.setRepo("alrayyes/a", []dashboard.PullRequest{
		pr(1, "running", dashboard.CIPending),
		pr(2, "new", dashboard.CISuccess),
	})
	src.started, src.release = make(chan struct{}), make(chan struct{})
	done := make(chan struct{})
	go func() {
		defer close(done)
		agg.Refresh(t.Context())
	}()
	<-src.started

	src.answer = func([]dashboard.PullRequestRef) dashboard.PendingResult {
		return dashboard.PendingResult{Pulls: []dashboard.PullRequest{pr(1, "passed", dashboard.CISuccess)}}
	}
	agg.PollCI(t.Context())
	require.Equal(t, "passed", agg.Get().PullRequests[0].Title)

	close(src.release)
	<-done

	titles := map[int]string{}
	for _, got := range agg.Get().PullRequests {
		titles[got.Number] = got.Title
	}
	assert.Equal(t, map[int]string{1: "passed", 2: "new"}, titles)
}
