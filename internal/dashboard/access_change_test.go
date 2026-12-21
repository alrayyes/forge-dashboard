package dashboard_test

import (
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestAggregator_Delivered_ADeployKeyTellsSubscribersAndFetchesNothing(t *testing.T) {
	t.Parallel()
	agg := dashboard.NewAggregator([]dashboard.Source{shownRepoSource()})
	agg.Refresh(t.Context())
	ch, unsubscribe := agg.Subscribe()
	defer unsubscribe()
	before := agg.Get().SecretAlertsRevision

	moved := agg.Delivered(dashboard.RepoChange{
		Forge: dashboard.ForgeGitHub, Repo: "o/r",
		Access: &dashboard.AccessChange{ID: "k", Kind: dashboard.AccessDeployKey},
		Facts:  []dashboard.Fact{{Kind: dashboard.FactAccessChange, Forge: dashboard.ForgeGitHub, Repo: "o/r"}},
	})

	assert.False(t, moved)
	select {
	case snap := <-ch:
		assert.Equal(t, before+1, snap.SecretAlertsRevision)
	default:
		t.Fatal("no snapshot sent")
	}
}

func TestAggregator_Delivered_ARepositoryMadePublic_TellsSubscribersAndStillFetches(t *testing.T) {
	t.Parallel()
	agg := dashboard.NewAggregator([]dashboard.Source{shownRepoSource()})
	agg.Refresh(t.Context())
	before := agg.Get().SecretAlertsRevision

	agg.Delivered(dashboard.RepoChange{
		Forge: dashboard.ForgeGitHub, Repo: "o/r",
		Access: &dashboard.AccessChange{ID: "p", Kind: dashboard.AccessPublic},
		Facts:  []dashboard.Fact{{Kind: dashboard.FactVisibility, Forge: dashboard.ForgeGitHub, Repo: "o/r"}},
	})

	require.Equal(t, before+1, agg.Get().SecretAlertsRevision)
}

func TestSortAccessChanges_PublicThenDeployKeyThenCollaborator_NewestFirstWithinAKind(t *testing.T) {
	t.Parallel()
	at := time.Date(2026, 12, 20, 9, 0, 0, 0, time.UTC)
	changes := []dashboard.AccessChange{
		{ID: "c", Kind: dashboard.AccessCollaborator, At: at.Add(5 * time.Hour)},
		{ID: "k1", Kind: dashboard.AccessDeployKey, At: at},
		{ID: "k2", Kind: dashboard.AccessDeployKey, At: at.Add(time.Hour)},
		{ID: "p", Kind: dashboard.AccessPublic, At: at.Add(-time.Hour)},
	}

	dashboard.SortAccessChanges(changes)

	var ids []string
	for _, c := range changes {
		ids = append(ids, c.ID)
	}
	assert.Equal(t, []string{"p", "k2", "k1", "c"}, ids)
}

func TestAccessChangeID_IsStablePerSubjectAndDiffersAcrossThem(t *testing.T) {
	t.Parallel()

	a := dashboard.AccessChangeID(dashboard.ForgeGitHub, "o/r", dashboard.AccessDeployKey, "7")

	assert.Equal(t, a, dashboard.AccessChangeID(dashboard.ForgeGitHub, "o/r", dashboard.AccessDeployKey, "7"))
	assert.NotEqual(t, a, dashboard.AccessChangeID(dashboard.ForgeGitHub, "o/r", dashboard.AccessDeployKey, "8"))
	assert.NotEqual(t, a, dashboard.AccessChangeID(dashboard.ForgeGitHub, "o/r2", dashboard.AccessDeployKey, "7"))
	assert.Regexp(t, "^[0-9a-f]{16}$", a)
}
