package dashboard

import (
	"context"
	"slices"
	"strings"
	"sync"
	"time"
)

// SecretValidity is whether the forge could check that a leaked secret still
// works.
type SecretValidity string

const (
	// SecretActive is a secret the forge found still working.
	SecretActive SecretValidity = "active"
	// SecretInactive is a secret the forge found no longer working.
	SecretInactive SecretValidity = "inactive"
	// SecretUnknown is a secret the forge couldn't check.
	SecretUnknown SecretValidity = "unknown"
)

// SecretAlert is one open secret scanning alert. It deliberately has no field
// that could hold the secret or any part of it. It is read live for a
// signed-in person and is never part of a Snapshot, which API tokens and MCP
// can read.
type SecretAlert struct {
	Forge  Forge  `json:"forge"`
	Repo   string `json:"fullName"`
	Number int    `json:"number"`
	// SecretType is the forge's readable name for the kind of secret.
	SecretType string         `json:"secretType"`
	Validity   SecretValidity `json:"validity"`
	CreatedAt  time.Time      `json:"createdAt"`
	URL        string         `json:"url"`
}

// SecretAlertReader is a Source that can read a repository's open secret
// scanning alerts. A repository whose alerts can't be had, because the feature
// is off or the permission isn't granted, has none and no error.
type SecretAlertReader interface {
	ReadSecretAlerts(ctx context.Context, owner, name string) ([]SecretAlert, error)
}

// ReadSecretAlerts reads the open alerts of repos, given as owner/name, a few
// at a time, newest first. A repository that fails keeps only what its reader
// still returns with the error, so one failure never hides the others.
func ReadSecretAlerts(ctx context.Context, reader SecretAlertReader, repos []string) []SecretAlert {
	var (
		mu  sync.Mutex
		wg  sync.WaitGroup
		out = []SecretAlert{}
	)
	slots := make(chan struct{}, DefaultMaxConcurrency)
	for _, repo := range repos {
		owner, name, ok := strings.Cut(repo, "/")
		if !ok {
			continue
		}
		slots <- struct{}{}
		wg.Go(func() {
			defer func() { <-slots }()
			// The reader logs its own failures.
			alerts, _ := reader.ReadSecretAlerts(ctx, owner, name)
			mu.Lock()
			defer mu.Unlock()
			out = append(out, alerts...)
		})
	}
	wg.Wait()
	slices.SortFunc(out, func(a, b SecretAlert) int {
		if c := b.CreatedAt.Compare(a.CreatedAt); c != 0 {
			return c
		}
		if c := strings.Compare(a.Repo, b.Repo); c != 0 {
			return c
		}

		return b.Number - a.Number
	})

	return out
}
