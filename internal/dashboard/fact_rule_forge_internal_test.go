package dashboard

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// Forgejo's run comparisons counted a run started again as a difference, so
// those counts are dropped. GitHub's checks are compared as before (#8233).
func TestFactCounts_ForgejoChecksStartOverAndGitHubsDoNot(t *testing.T) {
	t.Parallel()
	store := &memoryFactStore{}
	for _, forge := range []Forge{ForgeGitHub, ForgeForgejo} {
		require.NoError(t, store.SaveFactCount(t.Context(), forge, "token:a", FactCount{Kind: FactCheck, Differed: 1, Since: t0}))
	}

	log := newComparisonLog(t0, store)
	log.use(t.Context(), map[Forge]string{ForgeGitHub: "token:a", ForgeForgejo: "token:a"})

	assert.Equal(t, FactComparisonCount{Differed: 1}, log.count(ForgeGitHub, FactCheck))
	assert.Equal(t, FactComparisonCount{}, log.count(ForgeForgejo, FactCheck))
}
