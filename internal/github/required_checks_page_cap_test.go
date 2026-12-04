package github_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// A commit with more pages of check runs than the cap costs no more requests
// than the cap allows (#5671).
func TestFetch_CheckRunsPastThePageCap_StopAtTheCap(t *testing.T) {
	p := &partialRequiredServer{protection: []string{"check"}, endlessRuns: true}
	srv := p.start(t)

	github.NewClient("test-token", "", srv.URL).Fetch(t.Context())

	assert.Equal(t, int32(github.MaxReportedPages), p.runPages.Load())
}

func TestFetch_StatusesPastThePageCap_StopAtTheCap(t *testing.T) {
	p := &partialRequiredServer{protection: []string{"check"}, pages: [][]string{{"check"}}, endlessStatuses: true}
	srv := p.start(t)

	github.NewClient("test-token", "", srv.URL).Fetch(t.Context())

	assert.Equal(t, int32(github.MaxReportedPages), p.statusPages.Load())
}

// Hitting the cap is an unknown, like a failed read: the rollup stands, and the
// commit is not remembered as complete, so the next refresh reads it again
// instead of claiming every required check reported.
func TestFetch_CheckRunsPastThePageCap_AreNeverMarkedComplete(t *testing.T) {
	p := &partialRequiredServer{protection: []string{"check"}, rulesets: []string{"check"}, endlessRuns: true}
	srv := p.start(t)
	client := github.NewClient("test-token", "", srv.URL)

	first := client.Fetch(t.Context())
	require.Len(t, first.PullRequests, 1)
	assert.Equal(t, dashboard.CISuccess, first.PullRequests[0].CI, "the rollup stands")
	client.Fetch(t.Context())

	assert.Equal(t, int32(2*github.MaxReportedPages), p.runPages.Load(), "the second refresh reads the commit again")
}

func TestFetch_StatusesPastThePageCap_AreNeverMarkedComplete(t *testing.T) {
	p := &partialRequiredServer{protection: []string{"check"}, rulesets: []string{"check"}, pages: [][]string{{"check"}}, endlessStatuses: true}
	srv := p.start(t)
	client := github.NewClient("test-token", "", srv.URL)

	client.Fetch(t.Context())
	client.Fetch(t.Context())

	assert.Equal(t, int32(2*github.MaxReportedPages), p.statusPages.Load(), "the second refresh reads the commit again")
}

// A commit that fits in the cap reads as before: every page, and complete.
func TestFetch_CheckRunsWithinThePageCap_ReadEveryPageAndComplete(t *testing.T) {
	pages := make([][]string, github.MaxReportedPages)
	for i := range pages {
		pages[i] = []string{"filler"}
	}
	pages[len(pages)-1] = []string{"deploy"}
	p := &partialRequiredServer{protection: []string{"deploy"}, rulesets: []string{"deploy"}, pages: pages}
	srv := p.start(t)
	client := github.NewClient("test-token", "", srv.URL)

	first := client.Fetch(t.Context())
	client.Fetch(t.Context())

	require.Len(t, first.PullRequests, 1)
	assert.Equal(t, dashboard.CISuccess, first.PullRequests[0].CI)
	assert.Equal(t, int32(github.MaxReportedPages), p.runPages.Load(), "every page once, then the commit is complete")
}

// The debug line names the commit and the endpoint, and carries no token and
// no response text.
func TestFetch_PageCapDebugLog_NamesTheCommitAndEndpointOnly(t *testing.T) {
	p := &partialRequiredServer{protection: []string{"check"}, endlessRuns: true}
	srv := p.start(t)
	client := github.NewClient("test-token", "", srv.URL)
	logs := captureLogs(client)

	client.Fetch(t.Context())

	lines := logs.matching("page cap")
	require.Len(t, lines, 1)
	assert.Contains(t, lines[0], "DEBUG")
	assert.Contains(t, lines[0], "cafef00d")
	assert.Contains(t, lines[0], "/repos/alrayyes/a/commits/cafef00d/check-runs")
	assert.NotContains(t, lines[0], "test-token")
}
