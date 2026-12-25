package dashboard

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// Forgejo's reads took the oldest comment for the newest, so what was counted
// against them is dropped. GitHub's comments are compared as before (#8233).
func TestFactCounts_ForgejoCommentsStartOverAndGitHubsDoNot(t *testing.T) {
	t.Parallel()
	store := &memoryFactStore{}
	for _, forge := range []Forge{ForgeGitHub, ForgeForgejo} {
		for _, kind := range []FactKind{FactComment, factIssueComment} {
			require.NoError(t, store.SaveFactCount(t.Context(), forge, "token:a", FactCount{Kind: kind, Differed: 1, Since: t0}))
		}
	}

	log := newComparisonLog(t0, store)
	log.use(t.Context(), map[Forge]string{ForgeGitHub: "token:a", ForgeForgejo: "token:a"})

	for _, kind := range []FactKind{FactComment, factIssueComment} {
		assert.Equal(t, FactComparisonCount{Differed: 1}, log.count(ForgeGitHub, kind), kind)
		assert.Equal(t, FactComparisonCount{}, log.count(ForgeForgejo, kind), kind)
	}
}
