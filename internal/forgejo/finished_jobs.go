package forgejo

import (
	"fmt"
	"sync"
	"time"

	"code.gitea.io/sdk/gitea"
)

// finishedJobs keeps the job list of a finished run, which never changes, so a
// default-branch poll only re-reads the runs still going. Forgejo sends no ETag
// to make that read a 304. Keyed by run and finish time, so a rerun, which
// finishes again later, is read afresh. Past max entries the least recently
// read go first.
type finishedJobs struct {
	mu   sync.Mutex
	jobs *lru[[]*gitea.ActionWorkflowJob]
}

// maxFinishedJobs bounds a client's finishedJobs.
const maxFinishedJobs = 2000

func newFinishedJobs(limit int) *finishedJobs {
	return &finishedJobs{jobs: newLRU[[]*gitea.ActionWorkflowJob](limit)}
}

func (f *finishedJobs) get(key string) ([]*gitea.ActionWorkflowJob, bool) {
	f.mu.Lock()
	defer f.mu.Unlock()

	return f.jobs.get(key)
}

func (f *finishedJobs) put(key string, jobs []*gitea.ActionWorkflowJob) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.jobs.put(key, jobs)
}

// excerptCache keeps the log excerpt of each finished failed job, keyed by job
// and finish time, with the same least-recently-read bound as finishedJobs.
type excerptCache struct {
	mu   sync.Mutex
	text *lru[keptExcerpt]
	// failed is when each key may be read again after a read that failed or found
	// the log empty.
	failed *lru[time.Time]
	// keys is the excerpt key of each failed job a list showed, by repository
	// and job id, so a read for a job id alone can find its finish time.
	keys *lru[excerptKey]
	now  func() time.Time
}

// keptExcerpt is an excerpt and when it stops being trusted: the zero time for
// one read from a settled log, which never changes.
type keptExcerpt struct {
	text  string
	until time.Time
}

// failedExcerptDelay is how long a failed read is remembered, and how long an
// excerpt read before its log had settled is kept.
const failedExcerptDelay = time.Minute

// emptyExcerptDelay is how long an empty log is remembered. It is shorter than
// a failed read's wait because an empty log is usually one the runner has not
// flushed yet, and the panel asks again a few seconds later.
const emptyExcerptDelay = 10 * time.Second

// excerptSettleDelay is how long after a job finishes its log is trusted to be
// complete. The runner may still be flushing its last lines just after.
const excerptSettleDelay = 30 * time.Second

// maxExcerpts bounds a client's excerptCache; an excerpt is at most 2 KB.
const maxExcerpts = 500

func newExcerptCache(limit int) *excerptCache {
	return &excerptCache{text: newLRU[keptExcerpt](limit), failed: newLRU[time.Time](limit), keys: newLRU[excerptKey](limit), now: time.Now}
}

func (e *excerptCache) get(key string) (string, bool) {
	e.mu.Lock()
	defer e.mu.Unlock()
	kept, ok := e.text.get(key)
	if !ok {
		return "", false
	}
	if !kept.until.IsZero() && !e.now().Before(kept.until) {
		e.text.remove(key)

		return "", false
	}

	return kept.text, true
}

// put keeps text under key. A final excerpt (read from a log that had settled)
// is kept for good; any other is kept for failedExcerptDelay, so a log that was
// only partly flushed is read once more.
func (e *excerptCache) put(key, text string, final bool) {
	e.mu.Lock()
	defer e.mu.Unlock()
	kept := keptExcerpt{text: text}
	if !final {
		kept.until = e.now().Add(failedExcerptDelay)
	}
	e.text.put(key, kept)
}

// fail remembers that key's log couldn't be read just now, for the given wait.
// Past maxExcerpts entries the oldest memory goes first.
func (e *excerptCache) fail(key string, wait time.Duration) {
	e.mu.Lock()
	defer e.mu.Unlock()
	e.failed.put(key, e.now().Add(wait))
}

// recentlyFailed reports whether key's wait after a failed or empty read is
// still running.
func (e *excerptCache) recentlyFailed(key string) bool {
	e.mu.Lock()
	defer e.mu.Unlock()
	until, ok := e.failed.peek(key)
	if ok && !e.now().Before(until) {
		e.failed.remove(key)

		return false
	}

	return ok
}

func jobKeyName(owner, name string, id int64) string {
	return fmt.Sprintf("%s/%s#%d", owner, name, id)
}

// remember keeps the excerpt key a list built for job id of owner/name.
func (e *excerptCache) remember(owner, name string, id int64, k excerptKey) {
	e.mu.Lock()
	defer e.mu.Unlock()
	e.keys.put(jobKeyName(owner, name, id), k)
}

// renew replaces the key kept for job id of owner/name, if one is.
func (e *excerptCache) renew(owner, name string, id int64, k excerptKey) {
	e.mu.Lock()
	defer e.mu.Unlock()
	if _, ok := e.keys.get(jobKeyName(owner, name, id)); ok {
		e.keys.put(jobKeyName(owner, name, id), k)
	}
}

// keyFor is the excerpt key of job id of owner/name: the one the last list
// built, or for a job no list showed here (after a restart) one from the id
// alone, which counts as unsettled and so is kept only briefly.
func (e *excerptCache) keyFor(owner, name string, id int64) excerptKey {
	e.mu.Lock()
	defer e.mu.Unlock()
	if k, ok := e.keys.get(jobKeyName(owner, name, id)); ok {
		return k
	}

	return excerptKey{key: jobKeyName(owner, name, id)}
}
