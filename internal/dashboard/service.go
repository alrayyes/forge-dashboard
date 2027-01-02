package dashboard

import (
	"context"
	"slices"
	"sync"
	"sync/atomic"
	"time"
)

// Service holds the one Aggregator the app runs, refreshing itself in the
// background on its own schedule. A settings save replaces the Aggregator, so
// the things that must outlive a replacement (the first-refresh marks, the
// force-refresh cooldown, the webhook upgrade record) live here.
type Service struct {
	// draining is the cancelled Aggregators that may still be working.
	draining []*Aggregator

	mu sync.Mutex
	// ticket numbers every Ensure and EnsureFrom call as it begins, outside
	// mu. applied is the highest number whose sources are running, under mu.
	// A call whose number is below applied was overtaken and is dropped.
	ticket  atomic.Uint64
	applied uint64
	// failed is the highest number whose load declined, under mu.
	failed          uint64
	current         *managedAggregator
	refreshInterval time.Duration
	// autoUpdateBranchLister is nil until SetAutoUpdateBranchLister is
	// called — every Aggregator this Service builds before that point,
	// or ever, if it's never called, skips the auto-update-branch hook
	// entirely (#365).
	autoUpdateBranchLister AutoUpdateBranchLister
	// autoMergeStore is nil until SetAutoMergeStore is called.
	autoMergeStore AutoMergeStore
	// mergeStackStore is nil until SetMergeStackJobStore is called.
	mergeStackStore MergeStackJobStore
	// merges is nil until SetMergesInFlight is called.
	merges *MergesInFlight
	// queuedActionStore is nil until SetQueuedActionStore is called.
	queuedActionStore QueuedActionStore
	// webhookCreds is nil until SetWebhookUpgrade is called.
	webhookCreds   WebhookCredentialSource
	webhookOrigin  string
	webhookUpgrade *WebhookUpgrades
	// debounceTimer is nil until SetWebhookDebounceTimer is called, which
	// leaves every Aggregator on the real clock.
	debounceTimer AfterFunc
	// webhookMinInterval is the least time between two webhook refreshes of a
	// repo; zero turns the throttle off.
	webhookMinInterval time.Duration
	// ciPollInterval is zero until SetCIPollInterval is called — every
	// Aggregator this Service builds before that point, or ever, if
	// it's never called, skips the CI-poll fallback (#177) entirely.
	ciPollInterval time.Duration
	// closedIssues is the ledger the poll below fills, nil until
	// SetClosedIssues is called, and closedIssuesInterval how often.
	closedIssues         *ClosedIssues
	closedIssuesInterval time.Duration

	// closedPulls is the same for pull requests, set by SetClosedPullRequests.
	closedPulls         *ClosedPullRequests
	closedPullsInterval time.Duration
	// releases is the store the backfill below fills, nil until SetReleases
	// is called, and releasesInterval how often.
	releases         ReleaseStore
	releasesInterval time.Duration
	// milestones is the store the milestones read below fills, nil until
	// SetMilestones is called, and milestonesInterval how often it looks for
	// a repository due.
	milestones         MilestoneStore
	milestonesInterval time.Duration
	// schedules is the store the scheduled workflows are collected into, nil
	// until SetSchedules is called, and schedulesInterval how often.
	schedules         ScheduleStore
	schedulesInterval time.Duration
	// activity is nil until SetActivity is called; every Aggregator built
	// before that, or ever, if it's never called, refreshes on its schedule
	// whether or not anyone is using the dashboard.
	activity *Activity
	// firstRefreshSeen latches once the Aggregator finishes its first
	// refresh, so a later replacement (mid-refresh) can't flip a serving
	// process back to unready.
	firstRefreshSeen bool
	// firstLiveReadSettled latches once FirstLiveReadSettled has answered true,
	// so a page told the service is ready is never told it is starting again,
	// as when a forge is connected after boot and its first Aggregator starts.
	// Reset clears it.
	firstLiveReadSettled bool
	// firstRefreshGrace is how long an Aggregator's first refresh is waited
	// for before the process counts as ready anyway (#893).
	firstRefreshGrace time.Duration
	// now is the clock the grace runs on; SetClock swaps it for a test.
	now func() time.Time
	// firstStarted is when the Service first started an Aggregator, which is
	// what the grace runs from. A replacement doesn't move it, so repeated
	// logins or saves during a slow first refresh can't keep restarting the
	// grace. Reset clears it.
	firstStarted time.Time
	// bootStarted is set when the process started the Aggregator itself, so
	// readiness has no first refresh to wait for.
	bootStarted bool
	// refreshedOnce is set once the first refresh since this process started
	// has finished, whether it succeeded or failed (#1673). It lives here and
	// not on the Aggregator because a settings save replaces the Aggregator,
	// and the mark must survive that. Never persisted: a restart clears it,
	// which is what the loading state is for.
	refreshedOnce bool
	// forceRefreshCooldown is the window ForceRefresh throttles inside, and
	// lastForced is when it last fetched. Ensure keeps it, so a settings save
	// doesn't skip the throttle; Stop clears it.
	forceRefreshCooldown time.Duration
	lastForced           time.Time
	// snapshotCache is nil until SetSnapshotCache is called.
	snapshotCache SnapshotCache
	// seenStore is nil until SetWebhookSeenStore is called.
	seenStore WebhookSeenStore
	// accessPruner is nil until SetAccessChangePruner is called.
	accessPruner AccessChangePruner
	// accessWatch is nil until SetAccessWatch is called.
	accessWatch AccessWatchStore
	// accessGate is shared by every Aggregator, for HoldAccessWatch.
	accessGate *accessGate
	// hidden is nil until SetHiddenPullRequests is called; the refresh then
	// reads every pull request.
	hidden HiddenPullRequestLister
	// failures is nil until SetRefreshFailureRecorder is called.
	failures RefreshFailureRecorder
	// ownLogin is nil until SetOwnLogins is called.
	ownLogin func(context.Context, Forge) string
	// hookFailures is nil until SetHookFailureRecorder is called.
	hookFailures HookFailureRecorder
	// heldRefreshes is nil until SetHeldRefreshRecorder is called.
	heldRefreshes HeldRefreshRecorder
	// branchStatus is nil until SetBranchStatusRecorder is called.
	branchStatus BranchStatusRecorder
	// reviewRequests is nil until SetReviewRequestRecorder is called.
	reviewRequests ReviewRequestRecorder
	// observer is nil until SetSnapshotObserver is called.
	observer func(Snapshot)
	// securityAlerts is nil until SetSecurityAlertRecorder is called.
	securityAlerts SecurityAlertRecorder
	// automationWrites is nil until SetAutomationWriteRecorder is called.
	automationWrites AutomationWriteRecorder
	// scheduled follows the merges forges hold, across every Aggregator.
	scheduled *ScheduledMergeWatch
	// facts is what reads said of webhook facts, shared by every Aggregator.
	facts *comparisonLog
	// unknownEvents counts the deliveries of events nothing declares.
	unknownEvents map[unknownEventKey]int
}

// defaultFirstRefreshGrace is how long readiness waits for a first refresh. A
// forge that is slow or down must not keep the container unready: a deploy
// that waits for healthy would give up, and an orchestrator could restart a
// service that is serving fine.
const defaultFirstRefreshGrace = 30 * time.Second

type managedAggregator struct {
	agg    *Aggregator
	cancel context.CancelFunc
}

// NewService returns a Service whose Aggregator refreshes every
// refreshInterval.
func NewService(refreshInterval time.Duration) *Service {
	return &Service{
		refreshInterval:   refreshInterval,
		firstRefreshGrace: defaultFirstRefreshGrace,
		now:               time.Now,
		facts:             newComparisonLog(time.Now(), nil),
		scheduled:         NewScheduledMergeWatch(time.Now, realAfterFunc),
		accessGate:        newAccessGate(),

		webhookMinInterval: DefaultWebhookMinInterval,

		forceRefreshCooldown: DefaultForceRefreshCooldown,
	}
}

// SetAutoUpdateBranchLister turns on the auto-update-branch hook (#365)
// for every Aggregator this Service builds from here on — a setter
// rather than a NewService parameter so every existing caller (the
// composition root's own construction, and every test building a
// Service with no interest in this feature) is unaffected. Call once,
// before the first Ensure/EnsureIfAbsent that should carry it; an
// Aggregator already running when this is called keeps running without
// it until its own next Ensure rebuilds it.
func (s *Service) SetAutoUpdateBranchLister(lister AutoUpdateBranchLister) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.autoUpdateBranchLister = lister
}

// SetWebhookDebounceTimer replaces the timer every Aggregator this Service
// builds from here on holds webhook-triggered refreshes with, for tests that
// drive time by hand. Call once, before the first Ensure.
func (s *Service) SetWebhookDebounceTimer(after AfterFunc) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.debounceTimer = after
}

// SetWebhookMinInterval sets the least time between two webhook-driven
// refreshes of one repo, for every Aggregator this Service builds from here on.
// Zero turns the throttle off. Call once, before the first Ensure.
func (s *Service) SetWebhookMinInterval(d time.Duration) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.webhookMinInterval = d
}

// SetSnapshotCache keeps every Aggregator this Service builds from here on
// in cache across restarts: each starts from the saved snapshot, marked stale
// until its first refresh succeeds. Call once, before the first Ensure.
func (s *Service) SetSnapshotCache(cache SnapshotCache) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.snapshotCache = cache
}

// SetHiddenPullRequests makes the periodic refresh of every Aggregator this
// Service builds from here on leave out the per-pull-request reads of the pull
// requests l names (#6484). Call once, before the first Ensure.
func (s *Service) SetHiddenPullRequests(l HiddenPullRequestLister) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.hidden = l
}

// SetRefreshFailureRecorder makes every Aggregator this Service builds from
// here on hand r each failed full refresh (#6741). Call once, before the first
// Ensure.
func (s *Service) SetRefreshFailureRecorder(r RefreshFailureRecorder) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.failures = r
}

// SetOwnLogins makes every Aggregator this Service builds from here on ask
// login whose removal from a merge queue is the viewer's own (#8765). Call
// once, before the first Ensure.
func (s *Service) SetOwnLogins(login func(context.Context, Forge) string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.ownLogin = login
}

// SetHookFailureRecorder makes every Aggregator this Service builds from here
// on hand r each webhook it couldn't create or bring up to date (#6741). Call
// once, before the first Ensure.
func (s *Service) SetHookFailureRecorder(r HookFailureRecorder) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.hookFailures = r
}

// SetHeldRefreshRecorder makes every Aggregator this Service builds from here
// on hand r the webhook refreshes a spent budget holds back. Call once, before
// the first Ensure.
func (s *Service) SetHeldRefreshRecorder(r HeldRefreshRecorder) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.heldRefreshes = r
}

// SetBranchStatusRecorder makes every Aggregator this Service builds from here
// on hand r each change to a default branch's status (#7919). Call once, before
// the first Ensure.
func (s *Service) SetBranchStatusRecorder(r BranchStatusRecorder) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.branchStatus = r
}

// SetReviewRequestRecorder makes every Aggregator this Service builds from here
// on hand r each reviewer newly asked on a pull request (#8043). Call once,
// before the first Ensure.
func (s *Service) SetReviewRequestRecorder(r ReviewRequestRecorder) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.reviewRequests = r
}

// SetSecurityAlertRecorder makes every Aggregator this Service builds from here
// on hand r each repository that has a security alert newly open (#8043). Call
// once, before the first Ensure.
func (s *Service) SetSecurityAlertRecorder(r SecurityAlertRecorder) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.securityAlerts = r
}

// SetScheduledMergeRecorder makes the Service hand r each change to a merge a
// forge holds (#7187).
func (s *Service) SetScheduledMergeRecorder(r ScheduledMergeRecorder) {
	s.scheduled.SetRecorder(r)
}

// SetAutomationWriteRecorder makes every Aggregator this Service builds from
// here on hand r each write it makes on its own (#6741). Call once, before the
// first Ensure.
func (s *Service) SetAutomationWriteRecorder(r AutomationWriteRecorder) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.automationWrites = r
}

// SetWebhookSeenStore keeps when each webhook delivery last arrived in store
// across restarts, for every Aggregator this Service builds from here on. Call
// once, before the first Ensure.
func (s *Service) SetWebhookSeenStore(store WebhookSeenStore) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.seenStore = store
}

// recordOptions is the options for the records an Aggregator keeps in the
// store: the webhook deliveries it has seen and the access changes it prunes.
func (s *Service) recordOptions() []AggregatorOption {
	var opts []AggregatorOption
	if s.seenStore != nil {
		opts = append(opts, WithWebhookSeenStore(s.seenStore))
	}
	if s.accessPruner != nil {
		opts = append(opts, WithAccessChangePruner(s.accessPruner))
	}
	if s.accessWatch != nil {
		gate := s.accessGate
		opts = append(opts, WithAccessWatch(s.accessWatch), func(a *Aggregator) { a.accessWatch.gate = gate })
	}

	return opts
}

// SetAccessChangePruner has every Aggregator this Service builds from here on
// drop the access changes of repos it no longer follows. Call once, before the
// first Ensure.
func (s *Service) SetAccessChangePruner(p AccessChangePruner) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.accessPruner = p
}

// SetAccessWatch has every Aggregator this Service builds from here on read
// Forgejo's deploy keys, collaborators and visibility once an hour and raise
// a line for what is new. Call once, before the first Ensure.
func (s *Service) SetAccessWatch(store AccessWatchStore) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.accessWatch = store
}

// HoldAccessWatch ends the access pass in flight and starts no other until
// release is called. Take it before deleting what a pass writes, and release
// it once the sources are replaced: nothing is stored in between.
func (s *Service) HoldAccessWatch() (release func()) {
	return s.accessGate.hold()
}

// ReadAccess starts the current Aggregator's hourly access read, where it is
// due. It does nothing with no Aggregator or no access watch.
func (s *Service) ReadAccess(ctx context.Context) {
	if agg := s.aggregator(); agg != nil {
		agg.ReadAccess(ctx)
	}
}

// SetAutoMergeStore turns on the Forgejo auto-merge hook for every Aggregator
// this Service builds from here on, the same way SetAutoUpdateBranchLister
// does: call once, before the first Ensure.
func (s *Service) SetAutoMergeStore(store AutoMergeStore) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.autoMergeStore = store
}

// SetQueuedActionStore turns on running the actions users queued for a rate
// limit's reset (#756) for every Aggregator this Service builds from here on,
// the way SetAutoMergeStore does: call once, before the first Ensure.
func (s *Service) SetQueuedActionStore(store QueuedActionStore) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.queuedActionStore = store
}

// SetMergeStackJobStore turns on running merge-stack jobs for every Aggregator
// this Service builds from here on: call once, before the first Ensure.
func (s *Service) SetMergeStackJobStore(store MergeStackJobStore) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.mergeStackStore = store
}

// SetMergesInFlight makes the background merges of every Aggregator this
// Service builds from here on mark the pull request in m. Hand the same one to
// the API, which refuses auto-merge changes while a merge is marked. Call once,
// before the first Ensure.
func (s *Service) SetMergesInFlight(m *MergesInFlight) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.merges = m
}

// MergeStacksChanged delegates to the Aggregator, see
// Aggregator.MergeStacksChanged. With none running there is nothing to wake.
func (s *Service) MergeStacksChanged() {
	if agg := s.aggregator(); agg != nil {
		agg.MergeStacksChanged()
	}
}

// SetWebhookUpgrade turns on the once-per-start upgrade of app-created
// webhooks (#1555) for every Aggregator this Service builds from here on.
// origin is the app's public origin, which the hooks' target URLs start with.
// The record of which repos were visited lives here, not in an Aggregator, so
// it spans credential saves and sign-ins for the life of the process. Call
// once, before the first Ensure.
func (s *Service) SetWebhookUpgrade(creds WebhookCredentialSource, origin string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.webhookCreds = creds
	s.webhookOrigin = origin
	s.webhookUpgrade = NewWebhookUpgrades(DefaultWebhookUpgradeJitter)
}

// RefreshInterval is the configured wait between full refreshes.
func (s *Service) RefreshInterval() time.Duration {
	return s.refreshInterval
}

// SetClosedIssues makes every Aggregator this Service builds from now on read
// the issues closed in the last 90 days into ledger, every interval. A nil
// ledger or a zero interval leaves the read off. Call before the first Ensure
// that should carry it.
func (s *Service) SetClosedIssues(ledger *ClosedIssues, interval time.Duration) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.closedIssues, s.closedIssuesInterval = ledger, interval
}

// SetClosedPullRequests is SetClosedIssues for pull requests.
func (s *Service) SetClosedPullRequests(ledger *ClosedPullRequests, interval time.Duration) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.closedPulls, s.closedPullsInterval = ledger, interval
}

// SetReleases makes every Aggregator this Service builds from now on read the
// releases of each repository into store, once, checking every interval for
// one not read yet. A nil store or a zero interval leaves the read off. Call
// before the first Ensure that should carry it.
func (s *Service) SetReleases(store ReleaseStore, interval time.Duration) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.releases, s.releasesInterval = store, interval
}

// ReleasesChanged tells the running Aggregator that the releases store holds
// something new, so a row that takes its latest release from it follows. A
// no-op if none is running or releases are off.
func (s *Service) ReleasesChanged(ctx context.Context) {
	s.mu.Lock()
	store := s.releases
	s.mu.Unlock()
	if agg := s.aggregator(); agg != nil && store != nil {
		agg.ShowStoredReleases(ctx, store)
	}
}

// Shipped is the running Aggregator's index of which releases name which
// items; empty when none runs.
func (s *Service) Shipped() ShippedIndex {
	if s == nil {
		return ShippedIndex{}
	}
	if agg := s.aggregator(); agg != nil {
		return agg.Shipped()
	}

	return ShippedIndex{}
}

// SetMilestones makes every Aggregator this Service builds from now on read the
// milestones of each repository into store, once, checking every interval for
// one due. A nil store or a zero interval leaves the read off. Call before the
// first Ensure that should carry it.
func (s *Service) SetMilestones(store MilestoneStore, interval time.Duration) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.milestones, s.milestonesInterval = store, interval
}

// SetSchedules makes every Aggregator this Service builds from now on collect
// the scheduled workflows of each repository and their last runs into store,
// every interval. A nil store or a zero interval leaves it off. Call before the
// first Ensure that should carry it.
func (s *Service) SetSchedules(store ScheduleStore, interval time.Duration) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.schedules, s.schedulesInterval = store, interval
}

// MilestonesChanged tells the running Aggregator that a delivery marked a
// repository's milestones stale, so it reads them again. A no-op if none is
// running or milestones are off.
func (s *Service) MilestonesChanged() {
	s.mu.Lock()
	on := s.milestones != nil
	s.mu.Unlock()
	if agg := s.aggregator(); agg != nil && on {
		agg.MilestonesChanged()
	}
}

// RereadStaleForgejoMilestones reads again each Forgejo repository whose
// milestone list is older than ForgejoMilestoneViewMaxAge, for a visit to the
// Milestones overview, and returns how many it read. Forgejo sends no webhook
// for a milestone being closed, so a visit is when to look. A no-op if none is
// running or milestones are off.
func (s *Service) RereadStaleForgejoMilestones(ctx context.Context) int {
	s.mu.Lock()
	store := s.milestones
	s.mu.Unlock()
	agg := s.aggregator()
	if agg == nil || store == nil {
		return 0
	}

	// A hung forge costs a visit this long at most.
	ctx, cancel := context.WithTimeout(ctx, milestoneRereadWait)
	defer cancel()

	return agg.RereadMilestonesOlderThan(ctx, store, ForgeForgejo, ForgejoMilestoneViewMaxAge)
}

// SetCIPollInterval turns on the CI-status poll fallback (#177) for
// every Aggregator this Service builds from here on — a setter rather
// than a NewService parameter, the same reason
// SetAutoUpdateBranchLister is one: every existing caller (the
// composition root's own construction, and every test with no
// interest in this feature) is unaffected. Call once, before the
// first Ensure/EnsureIfAbsent that should carry it; an Aggregator
// already running when this is called keeps running without it until
// its own next Ensure rebuilds it. Zero (the default) leaves the poll
// off entirely — Aggregator.PollCI/RunCIPoll's own doc comments cover
// why a real deployment wants it on.
func (s *Service) SetCIPollInterval(d time.Duration) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.ciPollInterval = d
}

// SetActivity lets the scheduled refresh rest while nobody is using the
// dashboard. The same Activity is what the HTTP layer touches, so it is the
// one place that says whether anyone is there. Call once, before the first
// Ensure that should carry it; an Aggregator already running keeps running
// without it until its own next Ensure rebuilds it.
func (s *Service) SetActivity(act *Activity) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.activity = act
}

// Activity is what SetActivity was given, or nil. Safe on a nil Service, and
// a nil Activity is safe to touch, so a caller never has to check either.
func (s *Service) Activity() *Activity {
	if s == nil {
		return nil
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	return s.activity
}

// Ensure (re)builds the Aggregator from sources and starts its background
// refresh, stopping whatever was running before. Call it after a settings
// save: there's no way to add or remove a Source from a running Aggregator, so
// a changed configuration means a new one.
func (s *Service) Ensure(ctx context.Context, sources []Source) {
	n := s.ticket.Add(1)

	s.mu.Lock()
	defer s.mu.Unlock()

	s.swapLocked(ctx, n, sources)
}

// EnsureFrom is Ensure, but load builds the sources, and runs outside the
// Service lock: building one can call a forge, and every reader needs that lock.
// The call is numbered before load starts, and its result is dropped if a
// later call has swapped in meanwhile, so the sources match what was saved
// last. Reads of the saved credentials belong inside load, after the number is
// taken. load returns the sources and true, or false to leave whatever is
// running untouched because the saved settings could not be read, which Owed
// then reports.
func (s *Service) EnsureFrom(ctx context.Context, load func() ([]Source, bool)) {
	n := s.ticket.Add(1)

	sources, ok := load()

	s.mu.Lock()
	defer s.mu.Unlock()

	if !ok {
		s.failed = max(s.failed, n)

		return
	}

	s.swapLocked(ctx, n, sources)
}

// Owed reports whether a load failed that no later call has made up for, so
// what is running may be older than what is saved.
func (s *Service) Owed() bool {
	s.mu.Lock()
	defer s.mu.Unlock()

	return s.failed > s.applied
}

// swapLocked replaces the running Aggregator with one built from sources,
// unless a call numbered after n already did. The caller holds s.mu.
func (s *Service) swapLocked(ctx context.Context, n uint64, sources []Source) {
	if n < s.applied {
		return
	}

	s.applied = n

	if s.current != nil {
		s.latchFirstRefreshLocked()
		s.current.agg.retire()
		s.current.cancel()
		// Closed, so nothing starts on it after it may be forgotten.
		s.current.agg.work.close()
		s.drainLocked(s.current.agg)
	}

	// Only a settings change swaps, so the server is running: say so to a page.
	s.startLocked(ctx, sources, WithReconnect())
}

// EnsureIfAbsent is Ensure, but only takes effect if no Aggregator is running
// yet. The check and the insert happen under the same lock, unlike a separate
// Running() check followed by Ensure(), which races when several requests land
// in the same instant (several browser tabs and an SSE reconnect, all arriving
// right after a restart): each would see "not running" and each would create
// its own Aggregator with its own immediate Refresh. Concurrent callers still
// each do their own harmless work building sources beforehand; only one gets
// to create the Aggregator and kick off its first Refresh.
func (s *Service) EnsureIfAbsent(ctx context.Context, sources []Source) {
	s.mu.Lock()
	defer s.mu.Unlock()

	if s.current != nil {
		return
	}

	s.startLocked(ctx, sources)
}

// StartAtBoot is EnsureIfAbsent for the process starting itself: the first
// refresh runs while the deploy settles instead of waiting for a request.
// Readiness then never waits on that refresh. The app can serve its last saved
// view without it, and a slow forge only means older data. Reset undoes this,
// as a fresh process would.
func (s *Service) StartAtBoot(ctx context.Context, sources []Source) {
	s.mu.Lock()
	defer s.mu.Unlock()

	if s.current != nil {
		return
	}

	s.startLocked(ctx, sources)
	s.bootStarted = true
}

// startLocked builds the Aggregator from sources, with every hook this
// Service has been given and then extra, and starts its background loops. The
// caller holds s.mu.
func (s *Service) startLocked(ctx context.Context, sources []Source, extra ...AggregatorOption) {
	runCtx, cancel := context.WithCancel(ctx)
	opts := []AggregatorOption{WithDebounceOwner(runCtx), WithActivity(s.activity), WithWebhookMinInterval(s.webhookMinInterval), withComparisonLog(s.facts)}
	if s.debounceTimer != nil {
		opts = append(opts, WithDebounceTimer(s.debounceTimer))
	}
	if s.snapshotCache != nil {
		opts = append(opts, WithSnapshotCache(s.snapshotCache))
	}
	opts = append(opts, s.recordOptions()...)
	if s.hidden != nil {
		opts = append(opts, WithHiddenPullRequests(s.hidden))
	}
	if s.failures != nil {
		opts = append(opts, WithRefreshFailureRecorder(s.failures))
	}
	if s.hookFailures != nil {
		opts = append(opts, WithHookFailureRecorder(s.hookFailures))
	}
	if s.heldRefreshes != nil {
		opts = append(opts, WithHeldRefreshRecorder(s.heldRefreshes))
	}
	// A nil recorder leaves the option a no-op.
	opts = append(opts, WithBranchStatusRecorder(s.branchStatus))
	if s.reviewRequests != nil {
		opts = append(opts, WithReviewRequestRecorder(s.reviewRequests))
	}
	// A nil recorder, observer or lookup leaves the option a no-op.
	opts = append(opts, WithSnapshotObserver(s.observer), WithSecurityAlertRecorder(s.securityAlerts), WithOwnLogins(s.ownLogin))
	if s.automationWrites != nil {
		opts = append(opts, WithAutomationWriteRecorder(s.automationWrites))
	}
	opts = append(opts, WithMergesInFlight(s.merges), WithScheduledMergeWatch(s.scheduled))
	agg := NewAggregator(sources, append(opts, extra...)...)
	if s.autoUpdateBranchLister != nil {
		agg.EnableAutoUpdateBranch(scopeAutoUpdateBranch(s.autoUpdateBranchLister, sources))
	}
	if s.autoMergeStore != nil {
		agg.EnableAutoMerge(scopeAutoMerge(s.autoMergeStore, sources))
	}
	if s.webhookCreds != nil {
		agg.EnableWebhookUpgrade(runCtx, s.webhookCreds, s.webhookOrigin, s.webhookUpgrade)
	}
	s.current = &managedAggregator{agg: agg, cancel: cancel}
	if s.firstStarted.IsZero() {
		s.firstStarted = s.now()
	}
	agg.work.run(func() { agg.Run(runCtx, s.refreshInterval) })
	s.startPollsLocked(runCtx, agg)
	if s.queuedActionStore != nil {
		agg.EnableQueuedActions(scopeQueuedActions(s.queuedActionStore, sources))
		agg.work.run(func() { agg.RunQueuedActions(runCtx) })
	}
	if s.mergeStackStore != nil {
		agg.EnableMergeStacks(scopeMergeStacks(s.mergeStackStore, sources))
		agg.work.run(func() { agg.RunMergeStacks(runCtx) })
	}
}

// startPollsLocked starts the polls that run beside the refresh, for those that
// were set. The caller holds s.mu.
func (s *Service) startPollsLocked(runCtx context.Context, agg *Aggregator) {
	if s.ciPollInterval > 0 {
		agg.work.run(func() { agg.RunCIPoll(runCtx, s.ciPollInterval) })
	}
	if s.closedIssues != nil && s.closedIssuesInterval > 0 {
		agg.work.run(func() { agg.RunClosedIssues(runCtx, s.closedIssues, s.closedIssuesInterval) })
	}
	if s.closedPulls != nil && s.closedPullsInterval > 0 {
		agg.work.run(func() { agg.RunClosedPullRequests(runCtx, s.closedPulls, s.closedPullsInterval) })
	}
	if s.releases != nil && s.releasesInterval > 0 {
		agg.work.run(func() { agg.RunReleaseBackfill(runCtx, s.releases, s.releasesInterval) })
	}
	if s.milestones != nil && s.milestonesInterval > 0 {
		agg.work.run(func() { agg.RunMilestoneBackfill(runCtx, s.milestones, s.milestonesInterval) })
	}
	if s.schedules != nil && s.schedulesInterval > 0 {
		agg.work.run(func() { agg.RunScheduleCollection(runCtx, s.schedules, s.schedulesInterval) })
	}
}

// latchFirstRefreshLocked records that the current Aggregator had finished its
// first refresh before it goes away. The caller holds s.mu.
func (s *Service) latchFirstRefreshLocked() {
	if s.current != nil && s.current.agg.FirstRefreshDone() {
		s.refreshedOnce = true
	}
}

// aggregator returns the running Aggregator, or nil when none has started.
func (s *Service) aggregator() *Aggregator {
	s.mu.Lock()
	defer s.mu.Unlock()

	if s.current == nil {
		return nil
	}

	return s.current.agg
}

// FirstRefreshDone reports whether the first refresh since this process
// started has finished, whether it succeeded or failed (#1673). False until
// then, and while nothing has been Ensured; true from then on, including while
// a rebuilt Aggregator refreshes again. The dashboard snapshot carries it so a
// page can show a loading state, not an empty board, in the gap after a restart.
func (s *Service) FirstRefreshDone() bool {
	s.mu.Lock()
	defer s.mu.Unlock()

	s.latchFirstRefreshLocked()

	return s.refreshedOnce
}

// FirstRefreshComplete is the readiness answer for the dashboard half of
// /readyz. It is true when no Aggregator exists yet (it is built lazily once
// settings exist, so a fresh process has nothing to wait for), and once the
// Aggregator has finished its first refresh, whether every forge answered or
// not. After that it stays true for the life of the Service: forge
// reachability is dashboard data, not readiness. The grace for a slow first
// refresh runs from the first start, so replacing the Aggregator doesn't
// restart it.
func (s *Service) FirstRefreshComplete() bool {
	s.mu.Lock()
	defer s.mu.Unlock()

	if s.firstRefreshSeen || s.current == nil || s.bootStarted {
		return true
	}
	if s.current.agg.FirstRefreshDone() || s.now().Sub(s.firstStarted) > s.firstRefreshGrace {
		s.firstRefreshSeen = true

		return true
	}

	return false
}

// FirstLiveReadSettled reports whether a page may stop saying the service is
// starting: the first refresh since this process started has finished,
// whether each forge answered or failed, or there is nothing to refresh
// because no Aggregator exists. A first refresh that is stuck doesn't hold it
// forever: it settles once the same grace /readyz allows has run out. Unlike
// FirstRefreshComplete it does not count a boot-started Aggregator as settled,
// since the saved snapshot is shown while that first read is still running.
// Once it answers true it keeps answering true until Reset.
func (s *Service) FirstLiveReadSettled() bool {
	s.mu.Lock()
	defer s.mu.Unlock()

	s.latchFirstRefreshLocked()

	if s.firstLiveReadSettled || s.refreshedOnce || s.current == nil ||
		s.now().Sub(s.firstStarted) > s.firstRefreshGrace {
		s.firstLiveReadSettled = true

		return true
	}

	return false
}

// SetClock replaces the clock the first-refresh grace is measured on, so a
// test can move it by hand instead of sleeping. Call before the first Ensure.
func (s *Service) SetClock(now func() time.Time) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.now = now
}

// SetFirstRefreshGrace changes how long readiness waits for a first refresh
// before it counts as ready anyway (#893). A setter rather than a NewService
// parameter, for the same reason SetCIPollInterval is one.
func (s *Service) SetFirstRefreshGrace(d time.Duration) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.firstRefreshGrace = d
}

// RepoPage is the page address the forge itself gives a repository the board
// lists, and false for one it doesn't.
func (s *Service) RepoPage(forge Forge, fullName string) (string, bool) {
	for _, r := range s.Get().Repos {
		if r.Forge == forge && r.FullName == fullName && r.URL != "" {
			return r.URL, true
		}
	}

	return "", false
}

// Get returns the current snapshot, empty (not nil arrays) if Ensure was never
// called (no credentials saved yet).
func (s *Service) Get() Snapshot {
	agg := s.aggregator()
	if agg == nil {
		return newEmptySnapshot()
	}

	return agg.Get()
}

// ConnectedForges is the forge of each source the current Aggregator reads,
// whether or not it has been read yet. Empty when there is no Aggregator.
func (s *Service) ConnectedForges() []Forge {
	agg := s.aggregator()
	if agg == nil {
		return nil
	}

	return agg.forges()
}

// WaitFirstRefresh holds until the Aggregator has finished its first refresh,
// for up to limit, so a read right after a restart or a settings save gets the
// board and not the empty snapshot that precedes it. It returns at once when
// there is no Aggregator, or it has refreshed already.
func (s *Service) WaitFirstRefresh(ctx context.Context, limit time.Duration) {
	if agg := s.aggregator(); agg != nil {
		agg.WaitFirstRefresh(ctx, limit)
	}
}

// FindPullRequest returns the pull request the board holds for
// forge/repo/number. False when it isn't there, which says nothing against
// the pull request: the board may just not have caught up with it yet.
func (s *Service) FindPullRequest(forge Forge, repo string, number int) (PullRequest, bool) {
	for _, pr := range s.Get().PullRequests {
		if pr.Forge == forge && pr.Repo == repo && pr.Number == number {
			return pr, true
		}
	}

	return PullRequest{}, false
}

// MergeFacts returns why a pull request is on a wait chip, false when it is
// on none or nothing is running.
func (s *Service) MergeFacts(forge Forge, repo string, number int) (MergeFacts, bool) {
	agg := s.aggregator()
	if agg == nil {
		return MergeFacts{}, false
	}

	return agg.MergeFacts(forge, repo, number)
}

// Running reports whether an Aggregator is refreshing in the background. False
// right after a process restart — the Service holds no state across one —
// until something re-Ensures it; a caller can use this to tell "nothing saved
// in Settings" apart from "just needs rewarming from what's already saved."
func (s *Service) Running() bool {
	return s.aggregator() != nil
}

// RefreshNow fetches the sources immediately, out of band from the regular
// refreshInterval ticker — the webhook handler's entry point for turning a
// forge event into an up-to-date snapshot within seconds rather than waiting
// for the next scheduled refresh. Reports false if there is no running
// Aggregator (Ensure was never called), rather than silently doing nothing.
func (s *Service) RefreshNow(ctx context.Context) bool {
	agg := s.aggregator()
	if agg == nil {
		return false
	}
	agg.Refresh(ctx)

	return true
}

// DefaultForceRefreshCooldown is how long ForceRefresh leaves the board alone
// after one that fetched (#809).
const DefaultForceRefreshCooldown = 5 * time.Second

// SetForceRefreshCooldown changes the window ForceRefresh throttles inside.
// A setter, like SetCIPollInterval, so NewService's callers are unaffected.
func (s *Service) SetForceRefreshCooldown(d time.Duration) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.forceRefreshCooldown = d
}

// ForceRefresh is RefreshNow for the user's own "refresh now" request, with a
// cooldown so that call can't be used to spend a forge's API budget. A call
// inside the window does not fetch: it returns the time left, and the caller
// serves the current snapshot. So does a call while the first refresh since
// boot is still running: it returns the cooldown and does not wait. A call that
// fetched returns zero. ok is false
// when there is no running Aggregator, as with RefreshNow.
//
// Webhooks keep calling RefreshNow: a forge event isn't a user's click, and
// throttling it would leave the board stale.
func (s *Service) ForceRefresh(ctx context.Context) (retryAfter time.Duration, ok bool) {
	return s.forceRefresh(ctx, (*Aggregator).Refresh)
}

// ForceReread is ForceRefresh for a click on "refresh now" itself: it also
// reads again the advisories and branch rules still held as current. The page's
// read after an action doesn't, so an action costs no more calls. Both share one
// cooldown.
func (s *Service) ForceReread(ctx context.Context) (retryAfter time.Duration, ok bool) {
	return s.forceRefresh(ctx, (*Aggregator).RefreshAfresh)
}

func (s *Service) forceRefresh(ctx context.Context, refresh func(*Aggregator, context.Context)) (retryAfter time.Duration, ok bool) {
	s.mu.Lock()
	if s.current == nil {
		s.mu.Unlock()

		return 0, false
	}
	agg := s.current.agg
	// The first refresh since boot is still running: Refresh would coalesce
	// onto it and wait for all of it, long enough for a proxy to cut the
	// request off. Answer with the current snapshot and the cooldown instead.
	// Nothing is claimed in lastForced, as nothing was fetched.
	s.latchFirstRefreshLocked()
	if !s.refreshedOnce {
		s.mu.Unlock()

		return s.forceRefreshCooldown, true
	}
	if left := s.forceRefreshCooldown - time.Since(s.lastForced); !s.lastForced.IsZero() && left > 0 {
		s.mu.Unlock()

		return left, true
	}
	// Claimed before the fetch, so two clicks in the same instant fetch once.
	s.lastForced = time.Now()
	s.mu.Unlock()

	refresh(agg, ctx)

	return 0, true
}

// MarkSettled delegates to the Aggregator — see Aggregator.MarkSettled. With
// none running there is no board to update, so it does nothing.
func (s *Service) MarkSettled(forge Forge, repo string, number int) {
	if agg := s.aggregator(); agg != nil {
		agg.MarkSettled(forge, repo, number)
	}
}

// MarkMerged delegates to the Aggregator, see Aggregator.MarkMerged.
func (s *Service) MarkMerged(forge Forge, repo string, number int) {
	if agg := s.aggregator(); agg != nil {
		agg.MarkMerged(forge, repo, number)
	}
}

// Report delegates to the Aggregator, see Aggregator.Report. With none running
// there is no board to apply it to, so it names nothing to fetch.
func (s *Service) Report(f Fact) []Item {
	if agg := s.aggregator(); agg != nil {
		return agg.Report(f)
	}

	return nil
}

// Unsettle delegates to the Aggregator — see Aggregator.Unsettle.
func (s *Service) Unsettle(forge Forge, repo string, number int) {
	if agg := s.aggregator(); agg != nil {
		agg.Unsettle(forge, repo, number)
	}
}

// RecordBotRequest delegates to the Aggregator — see
// Aggregator.RecordBotRequest. With none running there is no board to show it
// on, so it does nothing.
func (s *Service) RecordBotRequest(forge Forge, repo string, number int, bot BotName, action BotAction) {
	if agg := s.aggregator(); agg != nil {
		agg.RecordBotRequest(forge, repo, number, bot, action)
	}
}

// RecordRenovateRebase delegates to the Aggregator — see
// Aggregator.RecordRenovateRebase. With none running there is no board to show
// it on.
func (s *Service) RecordRenovateRebase(forge Forge, repo string, number int) {
	if agg := s.aggregator(); agg != nil {
		agg.RecordRenovateRebase(forge, repo, number)
	}
}

// SetRenovateRebaseBox delegates to the Aggregator — see
// Aggregator.SetRenovateRebaseBox. With none running there is no board to show
// it on, so it does nothing.
func (s *Service) SetRenovateRebaseBox(forge Forge, repo string, number int, ticked bool) {
	if agg := s.aggregator(); agg != nil {
		agg.SetRenovateRebaseBox(forge, repo, number, ticked)
	}
}

// RecordUpdateRequest delegates to the Aggregator — see
// Aggregator.RecordUpdateRequest. With none running there is no board to show
// it on, so it does nothing.
func (s *Service) RecordUpdateRequest(forge Forge, repo string, number int) {
	if agg := s.aggregator(); agg != nil {
		agg.RecordUpdateRequest(forge, repo, number)
	}
}

// RecordConflictConfirmed delegates to the Aggregator, see
// Aggregator.RecordConflictConfirmed. With none running there is no board to
// show it on, so it does nothing.
func (s *Service) RecordConflictConfirmed(forge Forge, repo string, number int) {
	if agg := s.aggregator(); agg != nil {
		agg.RecordConflictConfirmed(forge, repo, number)
	}
}

// RecordUpToDate delegates to the Aggregator, see Aggregator.RecordUpToDate.
func (s *Service) RecordUpToDate(forge Forge, repo string, number int) {
	if agg := s.aggregator(); agg != nil {
		agg.RecordUpToDate(forge, repo, number)
	}
}

// RecordAutoMerge delegates to the Aggregator, see
// Aggregator.RecordAutoMerge. With none running there is no board to show it on.
func (s *Service) RecordAutoMerge(forge Forge, repo string, number int, on bool) {
	if agg := s.aggregator(); agg != nil {
		agg.RecordAutoMerge(forge, repo, number, on)
	}
}

// QueuedActionsChanged delegates to the Aggregator, see
// Aggregator.QueuedActionsChanged. With none running there is nothing to wake
// and no subscribers, so it does nothing.
func (s *Service) QueuedActionsChanged() {
	if agg := s.aggregator(); agg != nil {
		agg.QueuedActionsChanged()
	}
}

// Republish delegates to the Aggregator, see Aggregator.Republish. With none
// running there are no subscribers, so it does nothing.
func (s *Service) Republish() {
	if agg := s.aggregator(); agg != nil {
		agg.Republish()
	}
}

// RetryAutoUpdate delegates to the Aggregator, see Aggregator.RetryAutoUpdate.
// With none running there is no failure to retry.
func (s *Service) RetryAutoUpdate(ctx context.Context, forge Forge, repo string, number int) bool {
	agg := s.aggregator()

	return agg != nil && agg.RetryAutoUpdate(ctx, forge, repo, number)
}

// WriteSoon delegates to the Aggregator — see Aggregator.WriteSoon.
func (s *Service) WriteSoon(ctx context.Context) {
	if agg := s.aggregator(); agg != nil {
		agg.WriteSoon(ctx)
	}
}

// TurnOnBotsPage delegates to the Aggregator — see
// Aggregator.TurnOnBotsPage. Nothing is counted with none running.
func (s *Service) TurnOnBotsPage(ctx context.Context) PageTurnOn {
	if agg := s.aggregator(); agg != nil {
		return agg.TurnOnBotsPage(ctx)
	}

	return PageTurnOn{}
}

// RefreshRepo delegates to the Aggregator — see Aggregator.RefreshRepo.
// Reports false if none is running, the same as RefreshNow, and also false
// wherever Aggregator.RefreshRepo itself would — a caller should fall back to
// RefreshNow either way, without needing to tell the two apart.
func (s *Service) RefreshRepo(ctx context.Context, forge Forge, owner, name, fullName string, attrs ...any) bool {
	agg := s.aggregator()
	if agg == nil {
		return false
	}

	return agg.RefreshRepo(ctx, forge, owner, name, fullName, attrs...)
}

// RefreshRepoDebounced delegates to the Aggregator — see
// Aggregator.RefreshRepoDebounced. Reports false if none is running or the
// forge can't be scoped, so a caller falls back to RefreshNow without telling
// the two apart.
func (s *Service) RefreshRepoDebounced(ctx context.Context, forge Forge, owner, name, fullName string, attrs ...any) bool {
	agg := s.aggregator()
	if agg == nil {
		return false
	}

	return agg.RefreshRepoDebounced(ctx, forge, owner, name, fullName, attrs...)
}

// RefreshTargetedDebounced delegates to the Aggregator, see
// Aggregator.RefreshTargetedDebounced. Reports false if none is running or the
// change can't be fetched by its rows, so a caller falls back to
// RefreshRepoDebounced.
func (s *Service) RefreshTargetedDebounced(ctx context.Context, c RepoChange, owner, name string, attrs ...any) bool {
	agg := s.aggregator()
	if agg == nil {
		return false
	}

	return agg.RefreshTargetedDebounced(ctx, c, owner, name, attrs...)
}

// RefreshDebounced delegates to the Aggregator, reporting false when no
// dashboard is running to refresh.
func (s *Service) RefreshDebounced(ctx context.Context) bool {
	agg := s.aggregator()

	return agg != nil && agg.RefreshDebounced(ctx)
}

// Delivered delegates to the Aggregator, see Aggregator.Delivered. With none
// running nothing is known about what is shown, so it reports true.
func (s *Service) Delivered(c RepoChange) bool {
	agg := s.aggregator()

	return agg == nil || agg.Delivered(c)
}

// RecordDelivery delegates to the Aggregator — see Aggregator.RecordDelivery.
// A no-op if none is running.
func (s *Service) RecordDelivery(forge Forge, fullName string, class EventClass) {
	if agg := s.aggregator(); agg != nil {
		agg.RecordDelivery(forge, fullName, class)
	}
}

// RecordCheckDelivery delegates to the Aggregator — see
// Aggregator.RecordCheckDelivery. A no-op if none is running.
func (s *Service) RecordCheckDelivery(forge Forge, fullName, sha string) {
	if agg := s.aggregator(); agg != nil {
		agg.RecordCheckDelivery(forge, fullName, sha)
	}
}

// RecordCheckFacts delegates to the Aggregator — see
// Aggregator.RecordCheckFacts. A no-op if none is running.
func (s *Service) RecordCheckFacts(facts []CheckFact) {
	if agg := s.aggregator(); agg != nil {
		agg.RecordCheckFacts(facts)
	}
}

// PartialChecks delegates to the Aggregator — see Aggregator.PartialChecks. Nil
// if none is running.
func (s *Service) PartialChecks(forge Forge, repo, commit string) []Check {
	if agg := s.aggregator(); agg != nil {
		return agg.PartialChecks(forge, repo, commit)
	}

	return nil
}

// RecordRunStart delegates to the Aggregator — see Aggregator.RecordRunStart. A
// no-op if none is running.
func (s *Service) RecordRunStart(start *RunStart) {
	if agg := s.aggregator(); agg != nil {
		agg.RecordRunStart(start)
	}
}

// RecordRun delegates to the Aggregator — see Aggregator.RecordRun. A no-op if
// none is running or the delivery named no run.
func (s *Service) RecordRun(run *RunFact) {
	if run == nil {
		return
	}
	if agg := s.aggregator(); agg != nil {
		agg.RecordRun(*run)
	}
}

// Runs delegates to the Aggregator — see Aggregator.Runs. Nil if none is
// running.
func (s *Service) Runs(forge Forge, repo, commit string) []RunFact {
	if agg := s.aggregator(); agg != nil {
		return agg.Runs(forge, repo, commit)
	}

	return nil
}

// RunsKnownComplete delegates to the Aggregator — see
// Aggregator.RunsKnownComplete. False if none is running.
func (s *Service) RunsKnownComplete(forge Forge, repo, commit string) bool {
	if agg := s.aggregator(); agg != nil {
		return agg.RunsKnownComplete(forge, repo, commit)
	}

	return false
}

// HeldFailedJob delegates to the Aggregator — see Aggregator.HeldFailedJob.
// False if none is running.
func (s *Service) HeldFailedJob(forge Forge, repo string, number int) bool {
	agg := s.aggregator()

	return agg != nil && agg.HeldFailedJob(forge, repo, number)
}

// CheckFacts delegates to the Aggregator — see Aggregator.CheckFacts. Nil if
// none is running.
func (s *Service) CheckFacts() []CheckFact {
	if agg := s.aggregator(); agg != nil {
		return agg.CheckFacts()
	}

	return nil
}

// CompareChecks delegates to the Aggregator — see Aggregator.CompareChecks. A
// no-op if none is running.
func (s *Service) CompareChecks(forge Forge, repo string, number int, read []Check, began time.Time) {
	if agg := s.aggregator(); agg != nil {
		agg.CompareChecks(forge, repo, number, read, began)
	}
}

// CheckDisagreements delegates to the Aggregator — see
// Aggregator.CheckDisagreements. Nil if none is running.
func (s *Service) CheckDisagreements() []CheckDisagreement {
	agg := s.aggregator()
	if agg == nil {
		return nil
	}

	return agg.CheckDisagreements()
}

// LastCheckDelivery delegates to the Aggregator — see
// Aggregator.LastCheckDelivery. Reports false if none is running.
func (s *Service) LastCheckDelivery(forge Forge, fullName, sha string) (time.Time, bool) {
	agg := s.aggregator()
	if agg == nil {
		return time.Time{}, false
	}

	return agg.LastCheckDelivery(forge, fullName, sha)
}

// LastDelivery delegates to the Aggregator — see Aggregator.LastDelivery.
// Reports false if none is running.
func (s *Service) LastDelivery(forge Forge, fullName string, class EventClass) (time.Time, bool) {
	agg := s.aggregator()
	if agg == nil {
		return time.Time{}, false
	}

	return agg.LastDelivery(forge, fullName, class)
}

// Subscribe delegates to the Aggregator — see Aggregator.Subscribe. Reports
// false if none is running.
func (s *Service) Subscribe() (<-chan Snapshot, func(), bool) {
	agg := s.aggregator()
	if agg == nil {
		return nil, nil, false
	}
	ch, unsubscribe := agg.Subscribe()

	return ch, unsubscribe, true
}

// Stop cancels the running Aggregator and returns once everything it and the
// ones it replaced had started has ended, so the store they write to can be
// closed.
func (s *Service) Stop() {
	for _, agg := range s.stop() {
		agg.work.wait()
	}
}

// stop cancels the running Aggregator and hands back every one that may still
// be working. The wait is the caller's, without the lock.
func (s *Service) stop() []*Aggregator {
	s.mu.Lock()
	defer s.mu.Unlock()

	// A load still in flight holds an older number, so it is dropped when it
	// finishes instead of starting an aggregator after the stop.
	s.applied = s.ticket.Add(1)

	if s.current != nil {
		// Retired, so a write pass queued behind the running one is dropped.
		s.current.agg.retire()
		s.current.cancel()
		s.current.agg.work.close()
		s.drainLocked(s.current.agg)
	}
	s.current = nil

	for _, agg := range s.draining {
		// Cancels the writes and fetches that would outlive a replacement, so
		// a shutdown does not sit out their budgets.
		agg.work.stop()
	}

	return slices.Clone(s.draining)
}

// drainLocked keeps a cancelled Aggregator until its goroutines have ended,
// and forgets the ones that already have. The caller holds s.mu.
func (s *Service) drainLocked(agg *Aggregator) {
	s.draining = slices.DeleteFunc(append(s.draining, agg), func(a *Aggregator) bool { return a.work.busy() == nil })
}

// Reset returns the Service to how a fresh process starts: no first-refresh
// marks and no force-refresh cooldown. A restart and the e2e reset both mean
// that, so they call Stop and then Reset. A settings save goes through Ensure
// instead, which keeps the marks and the cooldown so a save can't be used to
// dodge the throttle.
func (s *Service) Reset() {
	s.mu.Lock()
	defer s.mu.Unlock()

	s.refreshedOnce = false
	s.firstRefreshSeen = false
	s.firstLiveReadSettled = false
	s.firstStarted = time.Time{}
	s.bootStarted = false
	s.lastForced = time.Time{}
	s.facts = newComparisonLog(s.now(), s.facts.store)
}

// KeepChecks delegates to the Aggregator — see Aggregator.KeepChecks. A no-op if
// none is running.
func (s *Service) KeepChecks(forge Forge, repo string, number int, basis CheckBasis, checks []Check, began time.Time) {
	if agg := s.aggregator(); agg != nil {
		agg.KeepChecks(forge, repo, number, basis, checks, began)
	}
}

// RecordRunDelivery delegates to the Aggregator — see
// Aggregator.RecordRunDelivery. A no-op if none is running.
func (s *Service) RecordRunDelivery(forge Forge, repo, sha string, runID int64) {
	if agg := s.aggregator(); agg != nil {
		agg.RecordRunDelivery(forge, repo, sha, runID)
	}
}

// PatchedChecks delegates to the Aggregator — see Aggregator.PatchedChecks. A
// miss if none is running.
func (s *Service) PatchedChecks(forge Forge, repo string, number int, basis CheckBasis) (KeptChecks, bool) {
	if agg := s.aggregator(); agg != nil {
		return agg.PatchedChecks(forge, repo, number, basis)
	}

	return KeptChecks{}, false
}

// PatchedBranchChecks is PatchedChecks for a repository's default branch.
func (s *Service) PatchedBranchChecks(forge Forge, repo string, basis CheckBasis) (KeptChecks, bool) {
	return s.PatchedChecks(forge, repo, branchChecksNumber, basis)
}

// KeptChecks delegates to the Aggregator — see Aggregator.KeptChecks. A miss if
// none is running.
func (s *Service) KeptChecks(forge Forge, repo string, number int, basis CheckBasis) (KeptChecks, bool) {
	if agg := s.aggregator(); agg != nil {
		return agg.KeptChecks(forge, repo, number, basis)
	}

	return KeptChecks{}, false
}

// branchChecksNumber stands for a default branch in the kept checks' key. No
// pull request has number zero, so the two never share a copy.
const branchChecksNumber = 0

// KeepBranchChecks is KeepChecks for a repository's default branch. The basis
// is the head commit of its row and a signature of that row.
func (s *Service) KeepBranchChecks(forge Forge, repo string, basis CheckBasis, checks []Check, began time.Time) {
	s.KeepChecks(forge, repo, branchChecksNumber, basis, checks, began)
}

// KeptBranchChecks is KeptChecks for a repository's default branch: the same
// rules decide when the copy is good.
func (s *Service) KeptBranchChecks(forge Forge, repo string, basis CheckBasis) (KeptChecks, bool) {
	return s.KeptChecks(forge, repo, branchChecksNumber, basis)
}

// StartRead delegates to the Aggregator, see Aggregator.StartRead. If none is
// running the read can't be vouched for.
func (s *Service) StartRead(forge Forge, repo string, began time.Time) ReadStart {
	if agg := s.aggregator(); agg != nil {
		return agg.StartRead(forge, repo, began)
	}

	return ReadStart{Began: began}
}

// KeepDetails delegates to the Aggregator, see Aggregator.KeepDetails. A no-op
// if none is running.
func (s *Service) KeepDetails(forge Forge, repo string, number int, start ReadStart, readAt time.Time) {
	if agg := s.aggregator(); agg != nil {
		agg.KeepDetails(forge, repo, number, start, readAt)
	}
}

// CompareThread delegates to the Aggregator, see Aggregator.CompareThread. A
// no-op if none is running.
func (s *Service) CompareThread(forge Forge, repo string, number int, start ReadStart, comments []DetailsComment, truncated bool) {
	if agg := s.aggregator(); agg != nil {
		agg.CompareThread(forge, repo, number, start, comments, truncated)
	}
}

// DetailsCurrent delegates to the Aggregator, see Aggregator.DetailsCurrent.
// False if none is running.
func (s *Service) DetailsCurrent(forge Forge, repo string, number int, readAt time.Time) bool {
	if agg := s.aggregator(); agg != nil {
		return agg.DetailsCurrent(forge, repo, number, readAt)
	}

	return false
}

// HeldRelease delegates to the Aggregator, see Aggregator.HeldRelease. Nothing
// is held if none is running.
func (s *Service) HeldRelease(forge Forge, repo, tag string) (details ReleaseDetails, at time.Time, held, gone bool) {
	if agg := s.aggregator(); agg != nil {
		return agg.HeldRelease(forge, repo, tag)
	}

	return ReleaseDetails{}, time.Time{}, false, false
}

// HeldComments delegates to the Aggregator, see Aggregator.HeldComments. None
// is given if none is running.
func (s *Service) HeldComments(forge Forge, repo string, row ItemKindRow, number int) ([]DetailsComment, bool) {
	if agg := s.aggregator(); agg != nil {
		return agg.HeldComments(forge, repo, row, number)
	}

	return nil, false
}

// HeldItem delegates to the Aggregator, see Aggregator.HeldItem. Nothing is
// held if none is running.
func (s *Service) HeldItem(forge Forge, repo string, row ItemKindRow, number int) (HeldItem, bool) {
	if agg := s.aggregator(); agg != nil {
		return agg.HeldItem(forge, repo, row, number)
	}

	return HeldItem{}, false
}

// KeepMilestoneIssues delegates to the Aggregator, see
// Aggregator.KeepMilestoneIssues. A no-op if none is running.
func (s *Service) KeepMilestoneIssues(forge Forge, repo, page string, start ReadStart, readAt time.Time) {
	if agg := s.aggregator(); agg != nil {
		agg.KeepMilestoneIssues(forge, repo, page, start, readAt)
	}
}

// MilestoneIssuesCurrent delegates to the Aggregator, see
// Aggregator.MilestoneIssuesCurrent. False if none is running.
func (s *Service) MilestoneIssuesCurrent(forge Forge, repo, page string, readAt time.Time) bool {
	if agg := s.aggregator(); agg != nil {
		return agg.MilestoneIssuesCurrent(forge, repo, page, readAt)
	}

	return false
}

// RecordDetailsDoubt delegates to the Aggregator, see
// Aggregator.RecordDetailsDoubt. A no-op if none is running.
func (s *Service) RecordDetailsDoubt(forge Forge, repo string) {
	if agg := s.aggregator(); agg != nil {
		agg.RecordDetailsDoubt(forge, repo)
	}
}

// StartRunRead delegates to the Aggregator, see Aggregator.StartRunRead.
func (s *Service) StartRunRead(forge Forge, repo string, began time.Time) ReadStart {
	if agg := s.aggregator(); agg != nil {
		return agg.StartRunRead(forge, repo, began)
	}

	return ReadStart{Began: began}
}

// KeepScheduleHistory delegates to the Aggregator, see
// Aggregator.KeepScheduleHistory. A no-op if none is running.
func (s *Service) KeepScheduleHistory(forge Forge, repo, workflow string, start ReadStart, history ScheduleHistory) {
	if agg := s.aggregator(); agg != nil {
		agg.KeepScheduleHistory(forge, repo, workflow, start, history)
	}
}

// KeptScheduleHistory delegates to the Aggregator, see
// Aggregator.KeptScheduleHistory.
func (s *Service) KeptScheduleHistory(forge Forge, repo, workflow string) (ScheduleHistory, bool) {
	if agg := s.aggregator(); agg != nil {
		return agg.KeptScheduleHistory(forge, repo, workflow)
	}

	return ScheduleHistory{}, false
}

// RecordWorkflowRun records a delivery's word of a workflow run. Nil records
// nothing, as does no running Aggregator.
func (s *Service) RecordWorkflowRun(seen *WorkflowRunSeen) {
	if agg := s.aggregator(); agg != nil && seen != nil {
		agg.RecordWorkflowRun(seen.Forge, seen.Repo, seen.Workflow)
	}
}

// RecordCommitDelivery delegates to the Aggregator — see
// Aggregator.RecordCommitDelivery. A no-op if none is running.
func (s *Service) RecordCommitDelivery(forge Forge, repo, sha string) {
	if agg := s.aggregator(); agg != nil {
		agg.RecordCommitDelivery(forge, repo, sha)
	}
}
