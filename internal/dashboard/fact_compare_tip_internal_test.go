package dashboard

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// mainRead is a complete read whose default branch row is changed by change.
// The row shows the commit factSHA.
func mainRead(change func(m *MainBranch)) fullRead {
	return completeRead(6, func(r *Result) { change(&r.MainBranches[0]) })
}

// The default branch row shows the newest commit with CI, which is older than
// a tip that has none, so a push is set against the tip.
func TestApply_APushToTheDefaultBranchIsComparedWithItsTip(t *testing.T) {
	for name, tc := range map[string]struct {
		tip             string
		differs, behind bool
	}{
		"a tip the row does not show yet":   {tip: factOtherSHA},
		"a read still at the commit before": {tip: factSHA, differs: true, behind: true},
	} {
		t.Run(name, func(t *testing.T) {
			read := mainRead(func(m *MainBranch) { m.Tip = tc.tip })

			_, eff := apply(pushed(t, push("main", factOtherSHA, factSHA)), read, applyNow)

			require.Len(t, eff.compared, 1)
			assert.Equal(t, tc.tip, eff.compared[0].Read)
			assert.Equal(t, tc.differs, eff.compared[0].Differs)
			assert.Equal(t, tc.behind, eff.compared[0].Behind)
		})
	}
}

// A source that can't say the tip can still show that a push was read, but a
// row at another commit says nothing against it.
func TestApply_ARowThatMayTrailItsBranchOnlyAgrees(t *testing.T) {
	trails := func(m *MainBranch) { m.CommitMayTrail = true }

	t.Run("at the pushed commit", func(t *testing.T) {
		_, eff := apply(pushed(t, push("main", factSHA, "")), mainRead(trails), applyNow)

		require.Len(t, eff.compared, 1)
		assert.False(t, eff.compared[0].Differs)
	})

	for name, previous := range map[string]string{"at the commit before": factSHA, "at an older one": "older"} {
		t.Run(name, func(t *testing.T) {
			got, eff := apply(pushed(t, push("main", factOtherSHA, previous)), mainRead(trails), applyNow)

			assert.Empty(t, eff.compared)
			assert.Empty(t, got.pending, "a push is compared once")
		})
	}
}
