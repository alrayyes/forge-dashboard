package forgejo_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/forgejo"
	"github.com/stretchr/testify/assert"
)

// A Forgejo row shows no release, so a release delivery moves nothing. A push
// says which branch moved and where it points.
func TestWebhookChange(t *testing.T) {
	t.Parallel()

	const repo = `"repository":{"full_name":"o/r","default_branch":"main"}`

	got, ok := forgejo.WebhookChange([]byte(`{"action":"published","release":{"tag_name":"v2"},` + repo + `}`))
	assert.True(t, ok)
	assert.Equal(t, dashboard.RepoChange{Forge: dashboard.ForgeForgejo, Repo: "o/r", DefaultBranch: "main"}, got)

	change := func(facts ...dashboard.Fact) dashboard.RepoChange {
		return dashboard.RepoChange{Forge: dashboard.ForgeForgejo, Repo: "o/r", DefaultBranch: "main", Facts: facts}
	}
	push := func(branch, tip, previous string) dashboard.Fact {
		return dashboard.Fact{Kind: dashboard.FactPush, Forge: dashboard.ForgeForgejo, Repo: "o/r", Branch: branch, Commit: tip, Previous: previous}
	}
	const zero = "0000000000000000000000000000000000000000"
	for name, tc := range map[string]struct {
		body string
		want dashboard.RepoChange
	}{
		"push to a branch":       {`{"ref":"refs/heads/a/b","before":"1","after":"2",` + repo + `}`, change(push("a/b", "2", "1"))},
		"push of a new branch":   {`{"ref":"refs/heads/new","before":"` + zero + `","after":"2",` + repo + `}`, change(push("new", "2", ""))},
		"push deleting a branch": {`{"ref":"refs/heads/old","before":"1","after":"` + zero + `",` + repo + `}`, change(push("old", "", "1"))},
		"push of a tag":          {`{"ref":"refs/tags/v1","before":"1","after":"2",` + repo + `}`, change()},
	} {
		got, ok := forgejo.WebhookChange([]byte(tc.body))

		assert.True(t, ok, name)
		assert.Equal(t, tc.want, got, name)
	}

	for _, body := range []string{
		`{"ref":"refs/heads/main","before":"1","after":"2"}`,
		`{"before":"1","after":"2",` + repo + `}`,
		`{"ref":"refs/heads/main","after":"2",` + repo + `}`,
		`{"action":"synchronized","pull_request":{"number":1},"before":"1","after":"2",` + repo + `}`,
		`not json`,
	} {
		_, ok = forgejo.WebhookChange([]byte(body))
		assert.False(t, ok, body)
	}
}
