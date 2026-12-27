package dashboard_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestAggregator_ASnapshotObserverHearsEveryPublication(t *testing.T) {
	t.Parallel()
	var got []dashboard.Snapshot
	agg := dashboard.NewAggregator([]dashboard.Source{&advisorySource{}},
		dashboard.WithSnapshotObserver(func(s dashboard.Snapshot) { got = append(got, s) }))

	agg.Refresh(t.Context())
	agg.Republish()

	require.Len(t, got, 2)
	assert.Len(t, got[1].Repos, 1)
}
