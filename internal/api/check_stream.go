package api

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"regexp"
	"strconv"
	"sync"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/apistats"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/serverevent"
)

// maxWatchedSubjects caps what one stream follows. The dialog shows one pull
// request or branch at a time, so a client asking for more is broken.
const maxWatchedSubjects = 8

const (
	subjectPullRequest = "pull_request"
	subjectMainBranch  = "main_branch"
)

// slowListingAfter is how long a job-list read from the forge may take before
// it is recorded as a server event (#7670). A listing is several reads one
// after another and takes seconds as a matter of course (a median of about 4 s,
// 95th percentile about 7 s), so the mark is ten seconds: as long as the page
// waits for a first list (#8698).
const slowListingAfter = 10 * time.Second

var streamIDPattern = regexp.MustCompile(`^[A-Za-z0-9-]{8,64}$`)

// checkSubject is a pull request or a default branch whose job list a page
// follows on the dashboard stream.
type checkSubject struct {
	Kind     string `json:"kind"`
	Forge    string `json:"forge"`
	FullName string `json:"fullName"`
	Number   int    `json:"number,omitempty"`
}

// runEvent is the payload of the stream's named "run" event. A subject's job
// list is sent as one event for each workflow run attempt it holds, and one for
// each check that belongs to no run. Key names that unit, so a later event with
// the same key replaces the earlier one; Gone says the unit is no longer
// listed. The last event of a listing is marked Final, and an event with no
// Key and no Checks says the subject has none. An Error stands in for the
// whole listing.
type runEvent struct {
	checkSubject

	Key        string `json:"key,omitempty"`
	RunID      int64  `json:"runId,omitempty"`
	RunAttempt int64  `json:"runAttempt,omitempty"`
	// Status, Conclusion, StartedAt and CompletedAt are what the forge
	// reported about the run attempt itself. Each is left out where the forge
	// gave none, and always for a check that belongs to no run.
	Status      dashboard.CheckStatus     `json:"status,omitempty"`
	Conclusion  dashboard.CheckConclusion `json:"conclusion,omitempty"`
	StartedAt   *time.Time                `json:"startedAt,omitempty"`
	CompletedAt *time.Time                `json:"completedAt,omitempty"`
	Checks      []dashboard.Check         `json:"checks,omitempty"`
	Gone        bool                      `json:"gone,omitempty"`
	Final       bool                      `json:"final,omitempty"`
	// Partial marks a listing built from the check facts deliveries gave
	// (#7891), which no read of the forge has confirmed: it lacks the required
	// flag and failure excerpts and may lack checks no delivery named. The
	// listing that replaces it comes from a read and leaves Partial out.
	Partial bool   `json:"partial,omitempty"`
	Error   string `json:"error,omitempty"`
	Code    string `json:"code,omitempty"`
}

// checkWatches tracks which subjects each open stream follows. It is created
// once in NewMux, since Deps is passed by value.
type checkWatches struct {
	mu      sync.Mutex
	streams map[string]*checkWatch
	// flights holds the listings under way, so streams that ask for one subject
	// at once, as every open page does after a restart, share one forge read.
	flights map[flightKey]*listFlight
}

// flightKey is what a listing was started for. A caller joins a listing only
// when it saw the same row signature, so it is never handed a read that began
// before the change it is listing for.
type flightKey struct {
	subject checkSubject
	sig     string
}

// listFlight is one listing under way. Callers that join it wait on done and
// read the result it left.
type listFlight struct {
	done   chan struct{}
	checks []dashboard.Check
	serr   *statusError
}

func newCheckWatches() *checkWatches {
	return &checkWatches{
		streams: map[string]*checkWatch{},
		flights: map[flightKey]*listFlight{},
	}
}

// shared runs fetch for s unless a listing of s for the same row signature is
// already under way, in which case it waits for that one. A caller whose ctx
// ends first stops waiting and the listing carries on for the others.
func (c *checkWatches) shared(
	ctx context.Context, s checkSubject, sig string,
	fetch func(context.Context, checkSubject) ([]dashboard.Check, *statusError),
) ([]dashboard.Check, *statusError) {
	key := flightKey{subject: s, sig: sig}
	c.mu.Lock()
	f, joined := c.flights[key]
	if !joined {
		f = &listFlight{done: make(chan struct{})}
		c.flights[key] = f
	}
	c.mu.Unlock()

	if !joined {
		defer func() {
			c.mu.Lock()
			delete(c.flights, key)
			c.mu.Unlock()
			close(f.done)
		}()
		// The read outlives the stream that started it, since others may be
		// waiting on it.
		f.checks, f.serr = fetch(context.WithoutCancel(ctx), s)

		return f.checks, f.serr
	}

	select {
	case <-f.done:
		return f.checks, f.serr
	case <-ctx.Done():
		return nil, &statusError{message: "the stream closed"}
	}
}

// open registers a stream under id. A reconnecting EventSource reuses its URL,
// so a second open for the same id replaces the first, which starts empty. It
// returns nil for an id that is not well formed, and that stream watches
// nothing.
func (c *checkWatches) open(ctx context.Context, deps Deps, id string) *checkWatch {
	if !streamIDPattern.MatchString(id) {
		return nil
	}
	w := &checkWatch{
		ctx:     apistats.WithKind(ctx, apistats.KindDetails),
		out:     make(chan []byte, maxWatchedSubjects*2),
		watched: map[checkSubject]*watchedSubject{},
	}
	w.snapshot = deps.Service.Get
	w.events, w.now = deps.ServerEvents, time.Now
	read := func(ctx context.Context, s checkSubject) ([]dashboard.Check, *statusError) {
		if s.Kind == subjectPullRequest {
			return resolvePullRequestChecksFor(ctx, deps, s.Forge, s.FullName, s.Number)
		}

		return resolveMainBranchChecksFor(ctx, deps, s.Forge, s.FullName)
	}
	live := c.fetcher(w, read)
	w.cold = func(s checkSubject) ([]dashboard.Check, bool) { return partialChecksFor(deps, s) }
	w.fetch = func(ctx context.Context, s checkSubject, sig string, fresh bool) ([]dashboard.Check, *statusError) {
		// A good kept copy is the list: no forge read until a delivery or a
		// change of the row makes it a miss (#7886). A refresh asked for a
		// read of its own, so it never takes the copy.
		if !fresh {
			if kept, ok := keptChecksFor(deps, s); ok {
				return kept.Checks, nil
			}
			// A delivery since the last read made it a miss, and the deliveries
			// can say what changed: the read with them applied, when that is
			// provably what a new read would give (#8265).
			if patched, ok := patchedChecksFor(deps, s); ok {
				return patched.Checks, nil
			}
		}

		return live(ctx, s, sig, fresh)
	}
	c.mu.Lock()
	c.streams[id] = w
	c.mu.Unlock()

	return w
}

// keptChecksFor is the kept copy of a subject's checks when it is still good.
func keptChecksFor(deps Deps, s checkSubject) (dashboard.KeptChecks, bool) {
	if deps.Service == nil {
		return dashboard.KeptChecks{}, false
	}
	if s.Kind == subjectPullRequest {
		return keptPullRequestChecks(deps, s.Forge, s.FullName, s.Number)
	}

	return keptMainBranchChecks(deps, s.Forge, s.FullName)
}

// patchedChecksFor is the kept read of a subject's checks with the deliveries
// since it applied, when they leave it as good as a new read. It never reaches
// the forge. See dashboard.Aggregator.PatchedChecks for when that holds.
func patchedChecksFor(deps Deps, s checkSubject) (dashboard.KeptChecks, bool) {
	if deps.Service == nil {
		return dashboard.KeptChecks{}, false
	}
	basis, ok := checksBasisFor(deps, s)
	if !ok {
		return dashboard.KeptChecks{}, false
	}
	var patched dashboard.KeptChecks
	if s.Kind == subjectPullRequest {
		patched, ok = deps.Service.PatchedChecks(dashboard.Forge(s.Forge), s.FullName, s.Number, basis)
	} else {
		patched, ok = deps.Service.PatchedBranchChecks(dashboard.Forge(s.Forge), s.FullName, basis)
	}
	if !ok {
		return dashboard.KeptChecks{}, false
	}
	// The status, conclusion and log links follow from the state, which moved.
	src := dashboard.LogSource{Forge: dashboard.Forge(s.Forge), FullName: s.FullName}
	patched.Checks = dashboard.WithLog(src, dashboard.WithFacts(patched.Checks))

	return patched, true
}

// checksBasisFor is what a read of the subject's checks made now would be made
// against: the head commit of a pull request or of a default branch.
func checksBasisFor(deps Deps, s checkSubject) (dashboard.CheckBasis, bool) {
	if s.Kind == subjectPullRequest {
		return pullRequestChecksBasis(deps, dashboard.Forge(s.Forge), s.FullName, s.Number)
	}

	return mainBranchChecksBasis(deps, dashboard.Forge(s.Forge), s.FullName)
}

// partialChecksFor is the list the held check facts make for a pull request or
// a default branch that has no good kept copy, and false when there is none to
// show (#7891, #7886).
func partialChecksFor(deps Deps, s checkSubject) ([]dashboard.Check, bool) {
	if deps.Service == nil {
		return nil, false
	}
	if _, kept := keptChecksFor(deps, s); kept {
		return nil, false
	}
	basis, ok := checksBasisFor(deps, s)
	if !ok {
		return nil, false
	}
	facts := deps.Service.PartialChecks(dashboard.Forge(s.Forge), s.FullName, basis.Head)
	if len(facts) == 0 {
		return nil, false
	}
	src := dashboard.LogSource{Forge: dashboard.Forge(s.Forge), FullName: s.FullName}

	return dashboard.WithLog(src, dashboard.WithFacts(dashboard.NewestRuns(facts))), true
}

// fetcher is the fetch of a watch over read. The read that reaches the forge
// is the one timed, so pages that share it don't each record the same slow
// listing.
func (c *checkWatches) fetcher(
	w *checkWatch,
	read func(context.Context, checkSubject) ([]dashboard.Check, *statusError),
) func(context.Context, checkSubject, string, bool) ([]dashboard.Check, *statusError) {
	timed := func(ctx context.Context, s checkSubject) ([]dashboard.Check, *statusError) {
		begun := w.clock()
		checks, serr := read(ctx, s)
		w.noteSlowListing(s, w.clock().Sub(begun), serr)

		return checks, serr
	}

	return func(ctx context.Context, s checkSubject, sig string, fresh bool) ([]dashboard.Check, *statusError) {
		if fresh {
			return timed(ctx, s)
		}

		return c.shared(ctx, s, sig, timed)
	}
}

func (c *checkWatches) close(id string, w *checkWatch) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.streams[id] == w {
		delete(c.streams, id)
	}
}

func (c *checkWatches) find(id string) *checkWatch {
	c.mu.Lock()
	defer c.mu.Unlock()

	return c.streams[id]
}

// watchedSubject remembers the snapshot row a job list was last fetched for, so
// the next snapshot lists again only when that row moved. gen drops the result
// of a fetch that a newer one overtook.
type watchedSubject struct {
	sig string
	gen int
	// listed is set once a listing was started for the subject, so only the
	// first can be a partial one from facts: a page already drawing the whole
	// list is never put back on part of it.
	listed bool
	// sent holds the keys of the runs the last listing sent, so the next one
	// can say which are gone.
	sent []string
	// send is held from working out a listing's events until the last is
	// handed over, so two listings of one subject reach the page one after the
	// other, in the order their events were worked out.
	send sync.Mutex
}

// retrySig never equals a row's signature, so the next snapshot lists again
// after a failed fetch.
const retrySig = "retry"

// checkWatch is one stream's watched subjects. Fetches run in their own
// goroutines and hand finished events to out, which the stream goroutine, the
// only writer to the response, drains.
type checkWatch struct {
	ctx context.Context
	out chan []byte

	// fetch lists one subject's jobs and snapshot reads the current rows. sig is
	// the row signature the listing is for, and fresh says the caller asked for
	// a read of its own, which no earlier one may stand in for.
	fetch    func(context.Context, checkSubject, string, bool) ([]dashboard.Check, *statusError)
	snapshot func() dashboard.Snapshot
	// cold lists a subject from the facts held for it, with false when none are
	// or the subject has a good kept copy. The first listing of a subject is
	// sent from it, marked partial, before the read that completes it. Nil sends
	// no partial listing.
	cold func(checkSubject) ([]dashboard.Check, bool)

	// events and now time each forge read. A nil events records nothing.
	events EventRecorder
	now    func() time.Time

	mu      sync.Mutex
	watched map[checkSubject]*watchedSubject
}

// noteSlowListing records a forge read that took longer than slowListingAfter
// as a forge_call event, so a dialog that waited can be tied to the read that
// made it wait. It keeps what the read was for and how it ended, never the
// forge's reply.
func (w *checkWatch) noteSlowListing(s checkSubject, took time.Duration, serr *statusError) {
	if w.events == nil || took < slowListingAfter {
		return
	}
	attrs := map[string]string{"forge": s.Forge, "repo": s.FullName, "kind": s.Kind, "outcome": "listed"}
	if s.Number > 0 {
		attrs["number"] = strconv.Itoa(s.Number)
	}
	if serr != nil {
		attrs["outcome"] = "failed"
	}
	// The stream may have closed during the read; the event is still worth keeping.
	_ = w.events.Record(context.WithoutCancel(w.ctx), serverevent.Event{
		At: w.clock(), Type: serverevent.TypeForgeCall, Severity: serverevent.SeverityWarn,
		Subject: "list_checks", Code: "slow", DurationMS: took.Milliseconds(), Attrs: attrs,
	})
}

// set replaces the watched subjects. A subject already watched is listed again
// only when refresh is set; a new one is always listed.
func (w *checkWatch) set(subjects []checkSubject, refresh bool) {
	w.mu.Lock()
	defer w.mu.Unlock()

	next := make(map[checkSubject]*watchedSubject, len(subjects))
	for _, s := range subjects {
		held, known := w.watched[s]
		if !known {
			held = &watchedSubject{}
		}
		next[s] = held
		if !known || refresh {
			w.listLocked(s, held, refresh)
		}
	}
	w.watched = next
}

// onSnapshot lists again every watched subject whose row changed.
func (w *checkWatch) onSnapshot(snap dashboard.Snapshot) {
	w.mu.Lock()
	defer w.mu.Unlock()

	for s, held := range w.watched {
		sig, found := rowSignature(snap, s)
		if found && sig != held.sig {
			w.listLocked(s, held, false)
		}
	}
}

func (w *checkWatch) listLocked(s checkSubject, held *watchedSubject, fresh bool) {
	held.gen++
	gen := held.gen
	held.sig, _ = rowSignature(w.snapshot(), s)
	sig := held.sig
	first := !held.listed && !fresh
	held.listed = true

	go w.list(s, held, gen, sig, fresh, first)
}

func (w *checkWatch) list(s checkSubject, held *watchedSubject, gen int, sig string, fresh, first bool) {
	if first && w.cold != nil {
		// The facts are in memory, so this costs no read. The listing that
		// follows replaces it.
		if partial, ok := w.cold(s); ok && !w.send(s, held, gen, partial, nil, true) {
			return
		}
	}
	checks, serr := w.fetch(w.ctx, s, sig, fresh)
	w.send(s, held, gen, checks, serr, false)
}

// send hands the page one listing of s, or its failure, unless a newer listing
// overtook it. It says whether the caller should carry on: false once the
// listing was dropped, could not be encoded or the stream closed.
func (w *checkWatch) send(s checkSubject, held *watchedSubject, gen int, checks []dashboard.Check, serr *statusError, partial bool) bool {
	held.send.Lock()
	defer held.send.Unlock()

	w.mu.Lock()
	current := w.watched[s] == held && held.gen == gen
	var events []runEvent
	if current {
		if serr != nil {
			held.sig = retrySig
			events = []runEvent{{checkSubject: s, Error: serr.message, Code: serr.code}}
		} else {
			events = held.events(s, checks)
			for i := range events {
				events[i].Partial = partial
			}
		}
	}
	w.mu.Unlock()

	for _, ev := range events {
		data, err := json.Marshal(ev)
		if err != nil {
			// A listing with a hole in it is no use to the page, which would
			// wait for a final event that never comes. Say it failed, and have
			// the next snapshot list again.
			w.mu.Lock()
			held.sig = retrySig
			w.mu.Unlock()
			w.emit(runEvent{checkSubject: s, Error: "could not encode the checks"})

			return false
		}
		if !w.deliver(data) {
			return false
		}
	}

	return current
}

func (w *checkWatch) clock() time.Time {
	if w.now == nil {
		return time.Now()
	}

	return w.now()
}

// emit hands one event to the stream, answering false once it has closed.
func (w *checkWatch) emit(ev runEvent) bool {
	data, err := json.Marshal(ev)
	if err != nil {
		return false
	}

	return w.deliver(data)
}

func (w *checkWatch) deliver(data []byte) bool {
	select {
	case w.out <- data:
		return true
	case <-w.ctx.Done():
		return false
	}
}

// events turns one job list into the run events that bring a page up to date:
// every run, then each run the last listing sent and this one lacks. The caller
// holds the watch's lock.
func (held *watchedSubject) events(s checkSubject, checks []dashboard.Check) []runEvent {
	groups := dashboard.GroupRuns(checks)
	listed := make(map[string]bool, len(groups))
	events := make([]runEvent, 0, len(groups)+len(held.sent))
	for _, g := range groups {
		listed[g.Key] = true
		ev := runEvent{
			checkSubject: s, Key: g.Key, RunID: g.RunID, RunAttempt: g.RunAttempt, Checks: g.Checks,
		}
		if g.Run != nil {
			ev.Status, ev.Conclusion = g.Run.Status, g.Run.Conclusion
			ev.StartedAt, ev.CompletedAt = g.Run.StartedAt, g.Run.CompletedAt
		}
		events = append(events, ev)
	}
	for _, key := range held.sent {
		if !listed[key] {
			events = append(events, runEvent{checkSubject: s, Key: key, Gone: true})
		}
	}
	held.sent = held.sent[:0:0]
	for _, g := range groups {
		held.sent = append(held.sent, g.Key)
	}
	if len(events) == 0 {
		events = append(events, runEvent{checkSubject: s})
	}
	events[len(events)-1].Final = true

	return events
}

// rowSignature says what about a subject's row in snap means its job list may
// have changed. A pull request's newest status id is part of it, since a rerun
// that fails again leaves the state and counts as they were. found is false when
// the snapshot has no such row.
func rowSignature(snap dashboard.Snapshot, s checkSubject) (sig string, found bool) {
	switch s.Kind {
	case subjectPullRequest:
		for _, pr := range snap.PullRequests {
			if string(pr.Forge) == s.Forge && pr.Repo == s.FullName && pr.Number == s.Number {
				return fmt.Sprintf("%s|%+v|%v|%v|%d", pr.CI, pr.Checks, pr.ChecksIncomplete, pr.PendingChecks, pr.LatestStatusID), true
			}
		}
	case subjectMainBranch:
		for _, b := range snap.MainBranches {
			if string(b.Forge) == s.Forge && b.FullName == s.FullName {
				return fmt.Sprintf("%s|%+v|%s", b.Status, b.Checks, b.RunURL), true
			}
		}
	}

	return "", false
}

type watchRequest struct {
	StreamID string         `json:"streamId"`
	Subjects []checkSubject `json:"subjects"`
	Refresh  bool           `json:"refresh"`
}

// streamUnknownCode names the refusal a client acts on: the server has no
// stream by that id, as after a restart, so the page opens a new one and
// watches again.
const streamUnknownCode = "stream_unknown"

// handleStreamWatch sets which pull requests and branches a dashboard stream
// sends job lists for. The lists come back as "run" events on that stream.
func handleStreamWatch(watches *checkWatches) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var req watchRequest
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			writeJSON(w, http.StatusBadRequest, errorBody("invalid JSON body"))

			return
		}
		if msg := validateSubjects(req.Subjects); msg != "" {
			writeJSON(w, http.StatusBadRequest, errorBody(msg))

			return
		}
		watch := watches.find(req.StreamID)
		if watch == nil {
			writeJSON(w, http.StatusNotFound, map[string]string{"error": "no such stream", "code": streamUnknownCode})

			return
		}

		watch.set(req.Subjects, req.Refresh)
		w.WriteHeader(http.StatusNoContent)
	}
}

func validateSubjects(subjects []checkSubject) string {
	if len(subjects) > maxWatchedSubjects {
		return fmt.Sprintf("at most %d subjects", maxWatchedSubjects)
	}
	for _, s := range subjects {
		if _, _, ok := splitFullName(s.FullName); !ok || s.Forge == "" {
			return `each subject needs a forge and a fullName of the form "owner/repo"`
		}
		switch {
		case s.Kind == subjectPullRequest && s.Number > 0:
		case s.Kind == subjectMainBranch && s.Number == 0:
		default:
			return "each subject is a pull_request with a number or a main_branch"
		}
	}

	return ""
}
