package dashboard_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
)

// The Releases page reads its list again on the stream's needsYou event, so a
// delivery about a release has to move it, and still fetch what it would have.
func TestAggregator_Delivered_AReleaseTellsSubscribersAndStillFetches(t *testing.T) {
	t.Parallel()

	for name, facts := range map[string][]dashboard.Fact{
		"published": {{Kind: dashboard.FactRelease, Forge: dashboard.ForgeGitHub, Repo: "o/r", Tag: "v2", At: 1796119200}},
		"edited":    nil,
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			agg := dashboard.NewAggregator([]dashboard.Source{shownRepoSource()})
			agg.Refresh(t.Context())
			ch, unsubscribe := agg.Subscribe()
			defer unsubscribe()
			before := agg.Get().SecretAlertsRevision

			moved := agg.Delivered(dashboard.RepoChange{
				Forge: dashboard.ForgeGitHub, Repo: "o/r", DefaultBranch: "main",
				Release: &dashboard.ReleaseDelivery{ID: 1, Tag: "v2"},
				Facts:   facts,
			})

			assert.Equal(t, facts != nil, moved)
			select {
			case snap := <-ch:
				assert.Equal(t, before+1, snap.SecretAlertsRevision)
			default:
				t.Fatal("no snapshot sent")
			}
		})
	}
}
