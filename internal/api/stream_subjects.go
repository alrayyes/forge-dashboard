package api

import (
	"bytes"
	"encoding/json"
	"maps"
	"slices"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// streamEvent is one named server-sent event ready to write.
type streamEvent struct {
	name string
	data []byte
}

// subjectEvent is the data of a `subject` event on the dashboard stream: one
// pull request, issue or main branch as GET /api/v1/dashboard lists it, or the
// news that it left the list. It matches components.schemas.SubjectEvent.
type subjectEvent struct {
	Kind    string          `json:"kind"`
	Forge   dashboard.Forge `json:"forge"`
	Repo    string          `json:"repo"`
	Number  *int            `json:"number,omitempty"`
	Branch  string          `json:"branch,omitempty"`
	Removed bool            `json:"removed"`

	PullRequest *pullRequestView      `json:"pullRequest,omitempty"`
	Issue       *issueView            `json:"issue,omitempty"`
	MainBranch  *dashboard.MainBranch `json:"mainBranch,omitempty"`
}

// boardEvent is the data of a `board` event: everything on the dashboard that
// belongs to no single pull request, issue or main branch. It matches
// components.schemas.BoardFacts.
type boardEvent struct {
	GeneratedAt              time.Time                `json:"generatedAt"`
	Forges                   []dashboard.ForgeHealth  `json:"forges"`
	SharedFailure            *dashboard.SharedFailure `json:"sharedFailure,omitempty"`
	FirstRefreshDone         bool                     `json:"firstRefreshDone"`
	OpenIssueCount           int                      `json:"openIssueCount"`
	SettingsHiddenIssueCount int                      `json:"settingsHiddenIssueCount"`
	HideDependencyDashboard  bool                     `json:"hideDependencyDashboard"`
	IgnoredTitlesSet         bool                     `json:"ignoredTitlesSet"`
	NavCounts                navCounts                `json:"navCounts"`
	CountsByKind             countsByKind             `json:"countsByKind"`
	Repos                    []repoStatus             `json:"repos"`
	RepoDefaults             repoDefaults             `json:"repoDefaults"`
	PageAutoUpdate           pageAutoUpdateState      `json:"pageAutoUpdate"`
	WebhookOriginProblem     string                   `json:"webhookOriginProblem,omitempty"`
	HiddenDrafts             int                      `json:"hiddenDrafts"`
	HiddenDraftsByPage       hiddenDraftCounts        `json:"hiddenDraftsByPage"`
	HiddenDraftsByKind       hiddenDraftsByKind       `json:"hiddenDraftsByKind"`
	HiddenPullRequests       int                      `json:"hiddenPullRequests"`
	AutoMerged               []autoMergedView         `json:"autoMerged"`
	QueuedActions            []dashboard.QueuedAction `json:"queuedActions"`
	ReadIntervalSeconds      int                      `json:"readIntervalSeconds"`
	RecentlyStarted          bool                     `json:"recentlyStarted"`
}

func boardOf(r dashboardResponse) boardEvent {
	return boardEvent{
		GeneratedAt: r.GeneratedAt, Forges: r.Forges, SharedFailure: r.SharedFailure,
		FirstRefreshDone: r.FirstRefreshDone, OpenIssueCount: r.OpenIssueCount,
		SettingsHiddenIssueCount: r.SettingsHiddenIssueCount,
		HideDependencyDashboard:  r.HideDependencyDashboard, IgnoredTitlesSet: r.IgnoredTitlesSet,
		NavCounts: r.NavCounts, CountsByKind: r.CountsByKind, Repos: r.Repos, RepoDefaults: r.RepoDefaults, PageAutoUpdate: r.PageAutoUpdate, WebhookOriginProblem: r.WebhookOriginProblem,
		HiddenDrafts: r.HiddenDrafts, HiddenDraftsByPage: r.HiddenDraftsByPage,
		HiddenDraftsByKind: r.HiddenDraftsByKind,
		HiddenPullRequests: r.HiddenPullRequests, AutoMerged: r.AutoMerged,
		QueuedActions: r.QueuedActions, ReadIntervalSeconds: r.ReadIntervalSeconds,
		RecentlyStarted: r.RecentlyStarted,
	}
}

// subjectFeed turns the whole responses one stream connection renders into
// per-subject events. It remembers what this connection was last told, and
// diffs each new response against that, not against the previous snapshot. A
// subscriber that falls behind has unread snapshots replaced by the newest
// (Aggregator.notify), and the diff still covers every change in between.
// The response is already filtered by the connection's includeDrafts and
// includeHidden, so a subject that stops matching is a removal and one that
// starts matching arrives like a new one.
//
// Not safe for concurrent use: one goroutine owns a connection.
type subjectFeed struct {
	primed bool
	known  map[string]sentSubject
	board  []byte
	newest time.Time
	// secretAlerts is the snapshot's SecretAlertsRevision last written.
	secretAlerts uint64
	// sawGitHub says a snapshot of this connection has held a GitHub
	// repository.
	sawGitHub bool
	// scheduled is the failed scheduled runs of the snapshot last written.
	scheduled string
	// needsLines is the Needs you lines of the snapshot last written.
	needsLines string
	// milestoneList is what the milestones list of the snapshot last written
	// said.
	milestoneList string
}

// milestonesMoved reports whether a connection that has had its first snapshot
// has another milestones list than it did. An empty list is one that couldn't
// be read, which is no change. Like needsYou, it comes before apply.
func (f *subjectFeed) milestonesMoved(list string) bool {
	if list == "" {
		return false
	}
	moved := f.primed && f.milestoneList != "" && f.milestoneList != list
	f.milestoneList = list

	return moved
}

// scheduledMoved reports whether a connection that has had its first snapshot
// lists other failed scheduled runs than it did. Like needsYou, it comes
// before apply, which primes the feed.
func (f *subjectFeed) scheduledMoved(scheduled string) bool {
	moved := f.primed && f.scheduled != scheduled
	f.scheduled = scheduled

	return moved
}

// linesMoved reports whether a connection that has had its first snapshot
// has other Needs you lines than it did. Like needsYou, it comes before apply.
func (f *subjectFeed) linesMoved(lines string) bool {
	moved := f.primed && f.needsLines != lines
	f.needsLines = lines

	return moved
}

// needsYou reports whether a connection that has had its first snapshot is to
// be told to read what needs the user again, because revision moved or the
// first GitHub repositories arrived: a read made before them, as after a
// restart, found nothing to ask about. The event carries no alert: the client
// asks for them, and only a session gets them.
func (f *subjectFeed) needsYou(revision uint64, hasGitHub bool) bool {
	moved := f.primed && (f.secretAlerts != revision || hasGitHub && !f.sawGitHub)
	f.secretAlerts = revision
	f.sawGitHub = f.sawGitHub || hasGitHub

	return moved
}

// stale reports whether a snapshot made at t is older than the newest one this
// connection has been sent, and otherwise makes it the newest.
func (f *subjectFeed) stale(t time.Time) bool {
	if t.Before(f.newest) {
		return true
	}
	f.newest = t

	return false
}

// sentSubject is what a connection last heard about one subject: its identity,
// for a removal message, and its serialised data, for the comparison.
type sentSubject struct {
	id  subjectEvent
	raw []byte
}

// next returns the events that bring a client holding the previous response up
// to r. The first call only records r, which the whole snapshot carries.
func (f *subjectFeed) next(r dashboardResponse) []streamEvent {
	return f.apply(newRenderedBoard(r).digest())
}

// apply is next for a response that other connections read too: the
// serialised subjects and the events are the digest's, not this connection's.
func (f *subjectFeed) apply(d *boardDigest) []streamEvent {
	var events []streamEvent
	now := make(map[string]sentSubject, len(d.subjects))
	for _, s := range d.subjects {
		now[s.key] = sentSubject{id: s.id, raw: s.raw}
		if f.primed && !bytes.Equal(f.known[s.key].raw, s.raw) {
			events = append(events, s.message())
		}
	}
	if f.primed {
		gone := slices.Sorted(maps.Keys(f.known))
		for _, key := range gone {
			if _, ok := now[key]; !ok {
				id := f.known[key].id
				id.Removed = true
				events = append(events, subjectMessage(id))
			}
		}
	}
	f.known = now

	if f.primed && !bytes.Equal(f.board, d.board) {
		events = append(events, d.boardMessage())
	}
	f.board = d.board
	f.primed = true

	return events
}

func numberOf(e subjectEvent) int {
	if e.Number == nil {
		return 0
	}

	return *e.Number
}

// withoutTimestamp is r with the time of the pass cleared, so a refresh that
// changed nothing else is not a board change.
func (r dashboardResponse) withoutTimestamp() dashboardResponse {
	r.GeneratedAt = time.Time{}

	return r
}

func subjectMessage(e subjectEvent) streamEvent {
	data, _ := json.Marshal(e)

	return streamEvent{name: "subject", data: data}
}
