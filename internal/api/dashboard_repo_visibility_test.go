package api_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
)

// A repository's visibility has to survive dashboard.Repo -> repoStatus ->
// JSON, and stay off the wire when the forge didn't say (no guessed value).
func TestDashboard_RepoStatus_SerializesVisibilityOnlyWhenKnown(t *testing.T) {
	t.Parallel()

	for _, v := range []dashboard.Visibility{dashboard.VisibilityPublic, dashboard.VisibilityPrivate, dashboard.VisibilityInternal} {
		got := repoStatusJSON(t, dashboard.Repo{Forge: dashboard.ForgeGitHub, FullName: "alrayyes/a", Visibility: v})

		assert.Equal(t, string(v), got["visibility"])
	}

	unknown := repoStatusJSON(t, dashboard.Repo{Forge: dashboard.ForgeGitHub, FullName: "alrayyes/b"})
	assert.NotContains(t, unknown, "visibility")
}
