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
