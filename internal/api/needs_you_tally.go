package api

import (
	"context"
	"log/slog"
	"net/http"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/settings"
)

const (
	// needsReadEvery is how long one read of the Needs you lists answers for.
	// Each list keeps its own cache, so a read here is mostly served from it.
	needsReadEvery = 5 * time.Minute
	// needsRetryAfter is the wait after a read that failed or never finished,
	// so a failing forge doesn't start a read on every snapshot render.
	needsRetryAfter = 30 * time.Second
	// needsReadBudget bounds one background read of every list.
	needsReadBudget = 2 * time.Minute
)

// needsList names one source of Needs you lines, as the response reports the
// ones that could not be read. Matches components.schemas.NeedsYouList.
type needsList string

const (
	listLeakedSecrets  needsList = "leaked-secrets"
	listReports        needsList = "vulnerability-reports"
	listOfflineRunners needsList = "offline-runners"
	listAccessChanges  needsList = "access-changes"
	listPushMirrors    needsList = "push-mirrors"
	listNotifications  needsList = "forge-notifications"
	listMainBranches   needsList = "main-branches"
	listAccessTokens   needsList = "access-tokens"
)

var (
	// needsListOrder is the order unread lists are named in.
	needsListOrder = []needsList{
		listLeakedSecrets, listReports, listOfflineRunners, listAccessChanges,
		listPushMirrors, listNotifications, listMainBranches, listAccessTokens,
	}
	// readNeedsLists are the lists read from a forge and kept here. The rest
	// are counted from what is stored or in the snapshot.
	readNeedsLists = []needsList{listLeakedSecrets, listReports, listOfflineRunners, listPushMirrors, listNotifications, listAccessTokens}
	// forgeNeedsLists are the lists a forge that wasn't fully read leaves short.
	forgeNeedsLists = map[dashboard.Forge][]needsList{
		dashboard.ForgeGitHub:  {listLeakedSecrets, listReports, listOfflineRunners, listMainBranches},
		dashboard.ForgeForgejo: {listOfflineRunners, listPushMirrors, listNotifications, listMainBranches},
	}
)

// needsYouCount is how much needs the account. Matches
// components.schemas.NeedsYouCount.
type needsYouCount struct {
	// Total is the open lines, hidden ones left out.
	Total int `json:"total"`
	// Urgent is the open lines that report something broken or exposed, the
	// kinds warnsOnly leaves out.
	Urgent int `json:"urgent"`
	// Unread names the lists that could not be read in full.
	Unread []needsList `json:"unread"`
}

// warnsOnly says a line of kind reports nothing broken or exposed. It counts in
// the total and not as urgent, and the Needs you page draws the same kinds
// amber.
func warnsOnly(kind settings.HiddenKind) bool {
	switch kind {
	case settings.HiddenApproval, settings.HiddenInactiveSchedule, settings.HiddenMissedSchedule,
		settings.HiddenNotification, settings.HiddenExpiringToken:
		return true
	default:
		return false
	}
}

// add counts n open lines of kind.
func (c *needsYouCount) add(kind settings.HiddenKind, n int) {
	c.Total += n
	if !warnsOnly(kind) {
		c.Urgent += n
	}
}

type needsLines struct {
	items  []settings.HiddenItem
	failed bool
}

// needsTally keeps which lines each forge list last had, so the board can
// count them without waiting on a forge (#8875). Whatever reads a list records
// it here: the list's endpoint, the waiting watch and the background read a
// render starts when the last one is out of date. It holds only what names a
// line, never a title. The zero value is ready to use.
type needsTally struct {
	mu    sync.Mutex
	lists map[needsList]needsLines
	// access names the access changes of the last good read of the store.
	access   []string
	revision uint64
	repos    int
	readAt   time.Time
	reading  bool
	now      func() time.Time
}

func (n *needsTally) clock() time.Time {
	if n.now != nil {
		return n.now()
	}

	return time.Now()
}

// unlessUnread is nil where a failed read answered no repository and left
// nothing to show, so record keeps the last lines.
func unlessUnread(items []settings.HiddenItem, answered []string, failed bool) []settings.HiddenItem {
	if failed && len(answered) == 0 && len(items) == 0 {
		return nil
	}

	return items
}

// record stores one read of list and says whether anything changed. A read
// that nothing answered, which passes nil items, keeps the lines of the one
// before. One that only some repositories failed holds what the list shows,
// so it replaces them. A nil receiver records nothing.
func (n *needsTally) record(list needsList, items []settings.HiddenItem, failed bool) bool {
	if n == nil {
		return false
	}
	n.mu.Lock()
	defer n.mu.Unlock()

	before, known := n.lists[list]
	if failed && items == nil {
		items = before.items
	}
	if n.lists == nil {
		n.lists = map[needsList]needsLines{}
	}
	n.lists[list] = needsLines{items: items, failed: failed}

	return !known || before.failed != failed || !slices.Equal(before.items, items)
}

// complete says whether every list has been read at least once. The caller
// holds n.mu.
func (n *needsTally) complete() bool {
	return len(n.lists) == len(readNeedsLists)
}

// stale says whether a read is due: at once when the secret alerts or the
// followed repositories moved, soon after a failure, else once needsReadEvery
// has passed. The caller holds n.mu.
func (n *needsTally) stale(revision uint64, repos int) bool {
	if n.revision != revision || n.repos != repos {
		return true
	}
	wait := needsReadEvery
	if !n.complete() {
		wait = needsRetryAfter
	}
	for _, l := range n.lists {
		if l.failed {
			wait = needsRetryAfter
		}
	}

	return n.clock().Sub(n.readAt) >= wait
}

// refresh starts a background read when the lists may be out of date. It does
// nothing while a forge is still being read for the first time, when every
// list would come back empty.
func (n *needsTally) refresh(deps Deps, snap dashboard.Snapshot) {
	if n == nil || deps.Service == nil || starting(snap) {
		return
	}
	n.mu.Lock()
	defer n.mu.Unlock()
	if n.reading || !n.stale(snap.SecretAlertsRevision, len(snap.Repos)) {
		return
	}
	n.reading = true
	go n.readInBackground(deps)
}

func starting(snap dashboard.Snapshot) bool {
	return slices.ContainsFunc(snap.Forges, func(h dashboard.ForgeHealth) bool { return h.Starting })
}

// readInBackground reads until the secret alerts stop moving under it.
func (n *needsTally) readInBackground(deps Deps) {
	base := deps.AppContext
	if base == nil {
		base = context.Background()
	}
	ctx, cancel := context.WithTimeout(base, needsReadBudget)
	defer cancel()

	for {
		snap := deps.Service.Get()
		n.readLists(ctx, deps)

		n.mu.Lock()
		n.revision, n.repos, n.readAt = snap.SecretAlertsRevision, len(snap.Repos), n.clock()
		again := ctx.Err() == nil && deps.Service.Get().SecretAlertsRevision != snap.SecretAlertsRevision
		if !again {
			n.reading = false
		}
		n.mu.Unlock()

		if !again {
			return
		}
	}
}

// readLists reads every kept list. Each read records itself and republishes
// the board when it changed something.
func (n *needsTally) readLists(ctx context.Context, deps Deps) {
	var wg sync.WaitGroup
	wg.Go(func() { _, _, _ = readFollowedSecretAlerts(ctx, deps) })
	wg.Go(func() { _, _, _ = readFollowedReports(ctx, deps) })
	wg.Go(func() { _, _, _ = readOfflineRunners(ctx, deps) })
	wg.Go(func() { _, _, _ = readFollowedPushMirrors(ctx, deps, deps.mirrorReads) })
	wg.Go(func() { _, _ = readForgeNotifications(ctx, deps) })
	wg.Go(func() { _, _, _ = readExpiringAccessTokens(ctx, deps) })
	wg.Wait()
}

// noteNeeds records one read of list and republishes the board when it changed
// something. A read the caller gave up on says nothing about the forge.
func noteNeeds(ctx context.Context, deps Deps, list needsList, items []settings.HiddenItem, failed bool) {
	if ctx.Err() != nil {
		return
	}
	if deps.needs.record(list, items, failed) && deps.Service != nil {
		deps.Service.Republish()
	}
}

// hiddenItems names each of items as a line of kind.
func hiddenItems[T any](kind settings.HiddenKind, items []T, of func(T) (dashboard.Forge, string, string)) []settings.HiddenItem {
	out := make([]settings.HiddenItem, 0, len(items))
	for _, item := range items {
		forge, repo, id := of(item)
		out = append(out, settings.HiddenItem{Kind: kind, Forge: string(forge), FullName: repo, ID: id})
	}

	return out
}

// leakedSecrets is how many open leaked secrets were last read, hidden ones
// included (#8321).
func (n *needsTally) leakedSecrets() int {
	if n == nil {
		return 0
	}
	n.mu.Lock()
	defer n.mu.Unlock()

	return len(n.lists[listLeakedSecrets].items)
}

// accessRead is one read of the stored access changes.
type accessRead struct {
	changes []dashboard.AccessChange
	err     error
}

// readAccess reads the stored access changes. A failed read keeps the lines of
// the one before, so it doesn't look like every change went.
func (n *needsTally) readAccess(ctx context.Context, deps Deps) accessRead {
	if n == nil || deps.SettingsStore == nil {
		return accessRead{}
	}
	changes, err := deps.SettingsStore.AccessChanges(ctx)
	if err != nil {
		slog.Warn("could not load access changes", "error", err)

		return accessRead{err: err}
	}
	keys := make([]string, 0, len(changes))
	for _, c := range changes {
		keys = append(keys, lineKey(settings.HiddenAccessChange, string(c.Forge), c.Repo, c.ID))
	}
	n.mu.Lock()
	n.access = keys
	n.mu.Unlock()

	return accessRead{changes: changes}
}

// lines names every line the lists and the access changes last had, hidden
// ones included, so a hide is not news. The order a read answered in doesn't
// count, nor does whether it failed, so reading a list again says nothing
// unless a line came or went.
func (n *needsTally) lines() string {
	if n == nil {
		return ""
	}
	n.mu.Lock()
	defer n.mu.Unlock()
	out := slices.Clone(n.access)
	for _, l := range n.lists {
		for _, item := range l.items {
			out = append(out, lineKey(item.Kind, item.Forge, item.FullName, item.ID))
		}
	}
	slices.Sort(out)

	return strings.Join(out, "\n")
}

func lineKey(kind settings.HiddenKind, forge, repo, id string) string {
	return strings.Join([]string{string(kind), forge, repo, id}, "|")
}

// needsInputs is what the board already holds that the count needs.
type needsInputs struct {
	snap     dashboard.Snapshot
	board    boardSettings
	branches []dashboard.MainBranch
	// scheduledUnread is set when the stored scheduled runs couldn't be read.
	scheduledUnread bool
	access          accessRead
}

// current starts a read of the kept lists where one is due, and counts what
// is known now.
func (n *needsTally) current(ctx context.Context, deps Deps, in needsInputs) *needsYouCount {
	n.refresh(deps, in.snap)
	in.access = n.readAccess(ctx, deps)

	return n.count(in)
}

// count adds up the open lines. It is nil until every list has been read
// once, so nothing still unread looks like nothing to do.
func (n *needsTally) count(in needsInputs) *needsYouCount {
	if n == nil || starting(in.snap) {
		return nil
	}
	unread := map[needsList]bool{listMainBranches: in.scheduledUnread}
	out := &needsYouCount{Unread: []needsList{}}

	if !n.addKept(out, unread, in.board) {
		return nil
	}
	addAccessChanges(out, unread, in.access, in.board)
	addBranchRuns(out, in.branches)
	out.add(settings.HiddenApproval, in.board.approvalLines(in.snap.PullRequests, in.branches))

	markPartlyRead(unread, in.snap)
	for _, list := range needsListOrder {
		if unread[list] {
			out.Unread = append(out.Unread, list)
		}
	}

	return out
}

// addAccessChanges counts the stored access changes into out.
func addAccessChanges(out *needsYouCount, unread map[needsList]bool, read accessRead, board boardSettings) {
	unread[listAccessChanges] = read.err != nil
	for _, c := range read.changes {
		board.needsYouHides.mark(&c.Hiding, settings.HiddenAccessChange, c.Forge, c.Repo)
		if !c.Hidden {
			out.add(settings.HiddenAccessChange, 1)
		}
	}
}

// markPartlyRead marks the lists of a forge the last refresh couldn't read in
// full.
func markPartlyRead(unread map[needsList]bool, snap dashboard.Snapshot) {
	for forge, lists := range forgeNeedsLists {
		if !snap.PartlyRead(forge) {
			continue
		}
		for _, list := range lists {
			unread[list] = true
		}
	}
}

// open reports whether a kept line is one the list still shows.
func (b boardSettings) open(item settings.HiddenItem) bool {
	// A repository ignored since the read shows nothing.
	if b.ignored[settings.WebhookDeliveryKey(item.Forge, item.FullName)].PRs && item.Kind != settings.HiddenNotification {
		return false
	}
	_, hidden := b.needsYouHides[item]

	return !hidden
}

// addKept counts the kept lists into out and marks the failed ones, and says
// whether every list has been read.
func (n *needsTally) addKept(out *needsYouCount, unread map[needsList]bool, board boardSettings) bool {
	n.mu.Lock()
	defer n.mu.Unlock()
	if !n.complete() {
		return false
	}
	for list, lines := range n.lists {
		unread[list] = unread[list] || lines.failed
		for _, item := range lines.items {
			if board.open(item) {
				out.add(item.Kind, 1)
			}
		}
	}

	return true
}

// addBranchRuns counts the failed deployments, the failed and missed scheduled
// runs, and the inactive schedules rows list, hidden ones left out.
func addBranchRuns(out *needsYouCount, rows []dashboard.MainBranch) {
	for _, row := range rows {
		for _, d := range row.Deployments {
			if d.State == dashboard.DeploymentFailed && !d.Hidden {
				out.add(settings.HiddenFailedDeployment, 1)
			}
		}
		for _, f := range row.ScheduledFailures {
			if !f.Hidden {
				out.add(settings.HiddenScheduledFailure, 1)
			}
		}
		out.add(settings.HiddenMissedSchedule, openMissedRuns(row.MissedSchedules))
		out.add(settings.HiddenInactiveSchedule, openInactiveSchedules(row.InactiveSchedules))
	}
}

func openMissedRuns(missed []dashboard.MissedScheduledRun) int {
	open := 0
	for _, m := range missed {
		if !m.Hidden {
			open++
		}
	}

	return open
}

func openInactiveSchedules(inactive []dashboard.InactiveSchedule) int {
	open := 0
	for _, s := range inactive {
		if !s.Hidden {
			open++
		}
	}

	return open
}

// handleNeedsYouRefresh implements POST /api/v1/needs-you/refresh: it reads
// every list from the forges again, past what is kept, before it answers. A
// forge the last refresh couldn't read is refreshed too, within ForceRefresh's
// cooldown.
func handleNeedsYouRefresh(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		ctx, cancel := context.WithTimeout(dashboard.WithFreshAdvisories(r.Context()), needsReadBudget)
		defer cancel()

		deps.RunnerWatch.RetryFailed()
		deps.TokenReads.RetryFailed()
		deps.needs.readLists(ctx, deps)
		// A list counted from the snapshot needs the forge read again.
		if snap := deps.Service.Get(); snap.PartlyRead(dashboard.ForgeGitHub) || snap.PartlyRead(dashboard.ForgeForgejo) {
			deps.Service.ForceRefresh(deps.AppContext)
		}
		deps.Service.Republish()
		w.WriteHeader(http.StatusNoContent)
	}
}
