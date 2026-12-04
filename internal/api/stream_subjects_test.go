package api

import (
	"encoding/json"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func prView(number int, title string) pullRequestView {
	return pullRequestView{PullRequest: dashboard.PullRequest{Forge: dashboard.ForgeGitHub, Repo: "o/r", Number: number, Title: title}}
}

func issueRow(number int, title string) issueView {
	return issueView{Issue: dashboard.Issue{Forge: dashboard.ForgeGitHub, Repo: "o/r", Number: number, Title: title}}
}

func branchRow(branch string, status dashboard.MainBranchStatus) dashboard.MainBranch {
	return dashboard.MainBranch{Forge: dashboard.ForgeGitHub, FullName: "o/r", Branch: branch, Status: status}
}

func respWith(prs []pullRequestView, issues []issueView, branches ...dashboard.MainBranch) dashboardResponse {
	return dashboardResponse{PullRequests: prs, Issues: issues, MainBranchPage: mainBranchesResponse{Branches: branches}}
}

func decode(t *testing.T, e streamEvent) subjectEvent {
	t.Helper()
	require.Equal(t, "subject", e.name)
	var s subjectEvent
	require.NoError(t, json.Unmarshal(e.data, &s))

	return s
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
			got[s.Kind+"/"+string(rune('0'+*s.Number))] = s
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
}
