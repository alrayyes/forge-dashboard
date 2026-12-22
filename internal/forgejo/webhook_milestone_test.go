package forgejo_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/forgejo"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// Forgejo sends no event for a milestone being made, edited or closed. An issue
// opened, closed or moved to a milestone does move its counts, and says so, so
// the repository's milestones are read again.
func TestWebhookChange_IssueMarksMilestonesStale(t *testing.T) {
	t.Parallel()
	const repo = `"repository":{"full_name":"o/r","default_branch":"main"}`

	for _, action := range []string{"opened", "closed", "reopened", "milestoned", "demilestoned"} {
		got, ok := forgejo.WebhookChange([]byte(`{"action":"` + action + `","issue":{"number":3},` + repo + `}`))

		require.True(t, ok, action)
		assert.True(t, got.MilestonesStale, action)
	}
	pull, ok := forgejo.WebhookChange([]byte(`{"action":"opened","pull_request":{"number":3},` + repo + `}`))
	require.True(t, ok)
	comment, ok := forgejo.WebhookChange([]byte(`{"action":"created","issue":{"number":3},"comment":{},` + repo + `}`))
	require.True(t, ok)
	assert.False(t, pull.MilestonesStale, "issue counts leave pull requests out")
	assert.False(t, comment.MilestonesStale)
}
