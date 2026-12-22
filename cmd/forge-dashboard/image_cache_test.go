package main

import (
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
)

func TestResolveImageCache_DefaultsToTheDataDirectory(t *testing.T) {
	t.Parallel()

	cfg := resolveImageCache("", "", "", "/data/forge-dashboard.db")

	assert.Equal(t, "/data/cache/thumbnails", cfg.Dir)
	assert.EqualValues(t, 256<<20, cfg.MaxBytes)
	assert.Equal(t, 24*time.Hour, cfg.TTL)
}

func TestResolveImageCache_FollowsTheDatabaseDirectory(t *testing.T) {
	t.Parallel()

	cfg := resolveImageCache("", "", "", "./data/forge-dashboard.db")

	assert.Equal(t, "data/cache/thumbnails", cfg.Dir)
}

func TestResolveImageCache_OffMeansNoDirectory(t *testing.T) {
	t.Parallel()

	assert.Empty(t, resolveImageCache("off", "", "", "/data/forge-dashboard.db").Dir)
}

func TestResolveImageCache_TakesTheOperatorsValues(t *testing.T) {
	t.Parallel()

	cfg := resolveImageCache("/var/cache/thumbs", "64", "2h", "/data/forge-dashboard.db")

	assert.Equal(t, "/var/cache/thumbs", cfg.Dir)
	assert.EqualValues(t, 64<<20, cfg.MaxBytes)
	assert.Equal(t, 2*time.Hour, cfg.TTL)
}

func TestResolveImageCache_AnInvalidSizeOrDurationFallsBack(t *testing.T) {
	t.Parallel()

	for _, bad := range []string{"abc", "0", "-5", "1.5"} {
		cfg := resolveImageCache("", bad, "", "/data/x.db")
		assert.EqualValues(t, 256<<20, cfg.MaxBytes, "size %q", bad)
	}
	for _, bad := range []string{"abc", "0s", "-1h", "24"} {
		cfg := resolveImageCache("", "", bad, "/data/x.db")
		assert.Equal(t, 24*time.Hour, cfg.TTL, "ttl %q", bad)
	}
}
