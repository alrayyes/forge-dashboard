package api

import (
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/imageproxy"
	"github.com/stretchr/testify/assert"
)

func TestJobLogCache_ReportsItsEntriesAndExactBytes(t *testing.T) {
	t.Parallel()

	c := newJobLogCache(1 << 20)
	c.put(jobLogKey{forge: "github", fullName: "o/a", jobID: 1}, dashboard.JobLog{Text: string(make([]byte, 1000))})
	c.put(jobLogKey{forge: "github", fullName: "o/a", jobID: 2}, dashboard.JobLog{Text: string(make([]byte, 24))})

	got := c.MemoryOwners()

	if assert.Len(t, got, 1) {
		assert.Equal(t, "job_logs", got[0].Name)
		assert.Equal(t, 2, got[0].Entries)
		assert.EqualValues(t, 1024, got[0].Bytes)
		assert.False(t, got[0].Approximate)
	}
}

func TestImageLimits_ReportsItsEntriesAndExactBytes(t *testing.T) {
	t.Parallel()

	l := newImageLimits(Deps{ImageCacheTTL: time.Hour})
	l.put(imageKey{url: "a"}, imageproxy.Image{Data: make([]byte, 700)})
	l.put(imageKey{url: "b"}, imageproxy.Image{Data: make([]byte, 300)})

	got := l.MemoryOwners()

	if assert.Len(t, got, 1) {
		assert.Equal(t, "images", got[0].Name)
		assert.Equal(t, 2, got[0].Entries)
		assert.EqualValues(t, 1000, got[0].Bytes)
		assert.False(t, got[0].Approximate)
	}
}

func TestCheckWatches_ReportsTheOpenStreams(t *testing.T) {
	t.Parallel()

	c := newCheckWatches()
	c.streams["a"] = &checkWatch{}
	c.streams["b"] = &checkWatch{}

	got := c.MemoryOwners()

	if assert.Len(t, got, 1) {
		assert.Equal(t, "check_streams", got[0].Name)
		assert.Equal(t, 2, got[0].Entries)
	}
}
