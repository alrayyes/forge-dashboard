package dashboard

import (
	"context"
	"fmt"
	"log/slog"
	"slices"
	"sync"
	"sync/atomic"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/apistats"
)

// Aggregator holds the most recently fetched Snapshot and refreshes it in
// the background. Get never blocks on a forge: it always returns whatever
// was last successfully assembled, even if a refresh is running right now
// or every source just failed.
type Aggregator struct {
	// milestoneReread shares one read of a repository's milestones between
	// overlapping visits to the Milestones overview.
	milestoneReread sharedReads
	// scheduleFailures are the repositories whose schedules could not be read
	// the last time they were asked. Only CollectSchedules, one at a time,
	// touches it.
	scheduleFailures map[scheduleRepo]bool
	// scheduled follows the merges forges hold.
	scheduled *ScheduledMergeWatch
	// work counts the goroutines this Aggregator runs, for Service.Stop.
	work work

	// mergeLog explains the pull requests on a wait chip (#6806).
	mergeLog *MergeStateLog
	sources  []Source

	// expireNext is set by RefreshAfresh and taken by the next full pass, which
	// expires what the sources remember before it reads.
	expireNext atomic.Bool

	// retired is set once the Service has replaced this Aggregator. What a
	// refresh still running reads then was read with the old sources' credentials
	// (an earlier GitHub App), so it is neither saved, published nor acted on.
	retired atomic.Bool

	// secretRevision counts the deliveries that changed a secret alert.
	secretRevision atomic.Uint64

	// publications counts the snapshots sent to subscribers (Snapshot.Publication).
	publications atomic.Uint64

	// comparisons is what reads said of the facts set against them.
	comparisons *comparisonLog

	// mu guards board, which only apply (apply.go), the confirmed actions and
	// the start-up restore write.
	mu sync.RWMutex
	board

	subsMu sync.Mutex
	subs   map[chan Snapshot]struct{}

	refresh     *coalescer
	repoRefresh *keyedCoalescer

	// autoUpdate is nil unless EnableAutoUpdateBranch was called — see
	// auto_update_branch.go.
	autoUpdate *autoUpdateBranchConfig

	// autoMerge is nil unless EnableAutoMerge was called — see auto_merge.go.
	autoMerge *autoMergeConfig

	// webhookUpgrade is nil unless EnableWebhookUpgrade was called — see
	// webhook_upgrade.go.
	webhookUpgrade *webhookUpgradeConfig

	// queued is nil unless EnableQueuedActions was called — see
	// queued_runner.go. queuedBuffer is how long past a reset it waits.
	queued       *queuedActionsConfig
	queuedBuffer time.Duration

	// stacks is nil unless EnableMergeStacks was called, see merge_stack_runner.go.
	stacks *mergeStacksConfig

	// fetchDeadline is how long a refresh waits for the sources before it
	// publishes without the ones still fetching (#3019). fetchAfter schedules
	// it.
	fetchDeadline time.Duration
	fetchAfter    AfterFunc
	// userFetchDeadline is the shorter wait of a refresh a person asked for.
	userFetchDeadline time.Duration
	// fetching marks the sources whose last fetch has not returned yet, by
	// place in sources (#3021).
	fetching []atomic.Bool
	// fetchStarted is when each source's running fetch began, as Unix
	// nanoseconds, so a log line can say how long it has been going (#4977).
	fetchStarted []atomic.Int64
	// started is when this Aggregator was made, which is the process start for
	// the one main builds. fetchPasses counts each source's passes since then,
	// skipped ones included (fetchPasses), and firstRead notes that its first full read has
	// been logged. They let the log say how far into the start a miss was.
	started     time.Time
	fetchPasses []atomic.Int64
	firstRead   []atomic.Bool
	// flights holds each source's latest fetch, which may outlive its pass,
	// and foldMu serialises whatever puts a fetch's outcome on the board: a
	// refresh and a late read (late_fetch.go). Lock order: foldMu, mu,
	// openReads.mu; a flight's mu before openReads.mu.
	flights []atomic.Pointer[flight]
	// openReads is every read begun and not yet on the board (#5308).
	openReads openReads
	foldMu    sync.Mutex
	// writeBudget is how long a refresh waits for the writes that follow it,
	// the auto update-branch and auto-merge passes, before it moves on, and how
	// long a pass may run at all. writeAfter schedules it. writing marks a pass
	// still running, and queuedWrites holds the newest snapshot a refresh
	// brought while it was, for the pass to run when it ends. All three sit
	// under writeMu.
	writeBudget  time.Duration
	writeAfter   AfterFunc
	writeMu      sync.Mutex
	writing      bool
	queuedWrites *queuedWrite
	// pass is the fetch pass in flight, so a person's click that joins a
	// scheduled one can shorten its wait (#3021).
	pass   *fetchPass
	passMu sync.Mutex

	// botRequests holds the Dependabot and Renovate rebases asked for
	// through this app (#808), keyed by settledKey. fetchSeq numbers fetches
	// as they start, so a request knows which answers came too early to
	// show what it did. Lock order: mu before botMu, never the other way.
	botMu       sync.Mutex
	botRequests map[string]*botEntry
	// boxOverrides holds the Renovate rebase box states this app set itself,
	// under botMu too and keyed the same way.
	boxOverrides map[string]boxOverride
	// autoMergeOverrides holds the auto-merge states this app set on a forge,
	// guarded by botMu like boxOverrides.
	autoMergeOverrides map[string]autoMergeOverride
	// conflictOverrides holds, for each conflict a refused action confirmed,
	// the newest fetch started by then. Guarded by botMu like boxOverrides.
	conflictOverrides map[string]uint64
	// upToDateOverrides holds, for each pull request a refused Update branch
	// found up to date, the fetch sequence at that moment (#7716).
	upToDateOverrides map[string]uint64
	// updateRequests holds the Update branch requests the forge accepted
	// (#982), under botMu too and keyed the same way.
	updateRequests map[string]*updateEntry
	fetchSeq       atomic.Uint64
	// passes counts the refreshes that fetched since the last full pass, so every
	// fullPassEvery-th one is full, and so is the first after a start unless it
	// catches up (see notePass).
	passes atomic.Uint64
	// catchUps counts the full passes, and releasesDue wakes the releases read
	// after one. releasesReadAfter holds, per releaseRepo, the catchUps its
	// releases were last read after.
	catchUps    atomic.Uint64
	releasesDue chan struct{}
	// milestonesDue wakes the milestones read after a delivery marked a
	// repository's list stale.
	milestonesDue     chan struct{}
	releasesReadAfter sync.Map
	// storedReleasesMu keeps ShowStoredReleases calls in order.
	storedReleasesMu sync.Mutex
	// shipped is which releases name which items, rebuilt with each read of the
	// stored releases.
	shipped atomic.Pointer[ShippedIndex]
	now     func() time.Time
	// after and debounce hold back the scoped refresh a webhook delivery
	// asks for until its burst is over (RefreshRepoDebounced).
	after AfterFunc
	// newRunTimer makes the timer Run waits on; a test supplies its own.
	newRunTimer func(d time.Duration) RunTimer
	// boardRead holds one note that a read has ended, for Run.
	boardRead chan struct{}
	debounce  *debouncer
	// debounceOwner, when set, ends the debouncer with the Aggregator's run.
	debounceOwner context.Context
	// webhookMinInterval is the least time between two webhook refreshes of a repo.
	webhookMinInterval time.Duration
	// targets is what webhook deliveries asked to be fetched, until it is.
	targets targetQueue
	// queueRereads is what a moved merge queue has read a second time.
	queueRereads targetQueue

	// firstRefreshed flips once, when the first refreshOnce finishes —
	// every source answered or reported itself unreachable — or when Run is
	// cancelled before it starts. Readiness (Service.FirstRefreshComplete)
	// reads it; it never flips back.
	firstRefreshed atomic.Bool
	// firstRefreshedCh is closed with it, for a reader that would rather wait
	// than answer from the empty snapshot (WaitFirstRefresh).
	firstRefreshedCh   chan struct{}
	firstRefreshedOnce sync.Once

	// activity says whether anyone is using the dashboard, so Run can rest
	// its scheduled refresh while nobody is. Nil means always in use.
	activity *Activity

	// seen records the last webhook delivery per repo and event class.
	seen webhookSeen

	// keptChecks is the last read of each pull request's checks, answered again
	// while nothing says it is out of date.
	keptChecks keptChecksStore

	// keptDetails says whether the saved read of a pull request's or issue's
	// details can still be called current.
	keptDetails keptDetailsStore
	// threads holds the comments the deliveries wrote, to set a full read of a
	// thread against.
	threads heldThreads
	// heldReleases are the releases deliveries stated, which open the release
	// dialog with no forge read.
	heldReleases heldReleaseStore
	// heldItems are the pull request and issue descriptions deliveries stated,
	// which open the details dialogs with no forge read.
	heldItems heldItemStore

	// reconnect is set when this Aggregator was not built by a server start,
	// see WithReconnect.
	reconnect bool
	// snapCache keeps the snapshot across restarts; nil keeps it in memory
	// only. restored is set when the snapshot started from it, so a page
	// has something to show without waiting for the first refresh.
	snapCache SnapshotCache
	// saved is a hash of the payload stored for each repo, per forge, so a
	// refresh writes only what differs. savedMu guards it.
	// sized caches the measured size of snap for the memory stats.
	sized    snapshotSize
	savedMu  sync.Mutex
	saved    map[Forge]map[string]uint64
	restored atomic.Bool
	// seenStore keeps the webhook_seen record across restarts; nil keeps it
	// in memory only.
	seenStore WebhookSeenStore
	// accessPruner drops the access changes of repos the board no longer
	// follows; nil keeps them. accessPrunedAt is the unix nanos of its last
	// pass, so it runs once an hour, not once a refresh.
	accessPruner   AccessChangePruner
	accessPrunedAt atomic.Int64
	// accessWatch reads Forgejo's deploy keys and collaborators hourly; nil
	// reads nothing.
	accessWatch *accessWatch

	// ciBase is the CI poll's base interval in nanoseconds (RunCIPoll sets it,
	// WithCIPollInterval presets it); zero polls every pending pull request on
	// every call.
	ciBase atomic.Int64
	// reserve remembers what background full refreshes cost, for the reserve
	// held back for user actions (reserve.go).
	reserve reserveLedger
	// userRefreshes counts the Refresh calls a person (or a sign-in) is waiting
	// on. A coalesced run executes its leader's closure, so whether a run may
	// be held at the reserve is decided per call from this, not per closure.
	userRefreshes atomic.Int32
	// catchUp is set when a Source took back saved stamps, which lets the first
	// refresh after a start skip repos.
	catchUp atomic.Bool
	// waitingPeople counts those of them that somebody is looking at, which is
	// all but the queued runner's. A pass with one of these ends at the user
	// deadline.
	waitingPeople atomic.Int32
	// pendingSched spaces out the polls of pull requests that keep reading the same.
	pendingSched pendingSchedule
	// checkFacts holds what check deliveries said, only to compare with reads.
	checkFacts checkLedger
	// runLedger holds the workflow runs deliveries named per commit.
	runLedger runLedger
	// hidden names the pull requests the periodic refresh does not read one by
	// one (#6484); nil reads every one.
	hidden HiddenPullRequestLister
	// merges marks the pull requests the background merges are working on. Nil marks nothing.
	merges *MergesInFlight
	// failures takes each failed full refresh. Nil records nothing.
	failures RefreshFailureRecorder
	// hookFailures is nil without WithHookFailureRecorder.
	hookFailures HookFailureRecorder
	// automationDecisions keeps a repeated decision from being recorded twice.
	automationDecisions decisionGuard
	// hookCheckRepeats is for an Aggregator with no webhook pass to share.
	hookCheckRepeats *WebhookUpgrades
	// automationWrites is nil without WithAutomationWriteRecorder.
	automationWrites  AutomationWriteRecorder
	automationRepeats repeatGuard
	heldRefreshes     heldNotes
	branchStatus      branchNotes
	reviewRequests    ReviewRequestRecorder
	observer          func(Snapshot)
	securityAlerts    SecurityAlertRecorder
	ownLogin          func(ctx context.Context, forge Forge) string
}

// WithCIPollInterval sets the base interval PollCI spaces its polls from,
// for a caller that drives PollCI itself rather than through RunCIPoll.
func WithCIPollInterval(d time.Duration) AggregatorOption {
	return func(a *Aggregator) { a.ciBase.Store(int64(d)) }
}

// defaultSettleWindow is how long a pull request a merge or close succeeded
// on stays off the board while the forge still lists it as open. Past it, a
// pull request still listed as open shows again, since something is wrong
// and the user should see it.
const defaultSettleWindow = 2 * time.Minute

// defaultFetchDeadline is how long a refresh waits for every source. Each
// forge call times out on its own after 30 seconds, but one fetch makes many
// calls, so a hung forge could hold the whole snapshot back for far longer.
// Three minutes is well past a slow healthy fetch of a large install; a source
// still fetching then has missed the pass, and its rows are held as it last
// had them (#3019, #4977). A read left running by a person's refresh gets this
// long too (#5059).
const defaultFetchDeadline = 3 * time.Minute

// defaultUserFetchDeadline is how long a refresh a person asked for (the
// Refresh button, a sign-in, a forced refresh) waits for its sources. Someone
// is looking at the board, so it stops waiting for a silent forge sooner than
// the schedule does, and leaves its read running. A minute is twice the
// per-call timeout, and short enough to still feel like the refresh answered
// (#3021, #5059).
const defaultUserFetchDeadline = time.Minute

// defaultWriteBudget is how long a refresh waits for the forge writes that
// follow it: the auto update-branch and auto-merge passes. Each call times out
// on its own after 30 seconds, but a pass makes one call per pull request, so a
// forge that hangs on them could hold every later refresh for minutes. A
// healthy pass is a handful of quick calls; one still running at the budget is
// cut off and the board moves on (#3034).
const defaultWriteBudget = 30 * time.Second

// AggregatorOption configures NewAggregator.
type AggregatorOption func(*Aggregator)

// WithWriteBudget sets how long a refresh waits for its forge writes, and the
// timer it waits with, for tests that drive time by hand.
func WithWriteBudget(d time.Duration, after AfterFunc) AggregatorOption {
	return func(a *Aggregator) { a.writeBudget, a.writeAfter = d, after }
}

// WithSettleWindow sets how long MarkSettled keeps a pull request off the
// board while the forge still lists it.
func WithSettleWindow(d time.Duration) AggregatorOption {
	return func(a *Aggregator) { a.settleWindow = d }
}

// WithFetchDeadline sets how long a refresh waits for its sources, and the
// timer it waits with, for tests that drive time by hand.
func WithFetchDeadline(d time.Duration, after AfterFunc) AggregatorOption {
	return func(a *Aggregator) { a.fetchDeadline, a.fetchAfter = d, after }
}

// WithUserFetchDeadline sets how long a refresh a person asked for waits for
// its sources. WithFetchDeadline still sets the wait of a scheduled one.
func WithUserFetchDeadline(d time.Duration) AggregatorOption {
	return func(a *Aggregator) { a.userFetchDeadline = d }
}

// WithClock sets the clock bot request deadlines read, for tests.
func WithClock(now func() time.Time) AggregatorOption {
	return func(a *Aggregator) { a.now = now }
}

// RunTimer is the timer Run waits on between scheduled refreshes. *time.Timer
// is the real one, wrapped by realRunTimer.
type RunTimer interface {
	C() <-chan time.Time
	Reset(d time.Duration)
	Stop() bool
}

type realRunTimer struct{ *time.Timer }

func (t realRunTimer) C() <-chan time.Time { return t.Timer.C }

func (t realRunTimer) Reset(d time.Duration) { t.Timer.Reset(d) }

// WithRunTimer sets the timer Run waits on, for tests that drive time by hand.
// newTimer is called once, with the first delay.
func WithRunTimer(newTimer func(d time.Duration) RunTimer) AggregatorOption {
	return func(a *Aggregator) { a.newRunTimer = newTimer }
}

// WithActivity makes Run skip its scheduled refresh while act reports the
// dashboard idle, and refresh once when use returns. Refresh and RefreshRepo
// are unaffected: a forced refresh and a webhook delivery run regardless.
func WithActivity(act *Activity) AggregatorOption {
	return func(a *Aggregator) { a.activity = act }
}

// NewAggregator returns an Aggregator whose Get answers an empty snapshot
// until the first Refresh (or Run) completes.
func NewAggregator(sources []Source, opts ...AggregatorOption) *Aggregator {
	a := &Aggregator{
		board:              newBoard(),
		sources:            sources,
		subs:               make(map[chan Snapshot]struct{}),
		refresh:            newCoalescer(),
		repoRefresh:        newKeyedCoalescer(),
		botRequests:        make(map[string]*botEntry),
		boxOverrides:       make(map[string]boxOverride),
		autoMergeOverrides: make(map[string]autoMergeOverride),
		conflictOverrides:  make(map[string]uint64),
		upToDateOverrides:  make(map[string]uint64),
		updateRequests:     make(map[string]*updateEntry),
		now:                time.Now,
		after:              realAfterFunc,
		boardRead:          make(chan struct{}, 1),
		releasesDue:        make(chan struct{}, 1),
		milestonesDue:      make(chan struct{}, 1),
		newRunTimer:        func(d time.Duration) RunTimer { return realRunTimer{time.NewTimer(d)} },
		queuedBuffer:       backoffBuffer,
		fetchDeadline:      defaultFetchDeadline,
		userFetchDeadline:  defaultUserFetchDeadline,
		fetchAfter:         realAfterFunc,
		writeBudget:        defaultWriteBudget,
		writeAfter:         realAfterFunc,
		firstRefreshedCh:   make(chan struct{}),
		scheduled:          NewScheduledMergeWatch(time.Now, realAfterFunc),

		webhookMinInterval: DefaultWebhookMinInterval,
		hookCheckRepeats:   NewWebhookUpgrades(0),
	}
	for _, opt := range opts {
		opt(a)
	}
	a.mergeLog = NewMergeStateLog(nil, a.now)
	a.fetching = make([]atomic.Bool, len(a.sources))
	a.fetchStarted = make([]atomic.Int64, len(a.sources))
	a.started = a.now()
	if a.comparisons == nil {
		a.comparisons = newComparisonLog(a.started, nil)
	}
	a.comparisons.use(context.Background(), a.connections())
	a.checkFacts.log, a.checkFacts.credential = a.comparisons, a.credentialFor
	a.fetchPasses = make([]atomic.Int64, len(a.sources))
	a.firstRead = make([]atomic.Bool, len(a.sources))
	a.flights = make([]atomic.Pointer[flight], len(a.sources))
	a.debounce = newDebouncer(a.debounceOwner, a.now, a.after, webhookQuiet, webhookMaxHold, a.webhookMinInterval)
	a.debounce.enter = a.work.enter
	if a.snapCache != nil {
		a.restoreSnapshot(context.Background())
	}
	if a.seenStore != nil {
		a.restoreWebhookSeen(context.Background())
	}

	return a
}

func settledKey(forge Forge, repo string, number int) string {
	return fmt.Sprintf("%s/%s#%d", forge, repo, number)
}

// MarkSettled records that a merge or close of forge/repo#number just
// succeeded (#835). The pull request leaves the snapshot at once, subscribers
// are told, and later refreshes keep it off the board while the forge still
// lists it as open. The server knows the action worked, so it decides what is
// listed instead of leaving every client to wait for the forge to catch up.
func (a *Aggregator) MarkSettled(forge Forge, repo string, number int) {
	a.markRemoved(forge, repo, number, false)
}

// MarkMerged is MarkSettled for a merge, so a stack the pull request was in
// counts it as merged.
func (a *Aggregator) MarkMerged(forge Forge, repo string, number int) {
	a.markRemoved(forge, repo, number, true)
}

func (a *Aggregator) markRemoved(forge Forge, repo string, number int, merged bool) {
	a.mu.Lock()
	next, _ := apply(a.board, removal{forge: forge, repo: repo, number: number, merged: merged, seq: a.currentSeq()}, time.Now())
	a.board = next
	a.mu.Unlock()

	a.scheduled.removed(forge, repo, number, merged)
	a.notify(next.snap)
	a.forgetAutoUpdateChoice(settledKey(forge, repo, number))
}

// forgetAutoUpdateTimeout bounds the delete forgetAutoUpdateChoice makes.
const forgetAutoUpdateTimeout = 5 * time.Second

// forgetAutoUpdateChoice deletes the pull request's own automatic-update
// choice when it merged or closed. Done here, where every close is told to the
// aggregator (a merge or close through this app, a closed delivery, an
// auto-merge), so a pull request that reopens before any refresh saw it gone
// follows its repo again. The background pass still forgets the ones it finds
// gone, which covers a close nobody told it about. A failure is logged and left
// to that pass.
func (a *Aggregator) forgetAutoUpdateChoice(key string) {
	if a.autoUpdate == nil {
		return
	}
	// A local delete, but MarkSettled has no request to inherit a deadline
	// from, and a stuck database must not hold up a merge or a webhook.
	ctx, cancel := context.WithTimeout(context.Background(), forgetAutoUpdateTimeout)
	defer cancel()
	if err := a.autoUpdate.lister.ForgetPullRequestAutoUpdates(ctx, []string{key}); err != nil {
		slog.Warn("could not forget a settled pull request's update choice", "pull_request", key, "error", err)
	}
}

// Unsettle forgets a MarkSettled for forge/repo#number, for a pull request
// that was reopened: the next refresh lists it again instead of holding it
// back. The snapshot itself is left to that refresh.
func (a *Aggregator) Unsettle(forge Forge, repo string, number int) {
	a.mu.Lock()
	defer a.mu.Unlock()
	a.board, _ = apply(a.board, reopening{forge: forge, repo: repo, number: number}, time.Now())
}

// settledRemoval is a pull request MarkSettled is holding back, or an issue
// that closed, and since when: seq as removal has it, at for the settle window.
type settledRemoval struct {
	forge Forge
	repo  string
	issue bool
	seq   uint64
	at    time.Time
}

// FirstRefreshDone reports whether nothing is left to wait for from the first
// Refresh. Normally it has completed, with every source's result or its
// unreachable ForgeHealth entry in the snapshot. A forge that failed still
// counts: done means "tried", not "succeeded". It is also true for an
// Aggregator whose Run was cancelled before it started: no first refresh is
// coming, and the snapshot has nothing from one.
func (a *Aggregator) FirstRefreshDone() bool { return a.firstRefreshed.Load() }

// WaitFirstRefresh blocks until the first refresh has completed, ctx is done or
// max passes, whichever comes first. A snapshot read before that is the empty
// one, which a page shows as "no pull requests" until the fetch lands (#1194).
func (a *Aggregator) WaitFirstRefresh(ctx context.Context, limit time.Duration) {
	if a.restored.Load() {
		// The saved snapshot, marked stale, is already something to show.
		return
	}
	timer := time.NewTimer(limit)
	defer timer.Stop()
	select {
	case <-a.firstRefreshedCh:
	case <-ctx.Done():
	case <-timer.C:
	}
}

// Subscribe returns a channel that receives the new Snapshot after every
// completed Refresh, and a function to stop receiving them. The channel is
// buffered by exactly one — a subscriber that falls behind (an SSE client
// whose write is blocked on a slow network) never makes Refresh itself
// block; it just misses an intermediate update and catches up on the next
// one. Call the returned function when done, typically via defer: it
// closes the channel, so a range over it ends cleanly.
func (a *Aggregator) Subscribe() (<-chan Snapshot, func()) {
	ch := make(chan Snapshot, 1)

	a.subsMu.Lock()
	a.subs[ch] = struct{}{}
	a.subsMu.Unlock()

	unsubscribe := func() {
		a.subsMu.Lock()
		if _, ok := a.subs[ch]; ok {
			delete(a.subs, ch)
			close(ch)
		}
		a.subsMu.Unlock()
	}

	return ch, unsubscribe
}

// notify delivers snap to every current subscriber without blocking — see
// Subscribe's doc comment on why a full channel is never waited on. A
// subscriber that has not read the previous snapshot yet has it replaced:
// what it needs is the newest state, and keeping the stale one instead left a
// merged pull request on a stream client's board until the next refresh
// (#966). subsMu serialises senders, so the send after the drain finds room.
func (a *Aggregator) notify(snap Snapshot) {
	a.subsMu.Lock()
	defer a.subsMu.Unlock()
	a.send(snap)
}

// notifyCurrent delivers the current snapshot. It reads it under subsMu, so a
// refresh that publishes in between can't have its newer board replaced in a
// subscriber's one-slot buffer by the older one read first (#6448).
func (a *Aggregator) notifyCurrent() {
	a.subsMu.Lock()
	defer a.subsMu.Unlock()
	a.send(a.Get())
}

// send puts snap in every subscriber's buffer. The caller holds subsMu.
func (a *Aggregator) send(snap Snapshot) {
	snap.SecretAlertsRevision = a.secretRevision.Load()
	snap.Publication = a.publications.Add(1)
	a.scheduled.observe(snap, a.Republish)
	if a.observer != nil {
		a.observer(snap)
	}
	for ch := range a.subs {
		select {
		case <-ch:
		default:
		}
		select {
		case ch <- snap:
		default:
		}
	}
}

// Republish tells every subscriber the current snapshot again, for a change a
// client reads next to it that the snapshot itself doesn't hold, like a queued
// action (#756).
func (a *Aggregator) Republish() { a.notifyCurrent() }

// Get returns the current snapshot. Safe to call concurrently with Refresh.
func (a *Aggregator) Get() Snapshot {
	a.mu.RLock()
	defer a.mu.RUnlock()

	snap := a.snap
	snap.SecretAlertsRevision = a.secretRevision.Load()

	return snap
}

// Refresh fetches every source concurrently and replaces the snapshot with
// the merged result, and does not return until a pass that started at or
// after this call has completed — see coalescer's doc comment for the
// guarantee and the incident behind it. A source's own Fetch never
// returns an error — a forge it can't reach at all shows up as an
// unreachable ForgeHealth entry instead, so one broken forge never drops
// the other's data.
func (a *Aggregator) Refresh(ctx context.Context) {
	end, ok := a.work.enter()
	if !ok {
		return
	}
	defer end()

	if !background(ctx) {
		// Counted before it queues, so a run already in flight that this call
		// ends up waiting on still treats it as the person's refresh. The queued
		// runner's counts for that too, but nobody waits on it, so it shortens
		// no pass.
		a.userRefreshes.Add(1)
		defer a.userRefreshes.Add(-1)
		if !unattended(ctx) {
			a.waitingPeople.Add(1)
			defer a.waitingPeople.Add(-1)
			a.joinPass()
		}
	}
	a.refresh.do(func() { a.refreshOnce(apistats.WithKind(ctx, apistats.KindFull)) })
}

// RefreshAfresh is Refresh for a person's click: advisories and branch rules
// still within their lifetime are read again.
func (a *Aggregator) RefreshAfresh(ctx context.Context) {
	a.expireNext.Store(true)
	a.Refresh(ctx)
}

func (a *Aggregator) expireCached() {
	for _, src := range a.sources {
		if expirer, ok := src.(CacheExpirer); ok {
			expirer.ExpireCached()
		}
	}
}

// unattendedKey marks a refresh a user action needs but nobody is watching, so
// it may use the reserve and still wait as long as the schedule does.
type unattendedKey struct{}

func unattended(ctx context.Context) bool {
	v, _ := ctx.Value(unattendedKey{}).(bool)

	return v
}

// backgroundKey marks a context whose refresh nobody asked for, so it leaves the
// reserve for user actions alone.
type backgroundKey struct{}

func background(ctx context.Context) bool {
	v, _ := ctx.Value(backgroundKey{}).(bool)

	return v
}

// refreshBackground is Refresh for the schedule: it holds back from a forge
// whose budget is at its reserve, which Refresh (a force refresh, a sign-in)
// does not.
func (a *Aggregator) refreshBackground(ctx context.Context) {
	a.Refresh(context.WithValue(ctx, backgroundKey{}, true))
}

// RefreshRepo refreshes just the named repository's pull requests and
// issues, merging the result into the current snapshot in place of that
// repo's previous entries rather than replacing the whole snapshot — the
// scoped counterpart to Refresh, for a webhook delivery that already
// knows exactly which repo changed. Reports false if no configured
// Source drives forge, or if the one that does can't do a scoped fetch
// (RepoRefresher, the same optional-capability pattern as RateLimiter) —
// the caller's own signal to fall back to a full Refresh, so a repo
// never silently goes unrefreshed just because its Source can't do this
// yet.
//
// Concurrent calls for the same repo coalesce the same way Refresh's own
// calls do — see coalescer — keyed so an unrelated repo's own refresh
// never waits on this one.
//
// attrs are slog key/value pairs added to the "scoped refresh failed" line, so
// a caller that knows why it refreshed (a webhook delivery's id and pull
// request number) can have the failure say so (#966).
func (a *Aggregator) RefreshRepo(ctx context.Context, forge Forge, owner, name, fullName string, attrs ...any) bool {
	refresher := a.repoRefresherFor(forge)
	if refresher == nil {
		return false
	}
	end, ok := a.work.enter()
	if !ok {
		return true
	}
	defer end()

	if _, held := a.scopedHold(ctx, forge, owner, name); held {
		// What is left is for the person clicking. Reporting the refresh as
		// run keeps the caller from falling back to a full one, which costs
		// more; the next full refresh picks the change up.
		return true
	}
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	defer a.work.cancelOnStop(cancel)()
	a.fetchRepo(ctx, refresher, forge, owner, name, fullName, nil, attrs...)

	return true
}

// scopedHold is holdFor for a one-repo refresh that a webhook asks for. One a
// poll asks for has been checked by the poll already.
func (a *Aggregator) scopedHold(ctx context.Context, forge Forge, owner, name string) (time.Time, bool) {
	if kind := apistats.KindFrom(ctx); kind != apistats.KindUnknown && kind != apistats.KindScopedWebhook {
		return time.Time{}, false
	}

	until, held := a.holdFor(a.Get(), forge, owner, name, apistats.KindScopedWebhook)
	if held {
		a.noteHeldRefresh(ctx, forge, owner, name, until)
	}

	return until, held
}

// The ranks of the callers sharing one repo's fetch. One fetch serves them all,
// so it is made for the highest: a webhook's is paced, and a poll or a person
// waiting with it must not be held back or have its read charged to that share.
const (
	rankWebhook = iota + 1
	rankOther
)

// fetchRepo reads one repo and merges it, whatever the budgets say. A webhook's
// read that the repo's share of the budget doesn't allow yet is left to later,
// which runs once it does. A nil later reads regardless.
func (a *Aggregator) fetchRepo(ctx context.Context, refresher RepoRefresher, forge Forge, owner, name, fullName string, later func(), attrs ...any) {
	key := string(forge) + "/" + fullName
	scoped := scopedRefreshContext(ctx, fullName)
	webhook := apistats.KindFrom(scoped) == apistats.KindScopedWebhook
	rank := rankOther
	if webhook {
		rank = rankWebhook
	}
	a.repoRefresh.doRanked(key, rank, func() {
		// Asked here, not only when the delivery came due: it may have waited
		// behind a run whose cost wasn't known yet.
		if until, held := a.debounce.heldUntil(key); held && webhook && later != nil {
			a.debounce.deferUntil(ctx, key, until, later)

			return
		}
		started := a.now()
		tallied, tally := apistats.WithTally(scoped)
		seq := a.beginRead(forge)
		defer a.openReads.end(seq, forge)
		var branch *MainBranch
		var branchOK bool
		prs, issues, err := refresher.FetchRepo(tallied, owner, name, fullName)
		if err == nil {
			a.explainQueueExits(tallied, forge, prs)
			branch, branchOK = a.fetchMainBranch(tallied, refresher, forge, owner, name, fullName)
		}
		// Charged for the read alone, failed or not, before the merge goes on
		// to work that isn't this repository's.
		if webhook {
			a.chargeWebhook(forge, owner, name, key, started, tally.Spent().GraphQL)
		}
		if err != nil {
			slog.Warn("scoped refresh failed", append([]any{"forge", forge, "repo", fullName, "error", err}, attrs...)...)
			if webhook {
				a.noteFailedRefresh(ctx, forge, fullName, err)
			}

			return
		}
		a.mergeRepo(scoped, forge, fullName, seq, prs, issues, branch, branchOK)
	})
}

// mergedSince reports whether a scoped refresh of forge/fullName has been merged
// whose fetch began after the sequence number since.
func (a *Aggregator) mergedSince(forge Forge, fullName string, since uint64) bool {
	a.mu.RLock()
	defer a.mu.RUnlock()

	return a.scopedSeq[repoKey{forge, fullName}] > since
}

// scopedRefreshContext tags a one-repo fetch with the repo, and with a webhook
// as its cause unless the caller already named one (the CI poll does).
func scopedRefreshContext(ctx context.Context, fullName string) context.Context {
	if apistats.KindFrom(ctx) == apistats.KindUnknown {
		ctx = apistats.WithKind(ctx, apistats.KindScopedWebhook)
	}

	return apistats.WithRepo(ctx, fullName)
}

// repoRefresherFor is the Source that drives forge when it can fetch one repo
// on its own, or nil when no Source drives forge or the one that does can't.
func (a *Aggregator) repoRefresherFor(forge Forge) RepoRefresher {
	for _, src := range a.sources {
		if src.Forge() != forge {
			continue
		}
		r, ok := src.(RepoRefresher)
		if !ok {
			return nil
		}

		return r
	}

	return nil
}

// fetchMainBranch re-reads fullName's default branch when the source can, or
// returns nil, which leaves the row as it was. A failed read is logged and also
// leaves it, so one flaky call never blanks the row. The bool is false only for
// a failed read: a source that never reads the branch has nothing to be stale
// about.
func (a *Aggregator) fetchMainBranch(ctx context.Context, src RepoRefresher, forge Forge, owner, name, fullName string) (*MainBranch, bool) {
	refresher, ok := src.(MainBranchRefresher)
	if !ok {
		return nil, true
	}
	branch, err := refresher.FetchMainBranch(ctx, owner, name, fullName)
	if err != nil {
		slog.Warn("scoped default branch refresh failed", "forge", forge, "repo", fullName, "error", err)

		return nil, false
	}

	return &branch, true
}

// mergeRepo puts a scoped refresh of forge/fullName into the snapshot.
func (a *Aggregator) mergeRepo(ctx context.Context, forge Forge, fullName string, seq uint64, prs []PullRequest, issues []Issue, branch *MainBranch, branchOK bool) {
	a.mergeRead(ctx, forge, seq, readRows{}, repoRead{forge: forge, seq: seq, fullName: fullName, pullRequests: prs, issues: issues, branch: branch, branchOK: branchOK})
}

// mergeRead applies a read of some of one forge's repos, then tracks the
// requests the rows it wrote carry. read names the pull requests the forge
// answered for; the zero value means all.
func (a *Aggregator) mergeRead(ctx context.Context, forge Forge, seq uint64, read readRows, c change) {
	a.checkDependabotAcks(ctx)

	a.mu.Lock()
	a.openReads.end(seq, forge)
	at := time.Now()
	next, eff := apply(a.board, c.whileBehind(a.behindForges()).whileOpen(a.openReads.oldest(a.forges())), at)
	branchNews := a.noteBranchOutcomes(ctx, a.snap.MainBranches, next.snap.MainBranches, eff.branches, at)
	a.noteRecorders(&branchNews, a.snap, next.snap, at)
	if eff.wrote {
		// Under mu, which every tick and request takes, so none lands between
		// the settling and the swap (#976).
		a.settleBoxOverrides(next.snap.PullRequests, seq, eff.covers, read)
		a.settleAutoMergeOverrides(next.snap.PullRequests, seq, eff.covers, read)
		a.settleConflictOverrides(next.snap.PullRequests, seq, eff.covers, read)
		a.settleUpToDateOverrides(next.snap.PullRequests, seq, eff.covers, read)
		a.applyBotRequests(next.snap.PullRequests, seq, eff.covers)
		// A request recorded since applyBotRequests ran lives only in the
		// registry and on the snapshot this one replaces (#976).
		a.annotateBotRequests(next.snap.PullRequests)
		a.board = next
		a.recordComparisons(eff.compared)
	}
	fullSeq := a.fullSeq[forge]
	a.mu.Unlock()
	a.comparisons.flush()
	a.sayBranchStatus(ctx, branchNews)

	for _, repo := range eff.overtaken {
		slog.Debug("scoped refresh dropped, a full refresh read the forge after it began", "forge", forge, "repo", repo, "seq", seq, "full_seq", fullSeq)
	}
	// A read that lands after the sources were replaced was made with the old
	// ones: nobody is told about it.
	if !eff.wrote || a.retired.Load() {
		return
	}

	a.notify(next.snap)
	a.runWrites(ctx, next.snap)
}

// queuedWrite is the newest snapshot waiting for the running pass to end. It
// keeps the context of the refresh that brought it, so the pass it gets runs
// under that refresh's values and not the ones of the pass that was in the
// way, and counts how many snapshots it stands in for.
type queuedWrite struct {
	snap Snapshot
	ctx  context.Context //nolint:containedctx // carried to the pass this snapshot waits for
	n    int
}

// runWrites runs the auto update-branch and auto-merge passes against snap and
// waits for them at most writeBudget. A forge that hangs on a write would
// otherwise hold the single-flight refresh, and with it every later one (#3034).
//
// Past the budget the passes' context is cancelled, so the call in flight
// returns and the refresh moves on; the passes stop there, and only the pull
// request whose call was in flight keeps its back-off. One pass runs at a time.
// A snapshot that arrives while one is running, a scoped refresh's "CI passed,
// merge now" included, waits for it to end and then gets a pass of its own with
// a budget of its own. Only the newest waiting snapshot is kept, since it holds
// everything an older one did.
func (a *Aggregator) runWrites(ctx context.Context, snap Snapshot) {
	if a.retired.Load() {
		return
	}

	a.writeMu.Lock()
	if a.writing {
		n := 1
		if a.queuedWrites != nil {
			n += a.queuedWrites.n
		}
		a.queuedWrites = &queuedWrite{snap: snap, ctx: ctx, n: n}
		a.writeMu.Unlock()
		slog.Debug("forge writes are still running, the next pass waits for them")

		return
	}
	a.writing = true
	a.writeMu.Unlock()

	done, expired, cancel := a.startWrites(ctx, snap)
	select {
	case <-done:
	case <-expired:
		slog.Warn("forge writes ran past their budget, moving on", slog.Duration("budget", a.writeBudget))
	case <-ctx.Done():
		cancel()
	}
}

// startWrites runs one pass in a goroutine of its own, on a context that
// outlives ctx's cancellation so a pass queued behind it isn't born dead. The
// budget timer cancels that context and closes expired; done closes once the
// pass has ended and handed over to a queued one, if any. The goroutine ends
// when the calls in flight return, which cancelling makes a real HTTP call do.
func (a *Aggregator) startWrites(ctx context.Context, snap Snapshot) (done, expired <-chan struct{}, cancel context.CancelFunc) {
	wctx, cancel := context.WithCancel(context.WithoutCancel(ctx))
	d := make(chan struct{})
	e := make(chan struct{})
	release := a.work.cancelOnStop(cancel)
	stop := a.writeAfter(a.writeBudget, func() {
		cancel()
		close(e)
	})

	a.work.run(func() {
		a.runAutoUpdateBranch(wctx, snap)
		a.runAutoMerge(wctx, snap)
		stop()
		release()
		cancel()
		a.finishWrites()
		close(d)
	})

	return d, e, cancel
}

// finishWrites ends a pass: it starts the queued one, if a refresh left one,
// and otherwise frees the slot. Snapshots that waited are one warning, since
// they only pile up when a pass ran long.
func (a *Aggregator) finishWrites() {
	a.writeMu.Lock()
	queued := a.queuedWrites
	a.queuedWrites = nil
	// A pass queued for the sources that were replaced is dropped: its snapshot
	// came from the old GitHub App.
	if queued == nil || a.retired.Load() {
		a.writing = false
		queued = nil
	}
	a.writeMu.Unlock()

	if queued != nil {
		slog.Warn("forge writes queued behind a running pass now run", "snapshots", queued.n)
		a.startWrites(queued.ctx, queued.snap)
	}
}

// withMainBranch is rows with forge/fullName's row replaced by branch, or rows
// itself when branch is nil. It never edits rows in place: a reader may hold it.
func withMainBranch(rows []MainBranch, forge Forge, fullName string, branch *MainBranch) []MainBranch {
	if branch == nil {
		return rows
	}
	out := make([]MainBranch, 0, len(rows)+1)
	replaced := false
	for _, r := range rows {
		if r.Forge == forge && r.FullName == fullName {
			out = append(out, *branch)
			replaced = true

			continue
		}
		out = append(out, r)
	}
	if !replaced {
		out = append(out, *branch)
	}

	return out
}

// sortByRecency orders both slices most-recently-updated first, the order the
// Sort control's Last activity default promises (#1532). Readiness plays no
// part: #536 floated ready-to-merge pull requests above newer ones, which made
// the label untrue, and the Ready quick filter (IsReadyToMerge) finds them now.
// Without a sort at all, a snapshot's order was purely an accident of merge
// order: the client's own paginated board (25 items per page) never re-sorts
// either, so whichever repo a scoped refresh had just appended to the tail of
// the list could knock a brand new issue clean off page 1, the real incident
// behind #162.
func sortByRecency(prs []PullRequest, issues []Issue) {
	slices.SortFunc(prs, func(a, b PullRequest) int { return b.UpdatedAt.Compare(a.UpdatedAt) })
	slices.SortFunc(issues, func(a, b Issue) int { return b.UpdatedAt.Compare(a.UpdatedAt) })
}

// sourceResult is what a source answered, and whether the answer came from
// asking it. The answer of a source that was not asked is the snapshot's rows
// carried over, which no fetch read.
type sourceResult struct {
	Result

	asked bool
	// missed is set when the source gave no answer in time: the pass hit its
	// deadline, or skipped it because the last fetch was still running. It is
	// a slow forge, not a failed one, and counts toward ForgeFailureThreshold.
	missed bool
	// late is set, and the rest is empty, when the source's read is still
	// running behind the pass.
	late *flight
}

// fetchSources asks every source for its data at once and answers in the
// order of a.sources. Each answer says whether its source was asked: the
// others were answered from the snapshot.
func (a *Aggregator) fetchSources(ctx context.Context, seq uint64) []sourceResult {
	results := make([]sourceResult, len(a.sources))

	earlier, ctx := a.earlierHeld(ctx)

	// Buffered for every source, so a fetch that answers after the deadline
	// finds room and its goroutine ends.
	answers := make(chan sourceAnswer, len(a.sources))
	pending := map[int]*flight{}
	fetched := false
	// Started before any fetch, so a deadline cannot pass unseen.
	pass, deadline, endPass := a.beginPass(ctx)
	defer endPass()
	for i, src := range a.sources {
		n := a.fetchPasses[i].Add(1)
		if last := a.flights[i].Load(); last != nil && last.in(flightLeft) {
			// Still within the scheduled deadline: slow, not silent.
			results[i] = sourceResult{late: last}
			slog.Warn("fetch skipped, the last one is still running", "forge", src.Forge(), "path", "skipped", "running_for", a.fetchAge(i), "since_start", a.sinceStart(), "pass", n)

			continue
		}
		if health, ok := exhaustedHealth(earlier, src.Forge(), a.now()); ok {
			// No budget left until the reset: a call would only fail, and
			// the attempt itself counts against the forge (#755). Keep the
			// last rows and the exhausted budget, so the banner holds.
			// The rows are old, and stay so if the reset passes before the
			// pass ends: a queued action is not decided from them.
			health = notSlow(health)
			health.rowsHeld = true
			results[i].Result = carryOver(Result{Health: health}, earlier, src.Forge())

			continue
		}
		if background(ctx) && a.userRefreshes.Load() == 0 {
			if left, held := a.leftAtReserve(earlier, src.Forge()); held {
				results[i].Result = left

				continue
			}
		}
		if !a.fetching[i].CompareAndSwap(false, true) {
			// The last fetch is still running. Asking again would only add
			// load to a forge that is struggling (#3021).
			results[i] = sourceResult{Health: a.unreachableFrom(earlier, i), missed: true}
			slog.Warn("fetch skipped, the last one is still running", "forge", src.Forge(), "path", "skipped", "running_for", a.fetchAge(i))

			continue
		}
		fetched = true
		fetchCtx, cancel := context.WithCancel(ctx)
		f := &flight{i: i, pass: n, seq: seq, cancel: cancel, reads: &a.openReads, forge: src.Forge()}
		defer f.release()
		pending[i] = f
		a.flights[i].Store(f)
		a.fetchStarted[i].Store(a.now().UnixNano())
		a.work.run(func() { a.fetchOne(ctx, fetchCtx, f, src, answers) })
	}
	a.collectAnswers(ctx, results, pending, answers, pass, deadline, earlier)
	a.notePass(ctx, fetched)
	a.noteSpend(results)

	return results
}

// beginPass starts the wait that ends a pass over the sources and makes the
// pass visible to joinPass. It returns the pass, the wait it was given, and the
// function that ends the pass.
func (a *Aggregator) beginPass(ctx context.Context) (*fetchPass, time.Duration, func()) {
	fp := &fetchPass{timedOut: make(chan struct{}), started: a.now()}
	a.passMu.Lock()
	a.pass = fp
	a.passMu.Unlock()
	// Read after the pass is visible to joinPass, so a click is either seen
	// here or finds the pass there.
	deadline := a.userFetchDeadline
	if (background(ctx) || unattended(ctx)) && a.waitingPeople.Load() == 0 {
		deadline = a.fetchDeadline
	}
	// Armed before any fetch, so a deadline cannot pass unseen.
	fp.arm(a.fetchAfter, deadline, deadline < a.fetchDeadline)

	return fp, deadline, func() {
		a.passMu.Lock()
		a.pass = nil
		a.passMu.Unlock()
		fp.stopTimers()
	}
}

// fetchOne asks f's source and sends its answer. The in-flight mark clears
// whether or not the refresh still listens, and even if Fetch exits its
// goroutine. An answer to a read the pass left behind is applied here, on ctx,
// the pass's own context; one to a read given up on is dropped.
func (a *Aggregator) fetchOne(ctx, fetchCtx context.Context, f *flight, src Source, answers chan<- sourceAnswer) {
	defer a.work.cancelOnStop(f.cancel)()
	var res Result
	func() {
		defer a.fetching[f.i].Store(false)
		res = src.Fetch(a.reportingHookChecks(fetchCtx))
		a.explainQueueExits(fetchCtx, src.Forge(), res.PullRequests)
	}()
	a.logFetchOutcome(!f.in(flightWaited) || fetchCtx.Err() != nil, f, src.Forge(), res)
	if f.deliver(answers, res) == flightLeft {
		f.cancel()
		a.applyLate(ctx, f, sourceResult{Result: res, asked: true})
	}
}

// fetchAge is how long source i's running fetch has been going.
func (a *Aggregator) fetchAge(i int) time.Duration {
	return a.now().Sub(time.Unix(0, a.fetchStarted[i].Load()))
}

// logFetchOutcome says how long a fetch took and how it ended, so a forge
// shown as unreachable can be told from one that answered slowly (#4977). A
// fetch that returns after its pass stopped waiting ("late") is a Warn, as is
// a failure; a good answer is Debug. It logs the error kind, never the text.
func (a *Aggregator) logFetchOutcome(late bool, f *flight, forge Forge, res Result) {
	took := a.fetchAge(f.i)
	since := a.sinceStart()
	switch {
	case late:
		slog.Warn("fetch finished", "forge", forge, "duration", took, "outcome", "late", "since_start", since, "pass", f.pass)
	case !res.Health.Reachable:
		slog.Warn("fetch finished", "forge", forge, "duration", took, "outcome", "error", "path", "error", "error_kind", res.Health.ErrorKind, "since_start", since, "pass", f.pass)
	default:
		slog.Debug("fetch finished", "forge", forge, "duration", took, "outcome", "ok")
	}
	if res.Health.Reachable && a.firstRead[f.i].CompareAndSwap(false, true) {
		slog.Info("first full read since start", "forge", forge, "since_start", since, "pass", f.pass, "duration", took, "late", late)
	}
}

// sinceStart is how long ago this Aggregator was made.
func (a *Aggregator) sinceStart() time.Duration { return a.now().Sub(a.started) }

// sourceAnswer is one source's fetch result, by its place in a.sources.
type sourceAnswer struct {
	i   int
	res Result
}

// collectAnswers fills results from answers until every source in pending has
// answered or the pass's wait ends. A wait shorter than the scheduled deadline
// leaves the reads still pending to run on (#5059). Otherwise such a source gets
// an unreachable result, so the aggregator shows the rows it last had, marked
// stale (#3019).
func (a *Aggregator) collectAnswers(ctx context.Context, results []sourceResult, pending map[int]*flight, answers <-chan sourceAnswer, pass *fetchPass, deadline time.Duration, earlier Snapshot) {
	for len(pending) > 0 {
		select {
		case ans := <-answers:
			takeAnswer(results, pending, ans)
		case <-pass.timedOut:
			// Marked before the drain, so no answer can land after it.
			for _, f := range pending {
				f.stopWaiting(pass.early)
			}
			drainAnswers(results, pending, answers)
			for i, f := range pending {
				if pass.early {
					results[i] = a.leaveRunning(ctx, f, pass.started, deadline)
				} else {
					results[i] = a.giveUp(f, deadline, earlier)
				}
			}

			return
		}
	}
}

func takeAnswer(results []sourceResult, pending map[int]*flight, ans sourceAnswer) {
	results[ans.i] = sourceResult{Result: ans.res, asked: true}
	delete(pending, ans.i)
}

// drainAnswers takes the answers that arrived with the deadline, which still
// count.
func drainAnswers(results []sourceResult, pending map[int]*flight, answers <-chan sourceAnswer) {
	for {
		select {
		case ans := <-answers:
			takeAnswer(results, pending, ans)
		default:
			return
		}
	}
}

// leaveRunning is the result for a read the pass stops waiting for while it
// goes on.
func (a *Aggregator) leaveRunning(ctx context.Context, f *flight, started time.Time, waited time.Duration) sourceResult {
	slog.Info("stopped waiting for a fetch, which goes on", "forge", a.sources[f.i].Forge(), "path", "waiting", "running_for", a.fetchAge(f.i), "deadline", waited)
	a.leave(ctx, f, started)

	return sourceResult{late: f}
}

// giveUp cancels a read still pending at the scheduled deadline and is the
// missed result for it.
func (a *Aggregator) giveUp(f *flight, deadline time.Duration, earlier Snapshot) sourceResult {
	f.cancel()
	slog.Warn("fetch deadline passed with the forge still fetching", "forge", a.sources[f.i].Forge(), "path", "deadline", "running_for", a.fetchAge(f.i), "deadline", deadline)

	return sourceResult{Health: a.unreachableFrom(earlier, f.i), asked: true, missed: true}
}

// unreachableFrom is source i's health from snap, marked unreachable, so its
// rate limits still show.
func (a *Aggregator) unreachableFrom(snap Snapshot, i int) ForgeHealth {
	forge := a.sources[i].Forge()
	h, _ := healthOf(snap, forge)
	h.Forge = forge

	return markUnreachable(h)
}

// markUnreachable is h for a forge that did not answer, so the aggregator
// keeps the rows it last had, marked stale. The rest of h, such as its rate
// limits, is left as it was. A forge still Starting is returned unchanged: its
// first fetch has not answered, so it is starting up, not down, until
// endStarting says otherwise.
func markUnreachable(h ForgeHealth) ForgeHealth {
	if h.Starting {
		return h
	}
	kind := ForgeErrorUnreachable
	h.Reachable = false
	h.Error = HumanizeForgeError(kind)
	h.ErrorKind = kind
	h.Cause = ""
	h.RowsReadAt = nil

	return h
}

// fetchPass is one pass over the sources and the wait that ends it. Its timers
// all close timedOut, so whichever comes first ends the wait.
type fetchPass struct {
	timedOut chan struct{}
	started  time.Time
	once     sync.Once
	// early says the wait that ended was shorter than the scheduled deadline.
	// Read it after timedOut closes.
	early bool

	mu    sync.Mutex
	stops []func() bool
	user  bool
	ended bool
}

func (p *fetchPass) fire(early bool) {
	p.once.Do(func() {
		p.early = early
		close(p.timedOut)
	})
}

func (p *fetchPass) arm(after AfterFunc, d time.Duration, early bool) {
	stop := after(d, func() { p.fire(early) })
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.ended {
		stop()

		return
	}
	p.stops = append(p.stops, stop)
}

func (p *fetchPass) stopTimers() {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.ended = true
	for _, stop := range p.stops {
		stop()
	}
}

// joinPass is for a person's refresh that may land on a pass already waiting
// out the schedule's longer deadline. It adds the user deadline, counted from
// when the pass began, so the click does not wait out the rest of the three
// minutes on a forge that is not answering (#3021).
func (a *Aggregator) joinPass() {
	a.passMu.Lock()
	fp := a.pass
	a.passMu.Unlock()
	if fp == nil {
		return
	}
	fp.mu.Lock()
	first := !fp.user
	fp.user = true
	fp.mu.Unlock()
	if !first {
		return
	}
	fp.arm(a.fetchAfter, max(a.userFetchDeadline-a.now().Sub(fp.started), 0), a.userFetchDeadline < a.fetchDeadline)
}

// notSlow is h without ForgeCauseSlow and its RowsReadAt, which are about the latest pass only: a
// pass that does not ask the forge must not inherit it. ForgeCauseStarting
// stays, since nothing has answered yet, and so does a forge never read.
func notSlow(h ForgeHealth) ForgeHealth {
	if h.Cause == ForgeCauseSlow && !h.NeverRead() {
		h.Cause = ""
		h.RowsReadAt = nil
	}

	return h
}

// exhaustedHealth returns forge's health from snap when one of its budgets is
// spent and its reset is still ahead, so a fetch before then cannot work.
func exhaustedHealth(snap Snapshot, forge Forge, now time.Time) (ForgeHealth, bool) {
	for _, h := range snap.Forges {
		if h.Forge != forge {
			continue
		}
		for _, rl := range [2]*RateLimit{h.RateLimitGraphQL, h.RateLimitREST} {
			if rl != nil && rl.Limit > 0 && rl.Remaining == 0 && rl.ResetsAt.After(now) {
				h.RefreshHeldUntil = nil

				return h, true
			}
		}
	}

	return ForgeHealth{}, false
}

func (a *Aggregator) refreshOnce(ctx context.Context) {
	// Taken here, not by the caller: a click queued behind a running pass is
	// answered by the pass that follows it.
	if a.expireNext.Swap(false) {
		a.expireCached()
	}
	defer a.noteBoardRead()
	seq := a.beginRead("")
	// Deferred before the fetch: a read dropped below recorded stamps too.
	defer a.endFullRead(seq)
	results := a.fetchSources(a.refreshContext(ctx), seq)
	if ctx.Err() != nil {
		// The process (or the caller) ended this read. What the sources made of
		// a cancelled request says nothing about the forge, and publishing it
		// would show every forge as unreachable to the stream's last readers
		// (#6823). The previous board stays as it was.
		a.markFirstRefreshed()

		return
	}
	// It asks the forge, so it stays outside foldMu: a hang holds up no one else.
	a.checkDependabotAcks(ctx)

	a.foldMu.Lock()
	a.mu.RLock()
	before := a.board
	a.mu.RUnlock()

	at := time.Now()
	c := fullRead{seq: seq, forges: make([]forgeRead, len(results))}
	for i, sr := range results {
		logFailedRefresh(sr, a.sources[i].Forge())
		c.forges[i] = a.forgeReadOf(i, sr)
	}
	// Asking a forge's status page is a request, so it is made here, on what
	// apply is about to make of the read, and handed to apply as a value.
	a.noteHealth(ctx, before, c.forges, a.behindForges(), at)
	read := rowsRead(results)

	a.mu.Lock()
	previous := a.snap
	a.openReads.end(seq, "")
	// Under mu, so a MarkSettled is either seen here or runs on the new board.
	next, eff := apply(a.board, c.whileBehind(a.behindForges()).whileOpen(a.openReads.oldest(a.forges())), at)
	branchNews := a.noteBranchOutcomes(ctx, previous.MainBranches, next.snap.MainBranches, eff.branches, at)
	a.noteRecorders(&branchNews, previous, next.snap, at)
	a.settleFullRead(next, eff, seq, read)
	a.board = next
	a.recordComparisons(eff.compared)
	a.mu.Unlock()
	a.foldMu.Unlock()
	// Not left to endFullRead: the writes below can be slow, and an unarchive
	// meanwhile ends the hold, leaving the stamps this read recorded.
	a.flushFullRead()
	a.sayBranchStatus(ctx, branchNews)
	a.markFirstRefreshed()

	logRateLimitTransitions(previous.Forges, next.snap.Forges)
	for i, sr := range results {
		a.recordFailedRefresh(ctx, sr, a.sources[i].Forge(), next.snap)
	}

	a.publish(ctx, next.snap)
	a.afterPublish(ctx, next.snap)
}

// flushFullRead does what a folded read owes before it is published, outside
// the locks.
func (a *Aggregator) flushFullRead() {
	a.rereadHeldArchives()
	a.comparisons.flush()
}

// afterPublish is what a full read does with its snapshot once it is out: the
// housekeeping and the writes that follow from it.
func (a *Aggregator) afterPublish(ctx context.Context, snap Snapshot) {
	a.pruneAccessChanges(ctx, snap)
	a.startAccessWatch(ctx, snap)
	a.runWrites(ctx, snap)
	a.startWebhookUpgrade(snap)
}

// settleFullRead puts the bot requests on the rows a full read wrote. The box
// overrides are settled under the lock every tick and cancel takes, so none can
// land between the settling and the swap. Rows a newer scoped refresh brought
// back get their requests here (#976).
func (a *Aggregator) settleFullRead(next board, eff effects, seq uint64, read readRows) {
	a.applyBotRequests(eff.asRead, seq, eff.covers)
	a.annotateUnderLock(next.snap.PullRequests, seq, eff.covers, read)
}

// forgeReadOf is what source i answered, as the plain value apply takes.
func (a *Aggregator) forgeReadOf(i int, sr sourceResult) forgeRead {
	return forgeRead{forge: a.sources[i].Forge(), result: sr.Result, asked: sr.asked, missed: sr.missed, waiting: sr.late != nil}
}

// behindForges names the forges with a read left behind, each with that read's
// number. Such a read may have started before a merge, so nothing seen
// meanwhile says the forge has stopped listing it.
func (a *Aggregator) behindForges() map[Forge]uint64 {
	behind := make(map[Forge]uint64)
	for i := range a.flights {
		if f := a.flights[i].Load(); f != nil && f.behind.Load() {
			behind[a.sources[i].Forge()] = f.seq
		}
	}

	return behind
}

// noteHealth puts on each read what its source says it can't do, and what the
// forge's status page says where the read leaves the forge failing.
func (a *Aggregator) noteHealth(ctx context.Context, before board, reads []forgeRead, behind map[Forge]uint64, at time.Time) {
	preview := before.clone()
	for i, r := range reads {
		src := a.sourceFor(r.forge)
		health := preview.settle(r, behind, at, map[Forge]bool{}, map[repoKey]FailedRepo{}).Health
		notes := healthNotes{dependabotBlocked: DependabotCommandsBlockedReason(src), rerunBlocked: RerunChecksBlockedReason(src)}
		if ps, ok := src.(ProviderStatusSource); ok && providerCouldBeBehind(health) {
			notes.providerAsked, notes.providerStatus = true, ps.ProviderStatus(ctx)
		}
		reads[i].notes = notes
	}
}

// logFailedRefresh names the cause of a full refresh that asked forge and got no
// answer, so a report of old rows can be traced from the log (#3869). A forge
// still Starting has not failed yet: its fetch is out, and the deadline line
// already says so.
func logFailedRefresh(sr sourceResult, forge Forge) {
	if failedRefresh(sr) {
		slog.Warn("full refresh failed", "forge", forge, "cause", sr.Health.ErrorKind, "error", sr.Health.Error)
	}
}

// ForgeFailureThreshold is how many fetches in a row must fail, whatever the
// cause, before a forge is shown as down, when the latest failure is one worth
// holding: the forge's own 5xx, or a request with no response that timed out,
// was reset or ran out of host resources. One gateway timeout on a heavy query
// among healthy fetches is not an outage (#3527), nor is one timeout on shared
// egress under load (#4977). A name that did not resolve, a refusal and a
// failed handshake are not held.
const ForgeFailureThreshold = 3

// add appends one source's result to the snapshot being built.
func (s *Snapshot) add(r Result) {
	s.Forges = append(s.Forges, r.Health)
	s.PullRequests = append(s.PullRequests, r.PullRequests...)
	s.Issues = append(s.Issues, r.Issues...)
	s.Repos = append(s.Repos, r.Repos...)
	s.MainBranches = append(s.MainBranches, r.MainBranches...)
}

// settleOrHold is forge's result for the snapshot: held over from earlier for a
// blip of the forge's own 5xx, else settled as settleSource does.
func settleOrHold(r Result, asked, missed bool, earlier Snapshot, goodAt map[Forge]time.Time, streaks map[Forge]int, now time.Time, readForges map[Forge]bool, unread map[repoKey]FailedRepo, forge Forge) Result {
	if held, ok := holdUpstreamError(r, asked, missed, earlier, goodAt, streaks, forge); ok {
		return held
	}
	if missed && streaks[forge] >= ForgeFailureThreshold {
		r.Health = endStarting(r.Health)
	}

	return settleSource(r, asked, earlier, goodAt, now, readForges, unread, forge)
}

// endStarting is h for a forge that has missed ForgeFailureThreshold passes in
// a row: one still Starting has now had as long as a forge that was read, so it
// is down rather than starting up (#5022). Any other h is returned unchanged.
func endStarting(h ForgeHealth) ForgeHealth {
	if !h.Starting {
		return h
	}
	h.Starting = false
	h.StartingReason = ""

	return markUnreachable(h)
}

// blipOfItsOwn says whether r's failure may be one blip among healthy passes:
// the forge's own 5xx, or a request that got no response because it timed out,
// was reset or ran out of host resources, as shared egress does under load. A
// name that did not resolve, a refusal or a failed handshake is not held, and
// neither is any other failure.
func blipOfItsOwn(r Result) bool {
	if r.Health.ErrorKind == ForgeErrorUpstream {
		return true
	}
	if r.Health.ErrorKind != ForgeErrorUnreachable || r.Failed == nil {
		return false
	}

	return slices.Contains([]Fault{FaultTimeout, FaultReset, FaultResources}, r.Failed.Fault)
}

// holdUpstreamError counts forge's consecutive failed fetches in streaks, and
// turns the first ForgeFailureThreshold-1 failures into the rows and health it
// last had, so the page does not flip to a banner for a blip. A failure is held
// when it was the forge's own 5xx, a no-response timeout, reset or resource
// fault (blipOfItsOwn), or a pass that missed (scheduled deadline hit, or
// skipped while a fetch past it still ran). A fetch that read the forge resets
// the count. A forge nobody asked (budget spent) is left out: only a real
// answer or a missed pass moves the count.
func holdUpstreamError(r Result, asked, missed bool, earlier Snapshot, goodAt map[Forge]time.Time, streaks map[Forge]int, forge Forge) (Result, bool) {
	if !asked && !missed {
		return r, false
	}
	if r.Health.Reachable {
		streaks[forge] = 0

		return r, false
	}
	streaks[forge]++
	if !missed && !blipOfItsOwn(r) || streaks[forge] >= ForgeFailureThreshold {
		return r, false
	}
	readAt, good := goodAt[forge]
	if !good {
		return r, false
	}
	prev, ok := healthOf(earlier, forge)
	if !ok || !prev.Reachable {
		return r, false
	}
	held := rowsWhere(earlier, func(other Forge) bool { return other == forge })
	held.Health = notSlow(prev)
	held.Health.rowsHeld = true
	held.Health.heldBy = r.Health.ErrorKind
	if missed {
		held.Health.Cause = ForgeCauseSlow
		held.Health.RowsReadAt = &readAt
	}

	return held, true
}

// settleSource is forge's result as the snapshot should show it: freshly read
// (noting the forge in readForges and the repos it could not read in unread),
// held back, or carried over from earlier after a failed fetch. goodAt is
// updated for a forge that was read.
func settleSource(r Result, asked bool, earlier Snapshot, goodAt map[Forge]time.Time, now time.Time, readForges map[Forge]bool, unread map[repoKey]FailedRepo, forge Forge) Result {
	at, good := goodAt[forge]
	switch {
	case r.Health.Reachable && asked:
		goodAt[forge] = now
		readForges[forge] = true
		for _, f := range r.FailedRepos {
			unread[repoKey{forge, f.FullName}] = f
		}

		r = keepUnreadWebhooks(keepFailedRepos(r, earlier, forge, now), earlier, forge)

		return keepUnchangedRepos(r, earlier, forge)
	case r.Health.Reachable:
		// Held back (budget spent or at its reserve): nothing was read, so the
		// rows are the old ones, and they say so instead of passing for this
		// refresh's.
		return markReposStale(r, at, good)
	case good:
		// A failed fetch carries no data. Showing none would drop every row of
		// this forge until the next good refresh (#922), so show what it last
		// had, and say how old that is.
		r = carryOver(r, earlier, forge)
		r.Health.StaleSince = &at
		r.Repos = markCarriedRepos(r.Repos, earlier, forge, at)
		if r.Health.ErrorKind != ForgeErrorUnknown {
			r.Repos = markMissedOutage(r.Repos)
		}
	}

	return r
}

// reachableForges says which forges answered, by forge.
func reachableForges(forges []ForgeHealth) map[Forge]bool {
	reachable := make(map[Forge]bool, len(forges))
	for _, h := range forges {
		reachable[h.Forge] = h.Reachable
	}

	return reachable
}

// rowsRead is the settledKey of each pull request the sources asked returned.
// That is what the forge was asked for: a source held back on its budget, and
// the keep and carry-over steps of a refresh, add rows from the snapshot, which
// no fetch read.
// markReposStale is res with every repo that has no stale mark marked as last
// read at since. It copies the slice: the snapshot's own is shared with readers.
func markReposStale(res Result, since time.Time, ok bool) Result {
	if !ok {
		return res
	}
	res.Repos = slices.Clone(res.Repos)
	for i := range res.Repos {
		if res.Repos[i].StaleSince == nil {
			res.Repos[i].StaleSince = &since
		}
	}

	return res
}

func rowsRead(results []sourceResult) readRows {
	read := make(map[string]bool)
	for _, r := range results {
		if !r.asked {
			continue
		}
		for _, pr := range r.PullRequests {
			read[settledKey(pr.Forge, pr.Repo, pr.Number)] = true
		}
	}

	return onlyRead(read)
}

// retire marks the Aggregator as replaced: a refresh that finishes after this
// saves and publishes nothing, and the access pass stops.
func (a *Aggregator) retire() {
	a.retired.Store(true)
	if w := a.accessWatch; w != nil {
		w.stop()
	}
}

// publish tells the subscribers about snap and saves it for the next start.
func (a *Aggregator) publish(ctx context.Context, snap Snapshot) {
	if a.retired.Load() {
		return
	}

	a.mergeLog.ObserveAt(snap.GeneratedAt, snap.PullRequests)
	a.notify(snap)
	a.saveSnapshot(ctx, snap)
}

// markFirstRefreshed flips the readiness latch and wakes WaitFirstRefresh.
func (a *Aggregator) markFirstRefreshed() {
	a.firstRefreshed.Store(true)
	a.firstRefreshedOnce.Do(func() { close(a.firstRefreshedCh) })
}

// logRateLimitTransitions logs a rate-limit budget crossing into or out of
// exhaustion between two consecutive refreshes — the per-poll GraphQL
// "cost" line (internal/github/client.go) says how much a poll spent, not
// whether the account just ran out or just got its budget back, and a
// budget silently locking every proactive action (merge, update branch,
// Dependabot/Renovate triggers) until reset deserves a real log line, not
// just the dashboard's own banner (#450). Edge-triggered rather than
// logging on every poll while exhausted, which would just be noise: one
// line when it happens, one when it clears.
func logRateLimitTransitions(previous, current []ForgeHealth) {
	previousByForge := make(map[Forge]ForgeHealth, len(previous))
	for _, h := range previous {
		previousByForge[h.Forge] = h
	}

	for _, cur := range current {
		prev := previousByForge[cur.Forge]
		logOneRateLimitTransition(cur.Forge, "graphql", prev.RateLimitGraphQL, cur.RateLimitGraphQL)
		logOneRateLimitTransition(cur.Forge, "rest", prev.RateLimitREST, cur.RateLimitREST)
	}
}

// logOneRateLimitTransition compares one budget's previous and current
// reading. A nil reading (no data this poll, or the very first one) never
// counts as a transition either way — there's nothing to compare against,
// not a recovery.
func logOneRateLimitTransition(forge Forge, kind string, previous, current *RateLimit) {
	if current == nil {
		return
	}

	wasExhausted := previous != nil && previous.Remaining == 0
	isExhausted := current.Remaining == 0

	switch {
	case isExhausted && !wasExhausted:
		slog.Warn("rate limit exhausted", "forge", forge, "kind", kind, "limit", current.Limit, "resetsAt", current.ResetsAt)
	case wasExhausted && !isExhausted:
		slog.Info("rate limit refreshed", "forge", forge, "kind", kind, "remaining", current.Remaining, "limit", current.Limit)
	}
}

// Run refreshes immediately, then again roughly every interval, until ctx
// is canceled — "roughly" because each cycle's actual delay comes from
// NextDelay against the snapshot that refresh just produced. NextDelay
// stretches interval while every tracked repo has a healthy webhook, then
// pushes the result out past a forge's reset when its rate-limit budget is
// critically low, instead of firing on schedule into an already-exhausted
// quota (#381). A plain Timer, not a Ticker, since the delay changes cycle to
// cycle rather than staying fixed. Meant to run in its own goroutine for
// the lifetime of the process.
//
// While the Activity says nobody is using the dashboard, a due tick is
// skipped and the timer re-armed, so an unwatched dashboard spends no forge
// budget on the schedule. The exception is a tick something is waiting on
// (automationPending): a pull request armed for merge, or a behind one the
// auto-update hook has yet to try, is only ever acted on after a refresh. The first use after that wakes Run, which refreshes
// once so the person who just arrived is not shown data from before they left.
func (a *Aggregator) Run(ctx context.Context, interval time.Duration) {
	if ctx.Err() != nil {
		// Replaced before it started. No first refresh is coming, so let go
		// of anyone waiting for one. Any wake is the successor's.
		a.markFirstRefreshed()

		return
	}
	// A wake left over from before this refresh (a sign-in builds this
	// Aggregator and then its first request wakes it) is answered by it. Drained
	// first, not after: one that arrives while the refresh runs is a real
	// request and still gets its catch-up.
	a.activity.drainWake()
	a.refreshBackground(ctx)

	a.drainBoardRead()
	delay := a.NextDelay(interval)
	timer := a.newRunTimer(delay)
	defer timer.Stop()
	due := a.now().Add(delay)

	for {
		select {
		case <-ctx.Done():
			return
		case <-timer.C():
			a.scheduledPass(ctx)
		case <-a.activity.Woken():
			a.catchUpPass(ctx)
			stopAndDrain(timer)
		case <-a.boardRead:
			// A read from outside this loop. It only ever brings the next
			// pass forward, to just after a reset.
			reset, ok := a.untilHeldReset(a.Get())
			if !ok || !a.now().Add(reset).Before(due) {
				continue
			}
			stopAndDrain(timer)
			timer.Reset(reset)
			due = a.now().Add(reset)

			continue
		}
		// select picks at random between ready cases, so a tick or a wake can
		// win over a cancellation that is already there (#5041). The passes
		// do nothing then, and this ends the loop.
		if ctx.Err() != nil {
			return
		}
		a.drainBoardRead()
		delay = a.NextDelay(interval)
		timer.Reset(delay)
		due = a.now().Add(delay)
	}
}

// scheduledPass is what a tick does: a background refresh, unless Run was
// cancelled or the dashboard is idle with nothing waiting on a refresh.
func (a *Aggregator) scheduledPass(ctx context.Context) {
	if ctx.Err() != nil || (a.activity.Idle() && !a.automationPending(ctx)) {
		return
	}
	a.refreshBackground(ctx)
}

// catchUpPass is what a wake does, unless Run was cancelled, when the wake goes
// back for the successor to read. Someone opened the board after an idle spell:
// the refresh is theirs, not the schedule's, so the reserve is for it.
func (a *Aggregator) catchUpPass(ctx context.Context) {
	if ctx.Err() != nil {
		a.activity.handBackWake()

		return
	}
	a.Refresh(ctx)
}

// stopAndDrain stops timer and discards a tick it had already sent, so the
// next Reset starts a full wait.
func stopAndDrain(timer RunTimer) {
	if timer.Stop() {
		return
	}
	select {
	case <-timer.C():
	default:
	}
}

// armedOnForge reports whether pr has the forge's own auto-merge armed, as GitHub's is. The forge
// merges it by itself once checks pass, so nothing the dashboard does makes it
// happen and a webhook may never tell the dashboard it did: the repo is polled
// for as long as the pull request stays armed, which is one scoped query a
// minute per repo, until it merges and leaves the board (#1505).
func armedOnForge(pr PullRequest) bool {
	return forgeMergesArmed(pr.Forge) && pr.AutoMergeEnabled != nil && *pr.AutoMergeEnabled
}

// RunCIPoll runs PollCI on a fixed interval until ctx is cancelled, and starts
// no poll after that. It is PollCI's own ticker-loop counterpart, the same
// relationship Run has to Refresh. A plain Ticker, unlike Run's
// rate-limit-aware Timer: PollCI's own per-tick cost is bounded to the repos
// with something pending or armed, and it skips a forge whose budget is spent
// itself, so it doesn't need the delay Run computes for its account-wide pass.
// Meant to run in its own goroutine for the lifetime of the process, alongside
// Run.
func (a *Aggregator) RunCIPoll(ctx context.Context, interval time.Duration) {
	a.ciBase.Store(int64(interval))
	ticker := time.NewTicker(interval)
	defer ticker.Stop()

	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			// A tick can win over a cancellation that is already there, as
			// in Run.
			if ctx.Err() != nil {
				return
			}
			a.PollCI(ctx)
		}
	}
}

// criticalRateLimitFraction matches the frontend's own "rl-critical"
// threshold (web/src/routes/(app)/insights/+page.svelte's
// rateLimitStatusClass) — below 5% remaining is critical there too, so
// backoff kicks in at the same point a user would already see the gauge
// turn red.
const criticalRateLimitFraction = 0.05

// backoffBuffer pads past a critically-low budget's own ResetsAt, so the
// next scheduled refresh doesn't fire the instant the window resets and
// race a response that hasn't actually rolled the counter over yet.
const backoffBuffer = 30 * time.Second

// maxBackoff caps how long a single delay can stretch, so a bogus or
// far-future ResetsAt — a skewed forge clock, a zero value from a source
// that doesn't actually report one — can't stall polling indefinitely.
const maxBackoff = time.Hour

// criticallyLow reports whether rl has less than criticalRateLimitFraction
// of its budget left. A nil rl (the forge didn't report one, or made no
// call of that kind this cycle) is never critical — there's nothing to
// back off from.
func criticallyLow(rl *RateLimit) bool {
	return rl != nil && rl.Limit > 0 && float64(rl.Remaining)/float64(rl.Limit) < criticalRateLimitFraction
}

// NextRefreshDelay returns how long to wait before the next scheduled
// refresh, given the snapshot the most recent one just produced. interval
// unchanged unless some forge's REST or GraphQL budget is critically low,
// in which case it delays until that budget's own reset (plus
// backoffBuffer, capped at maxBackoff) instead — never shorter than
// interval, so a stale or already-past ResetsAt can't speed polling up.
// The worse of several critical budgets wins.
func NextRefreshDelay(snap Snapshot, interval time.Duration) time.Duration {
	delay := interval
	now := time.Now()
	for _, f := range snap.Forges {
		for _, rl := range [2]*RateLimit{f.RateLimitGraphQL, f.RateLimitREST} {
			// A spent budget is skipped by fetchSources, so waiting out its
			// reset would only slow the other forge down.
			if !criticallyLow(rl) || rl.Remaining == 0 {
				continue
			}
			untilReset := min(rl.ResetsAt.Sub(now)+backoffBuffer, maxBackoff)
			delay = max(delay, untilReset)
		}
	}

	return delay
}

// carryOver returns res with the pull requests, issues, repos and default
// branches forge had in earlier, for a refresh where its fetch failed and
// returned none. The default-branch rows are marked stale (#1224).
func carryOver(res Result, earlier Snapshot, forge Forge) Result {
	res.PullRequests = slices.DeleteFunc(slices.Clone(earlier.PullRequests), func(pr PullRequest) bool { return pr.Forge != forge })
	res.Issues = slices.DeleteFunc(slices.Clone(earlier.Issues), func(i Issue) bool { return i.Forge != forge })
	res.Repos = slices.DeleteFunc(slices.Clone(earlier.Repos), func(r Repo) bool { return r.Forge != forge })
	res.MainBranches = markMainBranchesStale(
		slices.DeleteFunc(slices.Clone(earlier.MainBranches), func(b MainBranch) bool { return b.Forge != forge }),
		earlier.GeneratedAt,
	)

	return res
}

// markCarriedRepos is repos with each repo that has no stale mark marked as last
// read at since, when forge has just failed: the rows it carries over are old,
// and each repo says so, so a scoped refresh can make one current while the
// others stay marked (#3869). A forge that was already failing keeps its repos
// as they were: a repo without a mark is one a scoped refresh made current since,
// and marking it again would call it old. It copies the slice: the snapshot's
// own is shared with readers.
func markCarriedRepos(repos []Repo, earlier Snapshot, forge Forge, since time.Time) []Repo {
	if prev, ok := healthOf(earlier, forge); ok && !prev.Reachable {
		return repos
	}

	return markReposStale(Result{Repos: repos}, since, true).Repos
}

// withoutStale is repos with StaleSince cleared on the rows of forge's repos
// named in fullNames. It leaves FailingSince: a scoped refresh fetches what a
// webhook told it about, not what the full refresh keeps failing on, so only a
// good full refresh ends the failure. It copies the slice once, and only when
// there is a mark to clear, since the snapshot's own slice is shared with
// readers.
func withoutStale(repos []Repo, forge Forge, fullNames map[string]bool) []Repo {
	var out []Repo
	for i, r := range repos {
		if r.Forge != forge || !fullNames[r.FullName] || r.ReadSinceFailure() {
			continue
		}
		if out == nil {
			out = slices.Clone(repos)
		}
		out[i].StaleSince, out[i].missedOutage = nil, false
	}
	if out == nil {
		return repos
	}

	return out
}

// markMissedOutage notes that every repo's read is older than an outage. A repo
// a scoped refresh read keeps its date and no stale mark, but it was not read
// since this failure. It copies the slice: the snapshot's own is shared.
func markMissedOutage(repos []Repo) []Repo {
	out := slices.Clone(repos)
	for i := range out {
		out[i].missedOutage = true
	}

	return out
}

// keepFailedRepos puts back what the forge had for each repo it answered but
// could not fully fetch. A list that failed is not an empty one, and
// dropping it blanked the repo's rows until the next good fetch (#1194). The
// repo says since when its rows are the old ones. A part that did fetch keeps
// the forge's own answer.
func keepFailedRepos(res Result, earlier Snapshot, forge Forge, now time.Time) Result {
	res.Repos = slices.Clone(res.Repos)
	for _, failed := range res.FailedRepos {
		key := repoKey{forge, failed.FullName}
		if failed.PullRequests {
			res.PullRequests = append(res.PullRequests, slices.DeleteFunc(slices.Clone(earlier.PullRequests), func(pr PullRequest) bool {
				return (repoKey{pr.Forge, pr.Repo}) != key
			})...)
		}
		if failed.Issues {
			res.Issues = append(res.Issues, slices.DeleteFunc(slices.Clone(earlier.Issues), func(i Issue) bool {
				return (repoKey{i.Forge, i.Repo}) != key
			})...)
		}
		if failed.MainBranch {
			res.MainBranches = append(res.MainBranches, markMainBranchesStale(slices.DeleteFunc(slices.Clone(earlier.MainBranches), func(b MainBranch) bool {
				return (repoKey{b.Forge, b.FullName}) != key
			}), earlier.GeneratedAt)...)
		}
		markRepoStale(res.Repos, earlier, key, now)
		if failed.PullRequests {
			markPullsUnread(res.Repos, key)
		}
	}

	return res
}

// keepUnreadWebhooks gives each repo whose webhook was not checked the answer
// it had before: no check is not a missing webhook, and a restart leaves the
// Source nothing of its own to remember it by.
func keepUnreadWebhooks(res Result, earlier Snapshot, forge Forge) Result {
	if len(res.WebhookUnread) == 0 {
		return res
	}
	had := map[string]bool{}
	for _, r := range earlier.Repos {
		if r.Forge == forge {
			had[r.FullName] = r.HasWebhook
		}
	}
	res.Repos = slices.Clone(res.Repos)
	for i, r := range res.Repos {
		if slices.Contains(res.WebhookUnread, r.FullName) {
			res.Repos[i].HasWebhook = had[r.FullName]
		}
	}

	return res
}

// markRepoStale sets StaleSince on key's repo in repos: when its rows were
// last fetched, which is the earlier snapshot unless that was stale already,
// and FailingSince: when the failure began, kept from the earlier snapshot while
// the repo keeps failing.
func markRepoStale(repos []Repo, earlier Snapshot, key repoKey, now time.Time) {
	since := earlier.GeneratedAt
	failing := now.UTC()
	for _, r := range earlier.Repos {
		if (repoKey{r.Forge, r.FullName}) != key {
			continue
		}
		if r.StaleSince != nil {
			since = *r.StaleSince
		}
		if r.FailingSince != nil {
			failing = *r.FailingSince
		}
	}
	if since.IsZero() {
		// Nothing was fetched before, so the rows date from the failure.
		since = failing
	}
	for i := range repos {
		if (repoKey{repos[i].Forge, repos[i].FullName}) == key {
			repos[i].StaleSince = &since
			repos[i].FailingSince = &failing
		}
	}
}

// markPullsUnread flags key's repo in repos as one whose pull requests were not
// read.
func markPullsUnread(repos []Repo, key repoKey) {
	for i := range repos {
		if (repoKey{repos[i].Forge, repos[i].FullName}) == key {
			repos[i].pullsUnread = true
		}
	}
}

// repoKey names one repository on one forge.
type repoKey struct {
	forge Forge
	repo  string
}

// keepNewerScopedRepos stops a full refresh from undoing a webhook's scoped
// refresh that landed while it was fetching (#966). A full refresh can take
// longer than a webhook delivery takes to arrive, so a pull request merged
// meanwhile is already gone from the snapshot, while the full refresh, which
// read the forge before the merge, still lists it. For every repo a scoped
// refresh merged after this full one started (a larger seq), the snapshot's
// current entries win, the repo's own row included, and so does a default
// branch row such a refresh wrote (#5071). A repo the full refresh no longer
// lists keeps no row (#5175). Every other repo takes the full
// refresh's data.
func (b board) keepNewerScopedRepos(snap, current Snapshot, seq uint64, gone func(repoKey) bool) Snapshot {
	newer := b.scopedSince(gone, seq)
	if len(newer) == 0 {
		return snap
	}

	prs := slices.DeleteFunc(slices.Clone(snap.PullRequests), func(pr PullRequest) bool {
		return newer[repoKey{pr.Forge, pr.Repo}]
	})
	for _, pr := range current.PullRequests {
		if newer[repoKey{pr.Forge, pr.Repo}] {
			prs = append(prs, pr)
		}
	}
	issues := slices.DeleteFunc(slices.Clone(snap.Issues), func(i Issue) bool {
		return newer[repoKey{i.Forge, i.Repo}]
	})
	for _, i := range current.Issues {
		if newer[repoKey{i.Forge, i.Repo}] {
			issues = append(issues, i)
		}
	}

	repos := keepRows(snap.Repos, current.Repos, newer)

	snap.PullRequests, snap.Issues, snap.Repos = prs, issues, repos
	for _, branch := range current.MainBranches {
		key := repoKey{branch.Forge, branch.FullName}
		if !gone(key) && b.branchSeq[key] > seq {
			snap.MainBranches = withMainBranch(snap.MainBranches, branch.Forge, branch.FullName, &branch)
		}
	}
	// The full refresh's forge row carries the failure mark. When scoped
	// refreshes have made every repo current, the mark is over (#4108).
	for key := range newer {
		snap.Forges, _ = clearMarkWhenFresh(snap.Forges, snap.Repos, key.forge)
	}
	b.stacks.Annotate(snap.PullRequests)
	sortByRecency(snap.PullRequests, snap.Issues)

	return snap
}

// goneRepos says which repos a full read left out although its forge was read:
// the repo is no longer tracked (#5175). A forge that was held, carried over or
// still being read lists nothing of its own, which says nothing of its repos, so
// none of them is gone. readForges is the forges the pass really read.
func goneRepos(listed []Repo, readForges map[Forge]bool) func(repoKey) bool {
	have := make(map[repoKey]bool, len(listed))
	for _, r := range listed {
		have[repoKey{r.Forge, r.FullName}] = true
	}

	return func(key repoKey) bool { return readForges[key.forge] && !have[key] }
}

// scopedSince is the repos a scoped refresh merged after seq, but for those
// gone says the full refresh no longer lists: they keep no row.
func (b board) scopedSince(gone func(repoKey) bool, seq uint64) map[repoKey]bool {
	newer := make(map[repoKey]bool)
	for key, scopedSeq := range b.scopedSeq {
		if scopedSeq > seq && !gone(key) {
			newer[key] = true
		}
	}

	return newer
}

// keepRows is repos with the row of each repo in newer replaced by current's.
// The row carries the stale mark, which a scoped refresh may have cleared;
// taking the full refresh's row would write the mark back.
func keepRows(repos, current []Repo, newer map[repoKey]bool) []Repo {
	kept := make(map[repoKey]Repo, len(newer))
	for _, r := range current {
		if key := (repoKey{r.Forge, r.FullName}); newer[key] {
			kept[key] = r
		}
	}
	out := slices.Clone(repos)
	for i, r := range out {
		if row, ok := kept[repoKey{r.Forge, r.FullName}]; ok {
			out[i] = row
		}
	}

	return out
}

// clearMarkWhenFresh ends a forge's mark once a scoped refresh has replaced
// every repo it showed from an earlier answer: the start-up mark of a forge
// showing the last run's rows, or the failure mark of a forge whose full
// refresh failed. The forge answered for each of its repos, and nothing on
// screen is old any more. While another repo still carries an earlier answer the
// mark stays, since those rows are still old. forges is never edited in place; a
// reader may hold it.
func clearMarkWhenFresh(forges []ForgeHealth, repos []Repo, forge Forge) (out []ForgeHealth, cleared bool) {
	i := slices.IndexFunc(forges, func(h ForgeHealth) bool {
		return h.Forge == forge && (h.Starting || (!h.Reachable && h.StaleSince != nil))
	})
	if i < 0 {
		return forges, false
	}
	if slices.ContainsFunc(repos, func(r Repo) bool {
		return r.Forge == forge && ClaimOfRow(ClaimState, r.StaleSince).State == ClaimCarriedOver
	}) {
		return forges, false
	}
	out = slices.Clone(forges)
	out[i].Starting = false
	out[i].StartingReason = ""
	out[i].Cause = ""
	out[i].RowsReadAt = nil
	out[i].Reachable = true
	out[i].StaleSince = nil
	out[i].Error = ""
	out[i].ErrorKind = ""
	out[i].UpstreamStatus = 0
	out[i].ProviderStatus = nil

	return out, true
}

// providerCouldBeBehind reports whether a forge's status page is worth a
// request: the forge has just failed for a reason its provider could be behind,
// because it didn't answer or answered with a 5xx. A bad token, a spent rate
// limit and a restart that hasn't asked yet are not the provider's incident.
func providerCouldBeBehind(h ForgeHealth) bool {
	if h.Reachable || h.Starting {
		return false
	}

	return h.ErrorKind == ForgeErrorUnreachable || h.ErrorKind == ForgeErrorUpstream || h.ErrorKind == ForgeErrorUnknown
}

// forges is the forge of each source.
func (a *Aggregator) forges() []Forge {
	forges := make([]Forge, len(a.sources))
	for i, src := range a.sources {
		forges[i] = src.Forge()
	}

	return forges
}

// beginRead takes the next number from fetchSeq and registers the read under it
// in one step, so a removal never sees a number that no open read has yet.
func (a *Aggregator) beginRead(forge Forge) uint64 {
	a.openReads.mu.Lock()
	defer a.openReads.mu.Unlock()
	seq := a.fetchSeq.Add(1)
	a.openReads.add(seq, forge)

	return seq
}

// currentSeq is the newest number taken, once every read that took it is open.
func (a *Aggregator) currentSeq() uint64 {
	a.openReads.mu.Lock()
	defer a.openReads.mu.Unlock()

	return a.fetchSeq.Load()
}

// withFreshness is forges with the freshness facts of each forge that shows an
// earlier answer, StaleSince set (#4977): how many of its repos are still old,
// by the same test as clearMarkWhenFresh, and when anything of it last read
// fine: the later of StaleSince and freshest, the last scoped read of a whole
// repo. A forge without StaleSince has neither, so a stale one's are cleared,
// and neither has one with no old repo to count (it last answered with none):
// the two are both set or both absent.
// forges is never edited in place; a reader may hold it.
func withFreshness(forges []ForgeHealth, repos []Repo, freshest map[Forge]time.Time) []ForgeHealth {
	var out []ForgeHealth
	for i, h := range forges {
		count, readAt := 0, (*time.Time)(nil)
		if h.StaleSince != nil {
			count = countOldRepos(repos, h.Forge)
		}
		if count > 0 {
			latest := *h.StaleSince
			if at := freshest[h.Forge]; at.After(latest) {
				latest = at
			}
			readAt = &latest
		}
		if count == h.StaleRepoCount && sameTime(readAt, h.FreshestReadAt) {
			continue
		}
		if out == nil {
			out = slices.Clone(forges)
		}
		out[i].StaleRepoCount, out[i].FreshestReadAt = count, readAt
	}
	if out == nil {
		return forges
	}

	return out
}

// countOldRepos is how many of forge's repos still show an earlier answer.
func countOldRepos(repos []Repo, forge Forge) int {
	return len(slices.DeleteFunc(slices.Clone(repos), func(r Repo) bool {
		return r.Forge != forge || ClaimOfRow(ClaimState, r.StaleSince).State != ClaimCarriedOver
	}))
}

// sameTime reports whether a and b are both absent or the same instant.
func sameTime(a, b *time.Time) bool {
	if a == nil || b == nil {
		return a == b
	}

	return a.Equal(*b)
}

// MergeFacts returns why a pull request is on a wait chip, false when it is
// on none.
func (a *Aggregator) MergeFacts(forge Forge, repo string, number int) (MergeFacts, bool) {
	return a.mergeLog.Facts(forge, repo, number)
}
