package forgejo_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/forgejo"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// A Forgejo row shows no release, so a release delivery moves nothing.
func TestWebhookChange(t *testing.T) {
	t.Parallel()

	const repo = `"repository":{"full_name":"o/r","default_branch":"main"}`

	got, ok := forgejo.WebhookChange([]byte(`{"action":"published","release":{"tag_name":"v2"},` + repo + `}`))
	assert.True(t, ok)
	assert.Equal(t, dashboard.RepoChange{Forge: dashboard.ForgeForgejo, Repo: "o/r", DefaultBranch: "main"}, got)

	_, ok = forgejo.WebhookChange([]byte(`{"ref":"refs/heads/scratch","before":"1","after":"2",` + repo + `}`))
	assert.False(t, ok, "a push is refetched as before")
}

// A pull request or an issue change names its number and what it did to the
// row, as facts. Nothing else in the body is taken as fact.
func TestWebhookChange_PullRequestsAndIssues(t *testing.T) {
	t.Parallel()

	const repo = `"repository":{"full_name":"o/r","default_branch":"main"}`
	pull := func(action, merged string) string {
		return `{"action":"` + action + `","pull_request":{"number":4` + merged + `},` + repo + `}`
	}
	issue := func(action string) string {
		return `{"action":"` + action + `","issue":{"number":3},` + repo + `}`
	}
	want := func(kind dashboard.FactKind, number int) dashboard.RepoChange {
		return dashboard.RepoChange{
			Forge: dashboard.ForgeForgejo, Repo: "o/r", DefaultBranch: "main",
			Facts: []dashboard.Fact{{Kind: kind, Forge: dashboard.ForgeForgejo, Repo: "o/r", Number: number}},
		}
	}

	cases := map[string]struct {
		body string
		want dashboard.RepoChange
	}{
		"pull request opened":      {pull("opened", ""), want(dashboard.FactPullRequestChanged, 4)},
		"pull request edited":      {pull("edited", ""), want(dashboard.FactPullRequestChanged, 4)},
		"pull request synced":      {pull("synchronized", ""), want(dashboard.FactPullRequestChanged, 4)},
		"pull request labeled":     {pull("label_updated", ""), want(dashboard.FactPullRequestChanged, 4)},
		"pull request milestoned":  {pull("milestoned", ""), want(dashboard.FactPullRequestChanged, 4)},
		"pull request assigned":    {pull("assigned", ""), want(dashboard.FactPullRequestChanged, 4)},
		"review requested":         {pull("review_requested", ""), want(dashboard.FactPullRequestChanged, 4)},
		"pull request merged":      {pull("closed", `,"merged":true`), want(dashboard.FactPullRequestMerged, 4)},
		"pull request not merged":  {pull("closed", `,"merged":false`), want(dashboard.FactPullRequestClosed, 4)},
		"closed, merge not stated": {pull("closed", ""), want(dashboard.FactPullRequestMerged, 4)},
		"pull request reopened":    {pull("reopened", ""), want(dashboard.FactPullRequestReopened, 4)},
		"issue opened":             {issue("opened"), want(dashboard.FactIssueChanged, 3)},
		"issue edited":             {issue("edited"), want(dashboard.FactIssueChanged, 3)},
		"issue labeled":            {issue("label_cleared"), want(dashboard.FactIssueChanged, 3)},
		"issue assigned":           {issue("assigned"), want(dashboard.FactIssueChanged, 3)},
		"issue milestoned":         {issue("milestoned"), want(dashboard.FactIssueChanged, 3)},
		"issue closed":             {issue("closed"), want(dashboard.FactIssueClosed, 3)},
		"issue reopened":           {issue("reopened"), want(dashboard.FactIssueReopened, 3)},
	}
	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			got, ok := forgejo.WebhookChange([]byte(tc.body))

			assert.True(t, ok)
			assert.Equal(t, tc.want, got)
		})
	}
}

// What names a comment or a review is not a change to the row it names, and an
// action nothing declares says nothing: both are fetched as before.
func TestWebhookChange_PullRequestsAndIssues_OtherDeliveries(t *testing.T) {
	t.Parallel()

	for _, body := range []string{
		`{"action":"reviewed","review":{},"repository":{"full_name":"o/r"}}`,
		`{"action":"reviewed","pull_request":{},"review":{},"repository":{"full_name":"o/r"}}`,
		`{"action":"created","comment":{},"repository":{"full_name":"o/r"}}`,
		`{"action":"somethingnew","pull_request":{"number":1},"repository":{"full_name":"o/r"}}`,
		`{"action":"somethingnew","issue":{"number":1},"repository":{"full_name":"o/r"}}`,
		`{"action":"opened","pull_request":{},"repository":{"full_name":"o/r"}}`,
	} {
		_, ok := forgejo.WebhookChange([]byte(body))

		assert.False(t, ok, body)
	}
}

func TestWebhookChange_ReviewsAndComments(t *testing.T) {
	t.Parallel()

	const repo = `"repository":{"full_name":"o/r","default_branch":"main"}`
	tests := map[string]struct {
		body string
		kind dashboard.FactKind
		num  int
	}{
		"review":                          {`{"action":"reviewed","pull_request":{"number":4},"review":{},` + repo + `}`, dashboard.FactReview, 4},
		"comment on a pull request":       {`{"action":"created","pull_request":{"number":5},"comment":{},` + repo + `}`, dashboard.FactComment, 5},
		"comment on an issue":             {`{"action":"created","issue":{"number":6},"comment":{},` + repo + `}`, dashboard.FactComment, 6},
		"comment, issue and pull request": {`{"action":"created","issue":{"number":7},"pull_request":{"number":7},"comment":{},` + repo + `}`, dashboard.FactComment, 7},
	}
	for name, tt := range tests {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			got, ok := forgejo.WebhookChange([]byte(tt.body))

			require.True(t, ok)
			assert.Equal(t, []dashboard.Fact{{Kind: tt.kind, Forge: dashboard.ForgeForgejo, Repo: "o/r", Number: tt.num}}, got.Facts)
		})
	}
}
