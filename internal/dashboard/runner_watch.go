package dashboard

import (
	"context"
	"errors"
	"maps"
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

// RunnerReader is a Source that can list a repository's own runners and the
// online ones of the organization that owns it, which may also take its runs. A
// repository whose runners it may not list has none and no error. Where it
// listed the repository's but could not list the organization's, it returns
// what it has with an error wrapping ErrOrgRunnersUnknown.
type RunnerReader interface {
	ReadRunners(ctx context.Context, owner, name string) ([]Runner, error)
}

// ErrRunnersRefused is what a reader returns where the forge won't let the
// account list a repository's runners. The repository has none, and asking
// again soon would only be refused again.
var ErrRunnersRefused = errors.New("runners not listed")

// ErrOrgRunnersUnknown is what a reader returns, together with the runners it
// did list, where the repository belongs to an organization whose runners it
// could not list. Whether another runner is online is then not known.
var ErrOrgRunnersUnknown = errors.New("organization runners not listed")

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
	// NoRunnerOnline is whether the repository's last read found no runner
	// online at any level it could list, and could list them all, so a run queued there has nothing to take it.
	NoRunnerOnline bool
}

const (
	// runnerReadEvery is how long one read of a repository's runners answers
	// for, so reloading the page is not a second read.
	runnerReadEvery = time.Minute
	// runnerRefusedFor is how long a refusal answers for. Runner status has no
	// webhook, so the only way to learn that a permission was granted is to ask
	// again, and an hour keeps that to a few reads a day per repository.
	runnerRefusedFor = time.Hour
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
	// nextAt is when the repository is next asked: a minute after a read, an
	// hour after a refusal.
	nextAt time.Time
	seen   map[string]*seenRunner
	// anyOnline is whether the last read listed a runner that was online.
	anyOnline bool
	// orgUnknown is whether the last read could not list the runners of the
	// organization that owns the repository, so no other runner can be ruled out.
	orgUnknown bool
	// listed is whether seen comes from a list of the repository's runners, not
	// from nothing read yet or a refusal.
	listed bool
	// failed is whether the last read went wrong.
	failed bool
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
	w.forget(forge, repos)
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
			key := string(forge) + "/" + repo
			runners, err := reader.ReadRunners(ctx, owner, name)
			switch {
			case errors.Is(err, ErrRunnersRefused):
				w.record(key, nil, false)
				w.unlisted(key)
				w.askNextAfter(key, runnerRefusedFor)
				w.setFailed(key, false)
			case errors.Is(err, ErrOrgRunnersUnknown):
				w.record(key, runners, true)
			case err != nil:
				// A read the caller gave up on says nothing about the forge.
				if ctx.Err() != nil {
					w.askNextAfter(key, 0)
				} else {
					w.setFailed(key, true)
				}
			default:
				w.record(key, runners, false)
			}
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
	if w.now().Before(r.nextAt) {
		return false
	}
	r.nextAt = w.now().Add(runnerReadEvery)

	return true
}

// askNextAfter moves when key is next asked, to d from now.
func (w *RunnerWatch) askNextAfter(key string, d time.Duration) {
	w.mu.Lock()
	defer w.mu.Unlock()
	if r := w.repos[key]; r != nil {
		r.nextAt = w.now().Add(d)
	}
}

// forget drops what was seen of a forge's repositories that are no longer
// followed, so a repository followed again starts from nothing.
func (w *RunnerWatch) forget(forge Forge, repos []string) {
	w.mu.Lock()
	defer w.mu.Unlock()
	followed := make(map[string]bool, len(repos))
	for _, repo := range repos {
		followed[string(forge)+"/"+repo] = true
	}
	prefix := string(forge) + "/"
	for key := range w.repos {
		if strings.HasPrefix(key, prefix) && !followed[key] {
			delete(w.repos, key)
		}
	}
}

func (w *RunnerWatch) record(key string, runners []Runner, orgUnknown bool) {
	w.mu.Lock()
	defer w.mu.Unlock()
	r := w.repos[key]
	if r == nil {
		return
	}
	now := w.now()
	seen := map[string]*seenRunner{}
	r.anyOnline = false
	r.orgUnknown = orgUnknown
	for _, runner := range runners {
		r.anyOnline = r.anyOnline || runner.Online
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
	r.listed = true
	r.failed = false
}

func (w *RunnerWatch) unlisted(key string) {
	w.mu.Lock()
	defer w.mu.Unlock()
	if r := w.repos[key]; r != nil {
		r.listed = false
	}
}

func (w *RunnerWatch) setFailed(key string, failed bool) {
	w.mu.Lock()
	defer w.mu.Unlock()
	if r := w.repos[key]; r != nil {
		r.failed = failed
	}
}

// Failed says whether the last read of any of repos went wrong.
func (w *RunnerWatch) Failed(forge Forge, repos []string) bool {
	w.mu.Lock()
	defer w.mu.Unlock()

	return slices.ContainsFunc(repos, func(repo string) bool {
		r := w.repos[string(forge)+"/"+repo]

		return r != nil && r.failed
	})
}

// RetryFailed has the next Read ask again for every repository whose last read
// went wrong, without waiting out the minute.
func (w *RunnerWatch) RetryFailed() {
	w.mu.Lock()
	defer w.mu.Unlock()
	for _, r := range w.repos {
		if r.failed {
			r.nextAt = time.Time{}
		}
	}
}

// Listed returns, for each of repos whose runners have been listed, the IDs of
// those its last list had offline, the ones not yet seen twice included. A
// repository not in the result says nothing about what is offline there.
func (w *RunnerWatch) Listed(forge Forge, repos []string) map[string][]string {
	w.mu.Lock()
	defer w.mu.Unlock()
	out := map[string][]string{}
	for _, repo := range repos {
		if r := w.repos[string(forge)+"/"+repo]; r != nil && r.listed {
			out[repo] = slices.Collect(maps.Keys(r.seen))
		}
	}

	return out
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
				out = append(out, OfflineRunner{Forge: forge, Repo: repo, ID: id, Name: s.name, OfflineSince: s.since, URL: page(repo), NoRunnerOnline: !r.anyOnline && !r.orgUnknown})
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
