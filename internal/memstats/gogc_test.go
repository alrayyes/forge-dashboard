package memstats_test

import (
	"runtime/debug"
	"testing"

	"github.com/stretchr/testify/assert"

	"github.com/alrayyes/forge-dashboard/internal/memstats"
)

func TestReadRuntimeReportsTheGOGCPercentAndNegativeWhenOff(t *testing.T) {
	prev := debug.SetGCPercent(100)
	t.Cleanup(func() { debug.SetGCPercent(prev) })

	assert.EqualValues(t, 100, memstats.ReadRuntime().GOGCPercent)

	debug.SetGCPercent(-1)

	assert.EqualValues(t, -1, memstats.ReadRuntime().GOGCPercent, "off is negative, as the spec says")
}
