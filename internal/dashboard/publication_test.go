package dashboard_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestAggregator_Publication_EverySubscriberGetsTheSameNumberForOnePublish(t *testing.T) {
	t.Parallel()
	agg := dashboard.NewAggregator([]dashboard.Source{shownRepoSource()})
	first, stopFirst := agg.Subscribe()
	defer stopFirst()
	second, stopSecond := agg.Subscribe()
	defer stopSecond()

	agg.Republish()

	a, b := <-first, <-second
	assert.NotZero(t, a.Publication, "zero means a snapshot that was never published")
	assert.Equal(t, a.Publication, b.Publication)
}

func TestAggregator_Publication_EachPublishIsANewNumber(t *testing.T) {
	t.Parallel()
	agg := dashboard.NewAggregator([]dashboard.Source{shownRepoSource()})
	ch, stop := agg.Subscribe()
	defer stop()

	agg.Republish()
	one := <-ch
	agg.Republish()
	two := <-ch

	assert.Greater(t, two.Publication, one.Publication)
}

func TestAggregator_Publication_ASnapshotReadDirectlyHasNone(t *testing.T) {
	t.Parallel()
	agg := dashboard.NewAggregator([]dashboard.Source{shownRepoSource()})
	ch, stop := agg.Subscribe()
	defer stop()
	agg.Republish()
	require.NotZero(t, (<-ch).Publication)

	assert.Zero(t, agg.Get().Publication, "a render of it can't be shared with a stream")
}
