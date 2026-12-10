package api_test

import (
	"net/http"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// The milestone issues reply, with a pull request linked and one cut off, is
// what the spec says it is.
func TestContract_MilestoneIssuesMatchTheSpec(t *testing.T) {
	t.Parallel()

	read := sampleMilestoneRead()
	next, more := "2.2", "https://github.com/alrayyes/a/milestone/3"
	read.NextCursor, read.MoreURL = &next, &more
	source := &fakeMilestoneSource{
		forge: dashboard.ForgeGitHub, read: read,
		prs: []dashboard.PullRequest{openPR(10, []int{1}, nil, []int{1})},
	}
	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, source)

	// In order: the cached read answers only once a live one was kept.
	for _, tc := range []struct{ name, query string }{{"live", ""}, {"cached after a live read", "?cached=true"}} {
		t.Run(tc.name, func(t *testing.T) {
			req, got := record(t, http.MethodGet, srvURL+"/api/v1/milestones/github/alrayyes/a/3/issues"+tc.query, cookie)
			require.Equal(t, http.StatusOK, got.status, string(got.body))
			validateAgainstSpec(t, req, got)
			assert.Contains(t, string(got.body), `"closedBy":{"repo":"alrayyes/a","number":9`)
		})
	}
}
