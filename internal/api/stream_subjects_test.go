package api

import (
	"context"
	"encoding/json"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func prView(number int, title string) pullRequestView {
	return pullRequestView{Forge: dashboard.ForgeGitHub, Repo: "o/r", Number: number, Title: title}
}

func issueRow(number int, title string) issueView {
	return issueView{Forge: dashboard.ForgeGitHub, Repo: "o/r", Number: number, Title: title}
}

func branchRow(branch string, status dashboard.MainBranchStatus) dashboard.MainBranch {
	return dashboard.MainBranch{Forge: dashboard.ForgeGitHub, FullName: "o/r", Branch: branch, Status: status}
}

func respWith(prs []pullRequestView, issues []issueView, branches ...dashboard.MainBranch) dashboardResponse {
	return dashboardResponse{PullRequests: prs, Issues: issues, MainBranches: mainBranchesResponse{Branches: branches}}
}

func decode(t *testing.T, e streamEvent) subjectEvent {
	t.Helper()
	require.Equal(t, "subject", e.name)
	var s subjectEvent
	require.NoError(t, json.Unmarshal(e.data, &s))

	return s
}

// snapshotAt is a snapshot whose only pull request carries title, made at day.
func snapshotAt(day int, title string) dashboard.Snapshot {
	return dashboard.Snapshot{
		GeneratedAt:  time.Date(2026, 1, day, 0, 0, 0, 0, time.UTC),
		PullRequests: []dashboard.PullRequest{{Forge: dashboard.ForgeGitHub, Repo: "o/r", Number: 1, Title: title}},
	}
}

func renderTitles(snap dashboard.Snapshot) *renderedBoard {
	r := respWith([]pullRequestView{prView(1, snap.PullRequests[0].Title)}, nil)
	r.GeneratedAt = snap.GeneratedAt

	return newRenderedBoard(r)
}

func streamed(t *testing.T, initial dashboard.Snapshot, queued ...dashboard.Snapshot) string {
	t.Helper()
	ch := make(chan dashboard.Snapshot, len(queued))
	for _, s := range queued {
		ch <- s
	}
	close(ch)
	rec := httptest.NewRecorder()
	streamSnapshots(context.Background(), nil, rec, rec, initial, ch, renderTitles, nil, nil)

	return rec.Body.String()
}

func TestStreamSnapshots_ASnapshotOlderThanTheInitialOneIsDropped(t *testing.T) {
	t.Parallel()

	// The snapshot was queued on the channel before the initial one was read,
	// so it arrives after a newer one and would revert the subject.
	body := streamed(t, snapshotAt(2, "new"), snapshotAt(1, "old"))

	assert.NotContains(t, body, "event: subject")
	assert.NotContains(t, body, `"old"`)
}

func TestStreamSnapshots_ASnapshotOlderThanTheLastOneWrittenIsDropped(t *testing.T) {
	t.Parallel()

	body := streamed(t, snapshotAt(1, "a"), snapshotAt(3, "c"), snapshotAt(2, "b"))

	assert.NotContains(t, body, `"title":"b"`)
}

func TestStreamSnapshots_ADroppedSnapshotDoesNotEndTheStream(t *testing.T) {
	t.Parallel()

	body := streamed(t, snapshotAt(2, "b"), snapshotAt(1, "a"), snapshotAt(3, "c"))

	assert.Contains(t, body, `"title":"c"`)
}

func TestStreamSnapshots_ARepublishedSnapshotStillSendsItsChange(t *testing.T) {
	t.Parallel()

	// Same time: Republish sends the current snapshot again for a change that
	// sits beside it, so an equal time is not stale.
	body := streamed(t, snapshotAt(2, "before"), snapshotAt(2, "after"))

	assert.Contains(t, body, `"title":"after"`)
}

func TestStreamSnapshots_OnlyTheFirstSnapshotIsWrittenWhole(t *testing.T) {
	t.Parallel()

	body := streamed(t, snapshotAt(1, "a"), snapshotAt(2, "b"))

	assert.Equal(t, 1, strings.Count(body, "data: {\"generatedAt\""), "a later change is named, never the whole snapshot")
}

func TestStreamSnapshots_ANewerSnapshotStillSendsItsChange(t *testing.T) {
	t.Parallel()

	body := streamed(t, snapshotAt(1, "old"), snapshotAt(2, "new"))

	assert.Contains(t, body, "event: subject")
}

func TestSubjectFeed_RemovedMainBranchKeepsItsBranch(t *testing.T) {
	t.Parallel()

	var f subjectFeed
	f.next(respWith(nil, nil, branchRow("main", "passing"), branchRow("release", "passing")))

	events := f.next(respWith(nil, nil, branchRow("main", "passing")))

	require.Len(t, events, 1)
	s := decode(t, events[0])
	assert.True(t, s.Removed)
	assert.Equal(t, "mainBranch", s.Kind)
	assert.Equal(t, "release", s.Branch)
}

func TestSubjectFeed_FirstResponseOnlySetsTheBaseline(t *testing.T) {
	t.Parallel()

	var f subjectFeed

	assert.Empty(t, f.next(respWith([]pullRequestView{prView(1, "a")}, nil)))
	assert.Empty(t, f.next(respWith([]pullRequestView{prView(1, "a")}, nil)), "nothing changed")
}

func TestSubjectFeed_OneMessagePerChangedSubject(t *testing.T) {
	t.Parallel()

	var f subjectFeed
	f.next(respWith([]pullRequestView{prView(1, "a"), prView(2, "b"), prView(3, "c")}, []issueView{issueRow(9, "i")}, branchRow("main", "passing")))

	events := f.next(respWith([]pullRequestView{prView(1, "a2"), prView(2, "b"), prView(3, "c3")}, []issueView{issueRow(9, "i2")}, branchRow("main", "failing")))

	require.Len(t, events, 4)
	got := map[string]subjectEvent{}
	for _, e := range events {
		s := decode(t, e)
		got[s.Kind+"/"+s.Repo] = s
		if s.Number != nil {
			got[s.Kind+"/"+strconv.Itoa(*s.Number)] = s
		}
	}
	require.NotNil(t, got["pullRequest/1"].PullRequest)
	assert.Equal(t, "a2", got["pullRequest/1"].PullRequest.Title)
	require.NotNil(t, got["pullRequest/3"].PullRequest)
	assert.Nil(t, got["pullRequest/2"].PullRequest, "unchanged subject sends nothing")
	assert.Equal(t, "i2", got["issue/9"].Issue.Title)
	assert.Equal(t, dashboard.MainBranchStatus("failing"), got["mainBranch/o/r"].MainBranch.Status)
	assert.Equal(t, "main", got["mainBranch/o/r"].Branch)
}

func TestSubjectFeed_RemovedAndReturningSubjects(t *testing.T) {
	t.Parallel()

	var f subjectFeed
	f.next(respWith([]pullRequestView{prView(1, "a")}, []issueView{issueRow(2, "i")}, branchRow("main", "passing")))

	events := f.next(respWith(nil, nil))
	require.Len(t, events, 3)
	for _, e := range events {
		s := decode(t, e)
		assert.True(t, s.Removed)
		assert.Nil(t, s.PullRequest)
		assert.Nil(t, s.Issue)
		assert.Nil(t, s.MainBranch)
		assert.Equal(t, "o/r", s.Repo)
	}

	back := f.next(respWith([]pullRequestView{prView(1, "a")}, nil))
	require.Len(t, back, 1)
	s := decode(t, back[0])
	assert.False(t, s.Removed)
	require.NotNil(t, s.PullRequest)
}

func TestSubjectFeed_ASkippedSnapshotLosesNoChange(t *testing.T) {
	t.Parallel()

	var f subjectFeed
	f.next(respWith([]pullRequestView{prView(1, "a"), prView(2, "b")}, nil))
	// The subscriber's channel replaced the middle snapshot, so only the last
	// one is seen; the diff against what was sent still carries both changes.
	events := f.next(respWith([]pullRequestView{prView(1, "a3")}, nil))

	require.Len(t, events, 2)
}

func TestSubjectFeed_BoardFactsSentOnlyWhenTheyChange(t *testing.T) {
	t.Parallel()

	var f subjectFeed
	base := respWith(nil, nil)
	f.next(base)

	same := base
	same.GeneratedAt = same.GeneratedAt.AddDate(0, 0, 1)
	assert.Empty(t, f.next(same), "a new timestamp alone is not a change")

	changed := same
	changed.HiddenDrafts = 2
	changed.NavCounts = navCounts{}
	events := f.next(changed)
	require.Len(t, events, 1)
	assert.Equal(t, "board", events[0].name)
	var b map[string]any
	require.NoError(t, json.Unmarshal(events[0].data, &b))
	assert.InDelta(t, 2, b["hiddenDrafts"], 0)
	assert.NotContains(t, b, "pullRequests")
	assert.Contains(t, b, "countsByKind")
	assert.Contains(t, b, "hiddenDraftsByKind")
}

func TestSubjectFeed_NeedsYouOnceTheRepositoriesArrive(t *testing.T) {
	t.Parallel()

	// After a restart the first snapshot can come before any repository, so a
	// client that asked then was told of nothing.
	var f subjectFeed
	assert.False(t, f.needsYou(0, false))
	f.primed = true
	assert.False(t, f.needsYou(0, false))
	assert.True(t, f.needsYou(0, true))
	assert.False(t, f.needsYou(0, true))
	assert.False(t, f.needsYou(0, false))
	assert.False(t, f.needsYou(0, true))
}

// A hide is not news of a failure: the row's own subject event carries it.
func TestDigestOf_AHiddenScheduledFailureIsTheSameFailure(t *testing.T) {
	t.Parallel()

	of := func(hiding dashboard.Hiding) string {
		var r dashboardResponse
		r.MainBranches.Branches = []dashboard.MainBranch{{
			Forge: dashboard.ForgeGitHub, FullName: "o/r",
			ScheduledFailures: []dashboard.ScheduledFailure{{Workflow: "nightly.yml", Hiding: hiding}},
		}}

		return digestOf(r).scheduled
	}

	assert.Equal(t, of(dashboard.Hiding{HideID: "nightly.yml@1"}), of(dashboard.Hiding{HideID: "nightly.yml@1", Hidden: true}))
	assert.NotEqual(t, of(dashboard.Hiding{HideID: "nightly.yml@1"}), of(dashboard.Hiding{HideID: "nightly.yml@2"}))
}

func TestDigestOf_AnInactiveScheduleIsNewsAndItsHideIsNot(t *testing.T) {
	t.Parallel()

	of := func(hidings ...dashboard.Hiding) string {
		row := dashboard.MainBranch{Forge: dashboard.ForgeGitHub, FullName: "o/r"}
		for _, h := range hidings {
			row.InactiveSchedules = append(row.InactiveSchedules, dashboard.InactiveSchedule{Workflow: "nightly.yml", Hiding: h})
		}
		var r dashboardResponse
		r.MainBranches.Branches = []dashboard.MainBranch{row}

		return digestOf(r).scheduled
	}

	assert.NotEqual(t, of(), of(dashboard.Hiding{HideID: "nightly.yml@0"}))
	assert.Equal(t, of(dashboard.Hiding{HideID: "nightly.yml@0"}), of(dashboard.Hiding{HideID: "nightly.yml@0", Hidden: true}))
}

func TestDigestOf_AMissedRunWithAnotherLastRunIsNews(t *testing.T) {
	t.Parallel()

	of := func(url *string) string {
		var r dashboardResponse
		r.MainBranches.Branches = []dashboard.MainBranch{{
			Forge: dashboard.ForgeGitHub, FullName: "o/r",
			MissedSchedules: []dashboard.MissedScheduledRun{{Workflow: "nightly.yml", LastRunURL: url}},
		}}

		return digestOf(r).scheduled
	}
	first, second := "https://forge.invalid/runs/1", "https://forge.invalid/runs/2"

	assert.NotEqual(t, of(&first), of(&second))
	assert.NotEqual(t, of(nil), of(&first))
}

func TestDigestOf_AMissedRunWithARunByHandIsNews(t *testing.T) {
	t.Parallel()

	of := func(run *dashboard.ScheduledLastRun) string {
		var r dashboardResponse
		r.MainBranches.Branches = []dashboard.MainBranch{{
			Forge: dashboard.ForgeGitHub, FullName: "o/r",
			MissedSchedules: []dashboard.MissedScheduledRun{{Workflow: "nightly.yml", LastRunByHand: run}},
		}}

		return digestOf(r).scheduled
	}
	queued := &dashboard.ScheduledLastRun{ID: 9, Status: dashboard.ScheduleRunQueued}

	assert.NotEqual(t, of(nil), of(queued))
	assert.NotEqual(t, of(queued), of(&dashboard.ScheduledLastRun{ID: 9, Status: dashboard.ScheduleRunSuccess}))
	assert.NotEqual(t, of(queued), of(&dashboard.ScheduledLastRun{ID: 10, Status: dashboard.ScheduleRunQueued}))
}

func TestSubjectFeed_NeedsNothingWhenTheFirstSnapshotHasRepositories(t *testing.T) {
	t.Parallel()

	var f subjectFeed
	assert.False(t, f.needsYou(0, true))
	f.primed = true
	assert.False(t, f.needsYou(0, true))
	assert.True(t, f.needsYou(1, true))
}
