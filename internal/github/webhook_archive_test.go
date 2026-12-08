package github_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// An archived or unarchived repository still changes which repositories there
// are, and says which way it went.
func TestReadDelivery_AnArchiveOrUnarchiveStatesIt(t *testing.T) {
	t.Parallel()

	for action, kind := range map[string]dashboard.FactKind{
		"archived":   dashboard.FactArchived,
		"unarchived": dashboard.FactUnarchived,
	} {
		t.Run(action, func(t *testing.T) {
			t.Parallel()
			d := delivery("repository", `{"action":"`+action+`","sender":{},"repository":{"name":"r","full_name":"o/r","owner":{"login":"o"}}}`)

			require.NotNil(t, d.Change)
			assert.True(t, d.Change.Relisted)
			assert.Equal(t, []dashboard.Fact{
				{Kind: dashboard.FactRepository, Forge: dashboard.ForgeGitHub, Repo: "o/r"},
				{Kind: kind, Forge: dashboard.ForgeGitHub, Repo: "o/r"},
			}, d.Change.Facts)
		})
	}
}
