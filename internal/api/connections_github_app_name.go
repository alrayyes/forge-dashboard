package api

import (
	"context"
	"log/slog"
	"sync"
	"time"
)

const (
	// appNameTimeout bounds the lookup of an app's name, so a slow GitHub
	// never holds the status up for long.
	appNameTimeout = 5 * time.Second
	// appNameTTL is how long a name read from GitHub is kept: names change
	// rarely, and each read costs a GitHub call.
	appNameTTL = time.Hour
	// appNameRetry is how long a failed read is not repeated, so a down GitHub
	// costs one wait, not one per request.
	appNameRetry = time.Minute
)

// appNameEntry is one app's name. Its mutex is held while GitHub is asked, so
// concurrent reads of a cold or expired entry make one call and share it.
type appNameEntry struct {
	mu      sync.Mutex
	name    string
	expires time.Time
	// outage thins the warning for a failed read to one per outage.
	outage *nameOutage
}

// appNames keeps each app's name, read from GitHub, in memory per app ID.
type appNames struct {
	now     func() time.Time
	timeout time.Duration
	mu      sync.Mutex
	entries map[int64]*appNameEntry
}

func newAppNames(now func() time.Time) *appNames {
	if now == nil {
		now = time.Now
	}

	return &appNames{now: now, timeout: appNameTimeout, entries: map[int64]*appNameEntry{}}
}

func (c *appNames) entry(appID int64) *appNameEntry {
	c.mu.Lock()
	defer c.mu.Unlock()

	e, ok := c.entries[appID]
	if !ok {
		e = &appNameEntry{outage: &nameOutage{}}
		c.entries[appID] = e
	}

	return e
}

// nameOf is the name of the app, or "" when GitHub can't say. It never fails.
// The ask is bounded on its own clock, not the request's: a client that
// disconnects must not record a failure that hides the name for a minute.
func (c *appNames) nameOf(ctx context.Context, deps Deps, appID int64, privateKeyPEM string) string {
	if deps.GitHubAppVerifier == nil || appID == 0 || privateKeyPEM == "" {
		return ""
	}

	e := c.entry(appID)

	e.mu.Lock()
	defer e.mu.Unlock()

	if c.now().Before(e.expires) {
		return e.name
	}

	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), c.timeout)
	defer cancel()

	identity, err := deps.GitHubAppVerifier.Verify(ctx, appID, privateKeyPEM)
	if err != nil {
		if e.outage.failed() {
			slog.Warn("github app: could not read the app's name", "app_id", appID, "error", err)
		}

		e.name, e.expires = "", c.now().Add(appNameRetry)

		return ""
	}

	e.outage.recovered()

	e.name, e.expires = identity.Name, c.now().Add(appNameTTL)

	return e.name
}
