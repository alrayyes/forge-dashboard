package dashboard

import (
	"log/slog"
	"sync"
	"time"
)

// stillWaitingAfter is when the pull request row's "Still waiting" chip
// appears (web/src/lib/wait-chip.ts), so the log marks the same moment.
const stillWaitingAfter = 2 * time.Minute

// MergeRaw is what the forge said about a pull request's mergeability before
// it was mapped to a MergeStatus: GitHub's mergeable and mergeStateStatus, or
// Forgejo's mergeable flag. Server-side only, kept to diagnose a row stuck on
// a wait chip.
type MergeRaw struct {
	Mergeability string
	MergeState   string
}

// MergeFacts is why a pull request is on a wait chip: the held state, the raw
// values behind it and how long they have held. Matches
// components.schemas.MergeFacts.
type MergeFacts struct {
	Forge    Forge  `json:"forge"`
	FullName string `json:"fullName"`
	Number   int    `json:"number"`
	// Held is false when the pull request is on no wait chip; Explanation then
	// says why there is nothing to report, and the other fields are empty.
	Held           bool   `json:"held"`
	Explanation    string `json:"explanation"`
	State          string `json:"state"`
	Mergeability   string `json:"mergeability"`
	MergeState     string `json:"mergeState"`
	HeadSHA        string `json:"headSha"`
	HeldForSeconds int64  `json:"heldForSeconds"`
}

type mergeHeldKey struct {
	forge  Forge
	repo   string
	number int
}

type mergeHeld struct {
	state   string
	raw     MergeRaw
	headSHA string
	since   time.Time
	// crossed is true once the two-minute line was logged for this state.
	crossed bool
}

// MergeStateLog records, for every pull request on a wait chip (status
// unknown, checking for conflicts, waiting for CI), the facts behind it. It
// logs on entry, on a change of the raw values, once at two minutes and on
// exit, never again for the same value. Debug level, constant message.
//
// It lives in memory, so after a restart a state is counted from the first
// snapshot this process sees, not from when the forge began reporting it. The
// two-minute line is checked as snapshots arrive, so on a quiet board it comes
// with the next one.
type MergeStateLog struct {
	mu     sync.Mutex
	logger *slog.Logger
	now    func() time.Time
	held   map[mergeHeldKey]*mergeHeld
	// lastAt is the generation time of the newest snapshot observed, so one
	// that arrives late is skipped instead of undoing what a newer one set.
	lastAt time.Time
}

// NewMergeStateLog builds a log writing to logger (the default logger when
// nil) and reading time from now.
func NewMergeStateLog(logger *slog.Logger, now func() time.Time) *MergeStateLog {
	return &MergeStateLog{logger: logger, now: now, held: make(map[mergeHeldKey]*mergeHeld)}
}

func (l *MergeStateLog) log() *slog.Logger {
	if l.logger != nil {
		return l.logger
	}

	return slog.Default()
}

// waitState names the wait chip a pull request is on, or "" when none.
func waitState(pr PullRequest) string {
	switch {
	case pr.MergeStatus == MergeUnknown:
		return "unknown"
	case pr.MergeStatus == MergeChecking:
		return "checking"
	case pr.CI == CIPending:
		return "waiting_for_ci"
	default:
		return ""
	}
}

// Observe compares one snapshot's pull requests with what it last saw.
func (l *MergeStateLog) Observe(prs []PullRequest) {
	l.ObserveAt(time.Time{}, prs)
}

// ObserveAt is Observe for a snapshot generated at at. Two publishes can reach
// the log out of order, and the older one would log an exit and an entry for a
// state that did not change, so a snapshot older than the newest seen is
// skipped. An equal at is observed, since stamps can repeat, and a zero at is
// never skipped.
func (l *MergeStateLog) ObserveAt(at time.Time, prs []PullRequest) {
	l.mu.Lock()
	defer l.mu.Unlock()

	if !at.IsZero() {
		if at.Before(l.lastAt) {
			return
		}

		l.lastAt = at
	}

	now := l.now()
	seen := make(map[mergeHeldKey]bool, len(prs))
	for _, pr := range prs {
		key := mergeHeldKey{pr.Forge, pr.Repo, pr.Number}
		seen[key] = true
		l.observeOne(key, pr, now)
	}
	for key, h := range l.held {
		if !seen[key] {
			l.emit("exited", key, h, now)
			delete(l.held, key)
		}
	}
}

func (l *MergeStateLog) observeOne(key mergeHeldKey, pr PullRequest, now time.Time) {
	state := waitState(pr)
	h := l.held[key]
	switch {
	case state == "" && h != nil:
		l.emit("exited", key, h, now)
		delete(l.held, key)
	case state == "":
	case h == nil:
		h = &mergeHeld{state: state, raw: pr.MergeRaw, headSHA: pr.HeadSHA, since: now}
		l.held[key] = h
		l.emit("entered", key, h, now)
	case h.state != state:
		l.emit("exited", key, h, now)
		h = &mergeHeld{state: state, raw: pr.MergeRaw, headSHA: pr.HeadSHA, since: now}
		l.held[key] = h
		l.emit("entered", key, h, now)
	case h.raw != pr.MergeRaw:
		h.raw, h.headSHA = pr.MergeRaw, pr.HeadSHA
		l.emit("changed", key, h, now)
	case !h.crossed && now.Sub(h.since) >= stillWaitingAfter:
		h.crossed, h.headSHA = true, pr.HeadSHA
		l.emit("still_waiting", key, h, now)
	}
}

func (l *MergeStateLog) emit(event string, key mergeHeldKey, h *mergeHeld, now time.Time) {
	l.log().Debug("merge status held",
		"event", event,
		"state", h.state,
		"forge", string(key.forge),
		"repo", key.repo,
		"number", key.number,
		"head_sha", h.headSHA,
		"mergeability", h.raw.Mergeability,
		"merge_state", h.raw.MergeState,
		"held_for_seconds", int64(now.Sub(h.since).Seconds()),
	)
}

// Facts returns what the log holds for one pull request, false when it is on
// no wait chip.
func (l *MergeStateLog) Facts(forge Forge, repo string, number int) (MergeFacts, bool) {
	l.mu.Lock()
	defer l.mu.Unlock()

	h, ok := l.held[mergeHeldKey{forge, repo, number}]
	if !ok {
		return MergeFacts{}, false
	}

	return MergeFacts{
		Forge: forge, FullName: repo, Number: number, Held: true, State: h.state,
		Mergeability: h.raw.Mergeability, MergeState: h.raw.MergeState, HeadSHA: h.headSHA,
		HeldForSeconds: int64(l.now().Sub(h.since).Seconds()),
	}, true
}
