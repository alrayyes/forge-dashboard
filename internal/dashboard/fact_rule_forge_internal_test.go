package dashboard

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// Both forges once counted a run started again as a difference, Forgejo's runs
// (#8233) and GitHub's checks (#9242), so counts saved before are dropped.
func TestFactCounts_ChecksCountedUnderTheOldRuleStartOver(t *testing.T) {
	t.Parallel()
	store := &memoryFactStore{}
	for _, forge := range []Forge{ForgeGitHub, ForgeForgejo} {
		require.NoError(t, store.SaveFactCount(t.Context(), forge, "token:a", FactCount{Kind: FactCheck, Differed: 1, Since: t0}))
	}

	log := newComparisonLog(t0, store)
	log.use(t.Context(), map[Forge]string{ForgeGitHub: "token:a", ForgeForgejo: "token:a"})

	assert.Equal(t, FactComparisonCount{}, log.count(ForgeGitHub, FactCheck))
	assert.Equal(t, FactComparisonCount{}, log.count(ForgeForgejo, FactCheck))
}
