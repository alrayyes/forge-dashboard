package dashboard_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
)

func gh(repo string, n int) dashboard.Reference {
	return dashboard.Reference{Forge: dashboard.ForgeGitHub, Repo: repo, Number: n}
}

// resolveOne answers one reference over a board that follows o/r with open
// pull request 1 and open issue 2.
func resolveOne(ref dashboard.Reference, closed []dashboard.ClosedIssue, kept func(dashboard.Reference) dashboard.ReferenceState) dashboard.ReferenceState {
	snap := dashboard.Snapshot{
		Repos:        []dashboard.Repo{{Forge: dashboard.ForgeGitHub, FullName: "o/r"}},
		PullRequests: []dashboard.PullRequest{{Forge: dashboard.ForgeGitHub, Repo: "o/r", Number: 1}},
		Issues:       []dashboard.Issue{{Forge: dashboard.ForgeGitHub, Repo: "o/r", Number: 2}},
	}
	if kept == nil {
		kept = func(dashboard.Reference) dashboard.ReferenceState { return dashboard.ReferenceUnknown }
	}

	return dashboard.ResolveReferenceStates([]dashboard.Reference{ref}, snap, closed, kept)[0].State
}

func keptAs(s dashboard.ReferenceState) func(dashboard.Reference) dashboard.ReferenceState {
	return func(dashboard.Reference) dashboard.ReferenceState { return s }
}

func TestResolveReferenceStates_AnOpenPullRequestIsOpen(t *testing.T) {
	t.Parallel()

	assert.Equal(t, dashboard.ReferenceOpen, resolveOne(gh("o/r", 1), nil, nil))
}

func TestResolveReferenceStates_AnOpenRowBeatsTheLedger(t *testing.T) {
	t.Parallel()

	// Reopened since it closed: the board's open row is the newer word.
	closed := []dashboard.ClosedIssue{{Forge: dashboard.ForgeGitHub, Repo: "o/r", Number: 2}}

	assert.Equal(t, dashboard.ReferenceOpen, resolveOne(gh("o/r", 2), closed, nil))
}

func TestResolveReferenceStates_AKeptReadBeatsTheLedger(t *testing.T) {
	t.Parallel()

	closed := []dashboard.ClosedIssue{{Forge: dashboard.ForgeGitHub, Repo: "o/r", Number: 3}}

	assert.Equal(t, dashboard.ReferenceMerged, resolveOne(gh("o/r", 3), closed, keptAs(dashboard.ReferenceMerged)))
}

func TestResolveReferenceStates_TheLedgerAnswersWhenNothingElseDoes(t *testing.T) {
	t.Parallel()

	closed := []dashboard.ClosedIssue{{Forge: dashboard.ForgeGitHub, Repo: "o/r", Number: 3}}

	assert.Equal(t, dashboard.ReferenceClosed, resolveOne(gh("o/r", 3), closed, nil))
}

func TestResolveReferenceStates_ASilentItemIsUnknown(t *testing.T) {
	t.Parallel()

	assert.Equal(t, dashboard.ReferenceUnknown, resolveOne(gh("o/r", 6), nil, nil))
}

func TestResolveReferenceStates_AnUnfollowedRepoIsUnknownWhateverIsKept(t *testing.T) {
	t.Parallel()

	closed := []dashboard.ClosedIssue{{Forge: dashboard.ForgeGitHub, Repo: "gone/r", Number: 3}}

	assert.Equal(t, dashboard.ReferenceUnknown, resolveOne(gh("gone/r", 3), closed, keptAs(dashboard.ReferenceMerged)))
}

func TestResolveReferenceStates_AnswersNameWhatWasAskedInTheOrderAsked(t *testing.T) {
	t.Parallel()

	asked := []dashboard.Reference{gh("o/r", 2), gh("o/r", 1), gh("o/r", 2)}

	got := dashboard.ResolveReferenceStates(asked, dashboard.Snapshot{}, nil, keptAs(dashboard.ReferenceUnknown))

	refs := make([]dashboard.Reference, len(got))
	for i, g := range got {
		refs[i] = g.Reference
	}
	assert.Equal(t, asked, refs)
}
