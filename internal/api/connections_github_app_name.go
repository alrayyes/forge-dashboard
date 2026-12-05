package api

import (
	"context"
	"log/slog"
	"sync"
	"time"
)

const (
	// appNameTimeout bounds the lookup of an app's name, so a slow GitHub
	// never holds the status up.
	appNameTimeout = 5 * time.Second
	// appNameTTL is how long a name read from GitHub is kept: names change
	// rarely, and each read costs a GitHub call.
	appNameTTL = time.Hour
	// appNameRetry is how long a failed read is not repeated.
	appNameRetry = time.Minute
)

type appNameEntry struct {
	name    string
	expires time.Time
}

// appNames keeps each app's name, read from GitHub, in memory per app ID.
type appNames struct {
	mu      sync.Mutex
	entries map[int64]appNameEntry
}

// nameOf is the name of the app, or "" when GitHub can't say. It never fails.
func (c *appNames) nameOf(ctx context.Context, deps Deps, appID int64, privateKeyPEM string) string {
	if deps.GitHubAppVerifier == nil || appID == 0 || privateKeyPEM == "" {
		return ""
	}

	c.mu.Lock()
	entry, ok := c.entries[appID]
	c.mu.Unlock()

	if ok && time.Now().Before(entry.expires) {
		return entry.name
	}

	ctx, cancel := context.WithTimeout(ctx, appNameTimeout)
	defer cancel()

	entry = appNameEntry{expires: time.Now().Add(appNameRetry)}

	identity, err := deps.GitHubAppVerifier.Verify(ctx, appID, privateKeyPEM)
	if err != nil {
		slog.Warn("github app: could not read the app's name", "app_id", appID, "error", err)
	} else {
		entry = appNameEntry{name: identity.Name, expires: time.Now().Add(appNameTTL)}
	}

	c.mu.Lock()
	if c.entries == nil {
		c.entries = map[int64]appNameEntry{}
	}

	c.entries[appID] = entry
	c.mu.Unlock()

	return entry.name
}
