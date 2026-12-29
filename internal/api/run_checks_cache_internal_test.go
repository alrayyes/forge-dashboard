package api

import (
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
)

func TestRunChecksCache_ForgetsAfterItsTimeAndKeepsOnlySoMany(t *testing.T) {
	t.Parallel()
	c, at := newRunChecksCache(), time.Date(2026, 12, 26, 2, 0, 0, 0, time.UTC)
	key := func(id int64) runChecksKey {
		return newRunChecksKey("github", "Demo-Lab/portal", dashboard.ScheduleRun{ID: id})
	}
	c.put(key(1), []dashboard.Check{{Name: "lint", Excerpt: "boom"}}, at)

	_, ok := c.get(key(1), at.Add(runChecksTTL-time.Second))
	assert.True(t, ok)
	_, ok = c.get(key(1), at.Add(runChecksTTL))
	assert.False(t, ok)

	for id := range int64(runChecksCacheRuns + 1) {
		c.put(key(id), []dashboard.Check{{Name: "lint", Excerpt: "boom"}}, at)
	}
	_, ok = c.get(key(0), at)
	assert.False(t, ok, "the least recently read went")
	got := c.MemoryOwners()
	assert.Equal(t, runChecksCacheRuns, got[0].Entries)
	assert.EqualValues(t, runChecksCacheRuns*(runCheckBytes+4), got[0].Bytes)

	c.drop("github", "demo-lab/portal", 1)
	_, ok = c.get(key(1), at)
	assert.False(t, ok)
}
