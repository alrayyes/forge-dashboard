package dashboard

import (
	"context"
	"slices"
	"strings"
	"sync"
	"time"
)

// Runner is a self-hosted Actions runner of one repository, as the forge lists
// it. It has no field for a registration token: none is ever requested.
type Runner struct {
	ID   string
	Name string
	// Online is whether the forge counts the runner as connected.
	Online bool
	// Ephemeral runners remove themselves after one job, so being offline is
	// how they normally end.
	Ephemeral bool
}

// RunnerReader is a Source that can list a repository's own runners. A
// repository whose runners it may not list has none and no error.
type RunnerReader interface {
	ReadRunners(ctx context.Context, owner, name string) ([]Runner, error)
}

// OfflineRunner is a repository runner seen offline on two reads in a row. It
// is a live answer for the signed-in person and is never part of a Snapshot.
type OfflineRunner struct {
	Forge Forge
	Repo  string
	ID    string
	Name  string
	// OfflineSince is when the dashboard first saw it offline, not when it
	// stopped.
	OfflineSince time.Time
	// URL is the repository's runners page on the forge.
	URL string
}

const (
	// runnerReadEvery is how long one read of a repository's runners answers
	// for, so reloading the page is not a second read.
	runnerReadEvery = time.Minute
	// offlineReads is how many reads in a row must see a runner offline before
	// it is named, so a restart stays quiet.
	offlineReads = 2
)

type seenRunner struct {
	name  string
	since time.Time
	reads int
}

type watchedRepo struct {
	readAt time.Time
	seen   map[string]*seenRunner
}

// RunnerWatch remembers, in memory, which runners the last reads saw offline.
// The zero value works.
type RunnerWatch struct {
	// Now stands in for the clock in tests.
	Now func() time.Time

	mu    sync.Mutex
	repos map[string]*watchedRepo
}

func (w *RunnerWatch) now() time.Time {
	if w.Now != nil {
		return w.Now()
	}

	return time.Now()
}

// Read lists the runners of repos (owner/name) that have been offline for two
// reads in a row, the longest first. Each repository is asked at most once a
// minute, a few at a time. A read that fails changes nothing, so one failure
// never hides the others. page gives a repository's runners page.
func (w *RunnerWatch) Read(ctx context.Context, reader RunnerReader, forge Forge, repos []string, page func(repo string) string) []OfflineRunner {
	var wg sync.WaitGroup
	slots := make(chan struct{}, DefaultMaxConcurrency)
	for _, repo := range repos {
		owner, name, ok := strings.Cut(repo, "/")
		if !ok {
			continue
		}
		if !w.due(string(forge) + "/" + repo) {
			continue
		}
		slots <- struct{}{}
		wg.Go(func() {
			defer func() { <-slots }()
			// The reader logs its own failures.
			runners, err := reader.ReadRunners(ctx, owner, name)
			if err != nil {
				return
			}
			w.record(string(forge)+"/"+repo, runners)
		})
	}
	wg.Wait()

	return w.offline(forge, repos, page)
}

// due reports whether key's last read has gone stale, and marks it read so a
// second caller in the same minute doesn't ask again.
func (w *RunnerWatch) due(key string) bool {
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.repos == nil {
		w.repos = map[string]*watchedRepo{}
	}
	r := w.repos[key]
	if r == nil {
		r = &watchedRepo{seen: map[string]*seenRunner{}}
		w.repos[key] = r
	}
	if !r.readAt.IsZero() && w.now().Sub(r.readAt) < runnerReadEvery {
		return false
	}
	r.readAt = w.now()

	return true
}

func (w *RunnerWatch) record(key string, runners []Runner) {
	w.mu.Lock()
	defer w.mu.Unlock()
	r := w.repos[key]
	now := w.now()
	seen := map[string]*seenRunner{}
	for _, runner := range runners {
		if runner.Online || runner.Ephemeral {
			continue
		}
		prev := r.seen[runner.ID]
		if prev == nil {
			prev = &seenRunner{since: now}
		}
		prev.name = runner.Name
		prev.reads++
		seen[runner.ID] = prev
	}
	r.seen = seen
}

func (w *RunnerWatch) offline(forge Forge, repos []string, page func(string) string) []OfflineRunner {
	w.mu.Lock()
	defer w.mu.Unlock()
	out := []OfflineRunner{}
	for _, repo := range repos {
		r := w.repos[string(forge)+"/"+repo]
		if r == nil {
			continue
		}
		for id, s := range r.seen {
			if s.reads >= offlineReads {
				out = append(out, OfflineRunner{Forge: forge, Repo: repo, ID: id, Name: s.name, OfflineSince: s.since, URL: page(repo)})
			}
		}
	}
	slices.SortFunc(out, func(a, b OfflineRunner) int {
		if c := a.OfflineSince.Compare(b.OfflineSince); c != 0 {
			return c
		}
		if c := strings.Compare(a.Repo, b.Repo); c != 0 {
			return c
		}

		return strings.Compare(a.ID, b.ID)
	})

	return out
}
