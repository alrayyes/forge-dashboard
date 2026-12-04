package forgejo_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/forgejo"
	"github.com/stretchr/testify/assert"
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

// A review or a comment names the pull request or issue it is on.
func TestWebhookChange_ReviewsAndComments(t *testing.T) {
	t.Parallel()

	const repo = `"repository":{"full_name":"o/r","default_branch":"main"}`
	numbered := func(kind dashboard.FactKind, number int) dashboard.RepoChange {
		return dashboard.RepoChange{
			Forge: dashboard.ForgeForgejo, Repo: "o/r", DefaultBranch: "main",
			Facts: []dashboard.Fact{{Kind: kind, Forge: dashboard.ForgeForgejo, Repo: "o/r", Number: number}},
		}
	}

	for name, tc := range map[string]struct {
		body string
		want dashboard.RepoChange
	}{
		"approval":                            {`{"action":"reviewed","number":4,"pull_request":{"number":4},"review":{"type":"pull_request_review_approved"},` + repo + `}`, numbered(dashboard.FactReview, 4)},
		"rejection":                           {`{"action":"reviewed","number":4,"pull_request":{"number":4},"review":{"type":"pull_request_review_rejected"},` + repo + `}`, numbered(dashboard.FactReview, 4)},
		"review comment":                      {`{"action":"reviewed","pull_request":{"number":5},"review":{"type":"pull_request_review_comment"},` + repo + `}`, numbered(dashboard.FactReview, 5)},
		"comment on an issue":                 {`{"action":"created","issue":{"number":7},"comment":{},"is_pull":false,` + repo + `}`, numbered(dashboard.FactComment, 7)},
		"comment on a pull request":           {`{"action":"edited","issue":{"number":8},"comment":{},"is_pull":true,` + repo + `}`, numbered(dashboard.FactComment, 8)},
		"comment with the pull request named": {`{"action":"deleted","pull_request":{"number":9},"comment":{},` + repo + `}`, numbered(dashboard.FactComment, 9)},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			got, ok := forgejo.WebhookChange([]byte(tc.body))

			assert.True(t, ok)
			assert.Equal(t, tc.want, got)
		})
	}

	for _, body := range []string{
		`{"action":"reviewed","pull_request":{},"review":{},` + repo + `}`,
		`{"action":"created","comment":{},"issue":{"number":0},` + repo + `}`,
		`{"action":"created","comment":{},` + repo + `}`,
		`{"action":"opened","pull_request":{"number":1},` + repo + `}`,
	} {
		_, ok := forgejo.WebhookChange([]byte(body))

		assert.False(t, ok, body)
	}
}
