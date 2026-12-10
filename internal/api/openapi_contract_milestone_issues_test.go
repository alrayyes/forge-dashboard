package api_test

import (
	"net/http"
	"slices"
	"sort"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/getkin/kin-openapi/openapi3"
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
	for _, tc := range []struct{ name, query string }{{"live", ""}, {"cached after a live read", "?cached=true"}, {"one state", "?state=closed&cursor=closed:1.2"}} {
		t.Run(tc.name, func(t *testing.T) {
			req, got := record(t, http.MethodGet, srvURL+"/api/v1/milestones/github/alrayyes/a/3/issues"+tc.query, cookie)
			require.Equal(t, http.StatusOK, got.status, string(got.body))
			validateAgainstSpec(t, req, got)
			assert.Contains(t, string(got.body), `"closedBy":{"repo":"alrayyes/a","number":9`)
		})
	}
}

// A cursor past the last issue answers an empty page that ends the list, and
// that reply is what the spec says it is.
// The fake reader stands in for one that accepts the cursor: a real GitHub
// reader would refuse this made-up one as invalid (a 400). A valid cursor past
// the end is what the reader tests below cover.
func TestContract_MilestoneIssuesPastTheLastMatchTheSpec(t *testing.T) {
	t.Parallel()

	empty := sampleMilestoneRead()
	empty.Items = []dashboard.MilestoneIssue{}
	source := &fakeMilestoneSource{forge: dashboard.ForgeGitHub, read: empty}
	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, source)

	req, got := record(t, http.MethodGet, srvURL+"/api/v1/milestones/github/alrayyes/a/3/issues?state=open&cursor=open:99999.30", cookie)

	require.Equal(t, http.StatusOK, got.status, string(got.body))
	validateAgainstSpec(t, req, got)
	assert.Contains(t, string(got.body), `"items":[]`)
	assert.Contains(t, string(got.body), `"nextCursor":null`)
}

// MilestoneIssue re-lists the Issue fields, so a field Issue gains has to be
// added to it or left out on purpose.
func TestContract_MilestoneIssueRelistsEveryIssueField(t *testing.T) {
	t.Parallel()

	doc, err := openapi3.NewLoader().LoadFromFile("../../api/openapi.yaml")
	require.NoError(t, err)
	names := func(schema string) []string {
		out := []string{}
		for name := range doc.Components.Schemas[schema].Value.Properties {
			out = append(out, name)
		}
		sort.Strings(out)

		return out
	}
	// Replaced by `linked`, whose entries point into the page's pullRequests.
	replaced := []string{"linkedPullRequests", "mentionedByPullRequests", "referencedByPullRequests"}

	var missing []string
	have := names("MilestoneIssue")
	for _, field := range names("Issue") {
		if !slices.Contains(have, field) && !slices.Contains(replaced, field) {
			missing = append(missing, field)
		}
	}

	assert.Empty(t, missing, "Issue fields MilestoneIssue lacks")
}
