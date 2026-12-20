package api

import (
	"bytes"
	"encoding/json"
	"fmt"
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
		NavCounts: r.NavCounts, CountsByKind: r.CountsByKind, Repos: r.Repos, WebhookOriginProblem: r.WebhookOriginProblem,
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
	var events []streamEvent
	now := make(map[string]sentSubject)
	add := func(id, full subjectEvent, data any) {
		raw, _ := json.Marshal(data)
		key := fmt.Sprintf("%s|%s|%s|%s|%d", id.Kind, id.Forge, id.Repo, id.Branch, numberOf(id))
		now[key] = sentSubject{id: id, raw: raw}
		if f.primed && !bytes.Equal(f.known[key].raw, raw) {
			events = append(events, subjectMessage(full))
		}
	}

	for i := range r.PullRequests {
		v := &r.PullRequests[i]
		id := subjectEvent{Kind: "pullRequest", Forge: v.Forge, Repo: v.Repo, Number: &v.Number}
		full := id
		full.PullRequest = v
		add(id, full, v)
	}
	for i := range r.Issues {
		v := &r.Issues[i]
		id := subjectEvent{Kind: "issue", Forge: v.Forge, Repo: v.Repo, Number: &v.Number}
		full := id
		full.Issue = v
		add(id, full, v)
	}
	for i := range r.MainBranches.Branches {
		v := &r.MainBranches.Branches[i]
		id := subjectEvent{Kind: "mainBranch", Forge: v.Forge, Repo: v.FullName, Branch: v.Branch}
		full := id
		full.MainBranch = v
		add(id, full, v)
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

	events = f.boardEvent(r, events)
	f.primed = true

	return events
}

// boardEvent appends a board event when the subject-less facts differ from the
// last ones sent.
func (f *subjectFeed) boardEvent(r dashboardResponse, events []streamEvent) []streamEvent {
	board, _ := json.Marshal(boardOf(r.withoutTimestamp()))
	if f.primed && !bytes.Equal(f.board, board) {
		data, _ := json.Marshal(boardOf(r))
		events = append(events, streamEvent{name: "board", data: data})
	}
	f.board = board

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
