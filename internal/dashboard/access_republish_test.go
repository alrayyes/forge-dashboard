package dashboard_test

import (
	"context"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
)

func published(ch <-chan dashboard.Snapshot) bool {
	select {
	case <-ch:
		return true
	default:
		return false
	}
}

// The access read runs beside the refresh, so what it stores is on no
// publish of the refresh's own.
func TestAccessWatch_PublishesAgainOnlyWhenAReadStoresAChange(t *testing.T) {
	t.Parallel()
	src := &accessSource{forge: dashboard.ForgeForgejo, vis: dashboard.VisibilityPrivate}
	store := &memAccessWatch{}
	clock := accessNow
	agg := watched(t, src, store, &clock)
	ch, unsubscribe := agg.Subscribe()
	defer unsubscribe()
	read := func() {
		clock = clock.Add(61 * time.Minute)
		agg.ReadAccess(t.Context())
		agg.WaitAccessWatch()
	}

	read()
	assert.False(t, published(ch), "nothing new")

	src.set(dashboard.VisibilityPrivate, dashboard.RepoAccess{Collaborators: []string{"mallory"}}, nil)
	read()
	assert.True(t, published(ch), "a new collaborator")

	src.set(dashboard.VisibilityPrivate, dashboard.RepoAccess{}, nil)
	read()
	assert.True(t, published(ch), "the collaborator gone")
}

type prunesOne struct{ gone int }

func (p prunesOne) PruneAccessChanges(context.Context, []dashboard.Repo, time.Time) (dashboard.AccessChangesPruned, error) {
	return dashboard.AccessChangesPruned{Gone: p.gone}, nil
}

func TestAggregator_PublishesAgainAfterPruningAccessChanges(t *testing.T) {
	t.Parallel()
	for _, tt := range []struct {
		pruned      int
		publication uint64
	}{{pruned: 0, publication: 1}, {pruned: 1, publication: 2}} {
		src := &accessSource{forge: dashboard.ForgeForgejo}
		agg := dashboard.NewAggregator([]dashboard.Source{src}, dashboard.WithAccessChangePruner(prunesOne{tt.pruned}))
		ch, unsubscribe := agg.Subscribe()

		agg.Refresh(t.Context())

		assert.Equal(t, tt.publication, (<-ch).Publication, "pruned %d", tt.pruned)
		unsubscribe()
	}
}
