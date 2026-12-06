package dashboard

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// Another repository's latest, or another forge's, says nothing about this one.
func TestApply_ARowOfAnotherRepositoryOrForgeDoesNotContradictTheRemoval(t *testing.T) {
	pub := released("v2", thenUnix)
	for name, other := range map[string]MainBranch{
		"another repository": {Forge: pub.Forge, FullName: pub.Repo + "-other", LatestRelease: &MainBranchRelease{Tag: "v3"}},
		"another forge":      {Forge: pub.Forge + "-other", FullName: pub.Repo, LatestRelease: &MainBranchRelease{Tag: "v3"}},
	} {
		t.Run(name, func(t *testing.T) {
			b := factBoard()
			b.snap.MainBranches = []MainBranch{other}
			b, _ = apply(b, factArrived{fact: pub, seq: 5}, applyNow)

			b, _ = apply(b, factArrived{fact: removed("v2", thenUnix), seq: 5}, applyNow)

			require.Len(t, b.pending, 1)
			assert.Equal(t, FactReleaseRemoved, b.pending[0].fact.Kind)
		})
	}
}
