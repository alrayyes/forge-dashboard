package main

import (
	"log/slog"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/imagecache"
)

const (
	// defaultImageCacheMB is the cap on the thumbnail files, in MiB.
	defaultImageCacheMB = 256
	// defaultImageCacheTTL is how long a thumbnail file is served after it was
	// written. A changed source is a new file name, so this only bounds how
	// long a replaced image can still show under its old address.
	defaultImageCacheTTL = 24 * time.Hour
)

// resolveImageCache reads IMAGE_CACHE_DIR, IMAGE_CACHE_MAX_MB and
// IMAGE_CACHE_TTL. The directory is operator configuration, never anything a
// request names. Empty means a "thumbnails" directory beside the database's own
// "cache" folder, in the data directory the container already has to make
// writable; "off" turns the disk tier off. A bad size or duration is logged and
// replaced by its default, like the other tuning settings.
func resolveImageCache(dir, maxMB, ttl, dbPath string) imagecache.Config {
	cfg := imagecache.Config{
		MaxBytes: int64(defaultImageCacheMB) << 20,
		TTL:      defaultImageCacheTTL,
	}
	switch strings.TrimSpace(dir) {
	case "":
		cfg.Dir = filepath.Join(filepath.Dir(dbPath), "cache", "thumbnails")
	case "off":
		cfg.Dir = ""
	default:
		cfg.Dir = strings.TrimSpace(dir)
	}
	if maxMB != "" {
		n, err := strconv.Atoi(maxMB)
		if err != nil || n <= 0 {
			slog.Error("invalid IMAGE_CACHE_MAX_MB, using default", "value", maxMB, "default", defaultImageCacheMB)
		} else {
			cfg.MaxBytes = int64(n) << 20
		}
	}
	if ttl != "" {
		d, err := time.ParseDuration(ttl)
		if err != nil || d <= 0 {
			slog.Error("invalid IMAGE_CACHE_TTL, using default", "value", ttl, "default", defaultImageCacheTTL)
		} else {
			cfg.TTL = d
		}
	}

	return cfg
}
