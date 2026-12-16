package dashboard_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
)

func TestResolveReferenceStates(t *testing.T) {
	t.Parallel()

	snap := dashboard.Snapshot{
		Repos:        []dashboard.Repo{{Forge: dashboard.ForgeGitHub, FullName: "o/r"}},
		PullRequests: []dashboard.PullRequest{{Forge: dashboard.ForgeGitHub, Repo: "o/r", Number: 1}},
		Issues:       []dashboard.Issue{{Forge: dashboard.ForgeGitHub, Repo: "o/r", Number: 2}},
	}
	closed := []dashboard.ClosedIssue{
		{Forge: dashboard.ForgeGitHub, Repo: "o/r", Number: 3},
		{Forge: dashboard.ForgeGitHub, Repo: "o/r", Number: 2}, // reopened since: the open row wins
		{Forge: dashboard.ForgeGitHub, Repo: "gone/r", Number: 3},
	}
	kept := func(r dashboard.Reference) dashboard.ReferenceState {
		switch r.Number {
		case 4:
			return dashboard.ReferenceMerged
		case 5:
			return dashboard.ReferenceClosed
		}

		return dashboard.ReferenceUnknown
	}
	gh := func(repo string, n int) dashboard.Reference {
		return dashboard.Reference{Forge: dashboard.ForgeGitHub, Repo: repo, Number: n}
	}

	got := dashboard.ResolveReferenceStates(
		[]dashboard.Reference{gh("o/r", 1), gh("o/r", 2), gh("o/r", 3), gh("o/r", 4), gh("o/r", 5), gh("o/r", 6), gh("gone/r", 3), gh("o/r", 4)},
		snap, closed, kept)

	states := make([]dashboard.ReferenceState, len(got))
	for i, g := range got {
		states[i] = g.State
	}
	assert.Equal(t, []dashboard.ReferenceState{
		dashboard.ReferenceOpen, dashboard.ReferenceOpen, dashboard.ReferenceClosed,
		dashboard.ReferenceMerged, dashboard.ReferenceClosed, dashboard.ReferenceUnknown,
		dashboard.ReferenceUnknown, dashboard.ReferenceMerged,
	}, states, "open rows win, then kept reads, then the closed ledger; an unfollowed repo and a silent one are unknown")
	assert.Equal(t, gh("o/r", 1), got[0].Reference, "each answer names what was asked, in the order asked")
}
