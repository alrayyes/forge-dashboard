package dashboard_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// What a pull request says about automatic branch updates: the effective
// choice, where it comes from, and why a switch would do nothing.

func TestPullRequestAutoUpdate_FollowsTheRepoWithoutAChoice(t *testing.T) {
	t.Parallel()
	pr := dashboard.PullRequest{Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a", Number: 1}

	on := dashboard.PullRequestAutoUpdate(pr, true, nil)
	off := dashboard.PullRequestAutoUpdate(pr, false, nil)

	assert.Equal(t, dashboard.AutoUpdate{Enabled: true, Source: dashboard.AutoUpdateFromRepo}, on)
	assert.Equal(t, dashboard.AutoUpdate{Enabled: false, Source: dashboard.AutoUpdateFromRepo}, off)
}

func TestPullRequestAutoUpdate_ItsOwnChoiceWinsBothWays(t *testing.T) {
	t.Parallel()
	pr := dashboard.PullRequest{Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a", Number: 1}

	optedOut := dashboard.PullRequestAutoUpdate(pr, true, new(false))
	optedIn := dashboard.PullRequestAutoUpdate(pr, false, new(true))

	assert.Equal(t, dashboard.AutoUpdate{Enabled: false, Source: dashboard.AutoUpdateFromPullRequest}, optedOut)
	assert.Equal(t, dashboard.AutoUpdate{Enabled: true, Source: dashboard.AutoUpdateFromPullRequest}, optedIn)
}

func TestPullRequestAutoUpdate_ChoiceThatNowEqualsTheRepo_ReadsAsTheRepo(t *testing.T) {
	t.Parallel()
	pr := dashboard.PullRequest{Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a", Number: 1}

	optedInThenRepoSwitchedOn := dashboard.PullRequestAutoUpdate(pr, true, new(true))
	optedOutThenRepoSwitchedOff := dashboard.PullRequestAutoUpdate(pr, false, new(false))

	assert.Equal(t, dashboard.AutoUpdate{Enabled: true, Source: dashboard.AutoUpdateFromRepo}, optedInThenRepoSwitchedOn)
	assert.Equal(t, dashboard.AutoUpdate{Enabled: false, Source: dashboard.AutoUpdateFromRepo}, optedOutThenRepoSwitchedOff)
}

func TestPullRequestAutoUpdate_ADraftIsNeverUpdated_AndSaysWhy(t *testing.T) {
	t.Parallel()
	pr := dashboard.PullRequest{Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a", Number: 1, Draft: true}

	got := dashboard.PullRequestAutoUpdate(pr, true, new(true))

	assert.False(t, got.Enabled)
	require.NotNil(t, got.Unavailable)
	assert.Equal(t, dashboard.AutoUpdateDraft, got.Unavailable.Code)
	assert.NotEmpty(t, got.Unavailable.Reason)
}

func releasePR() dashboard.PullRequest {
	return dashboard.PullRequest{Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a", Number: 1, Labels: []dashboard.Label{{Name: "autorelease: pending"}}}
}

// A release pull request is kept up to date only when its own switch says so,
// never because its repo is on: release-please rewrites its branch with every
// release (#5433).
func TestPullRequestAutoUpdate_AReleasePullRequestDoesNotFollowTheRepo(t *testing.T) {
	t.Parallel()

	got := dashboard.PullRequestAutoUpdate(releasePR(), true, nil)

	assert.False(t, got.Enabled)
	assert.Nil(t, got.Unavailable, "the switch works, so there is nothing to explain")
}

func TestPullRequestAutoUpdate_AReleasePullRequestCanOptIn(t *testing.T) {
	t.Parallel()

	got := dashboard.PullRequestAutoUpdate(releasePR(), true, new(true))

	assert.Equal(t, dashboard.AutoUpdate{Enabled: true, Source: dashboard.AutoUpdateFromPullRequest}, got)
}

func TestPullRequestAutoUpdate_ADraftReleasePullRequestIsNeverUpdated(t *testing.T) {
	t.Parallel()
	pr := releasePR()
	pr.Draft = true

	got := dashboard.PullRequestAutoUpdate(pr, false, new(true))

	assert.False(t, got.Enabled)
}

func TestPullRequestAutoUpdate_AnOrdinaryPullRequestHasNoUnavailableReason(t *testing.T) {
	t.Parallel()
	pr := dashboard.PullRequest{Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a", Number: 1}

	got := dashboard.PullRequestAutoUpdate(pr, true, nil)

	assert.Nil(t, got.Unavailable)
}

// behindUnderAutoMerge is a pull request auto-merge is waiting on only because
// its branch has to be current first.
func behindUnderAutoMerge() dashboard.PullRequest {
	return dashboard.PullRequest{
		Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a", Number: 1,
		Behind: true, BaseRequiresUpToDate: new(true), AutoMergeEnabled: new(true),
	}
}

func TestPullRequestAutoUpdate_AutoMergeHeldByABehindBranchTurnsItOn(t *testing.T) {
	t.Parallel()

	got := dashboard.PullRequestAutoUpdate(behindUnderAutoMerge(), false, nil)

	assert.Equal(t, dashboard.AutoUpdate{Enabled: true, Source: dashboard.AutoUpdateFromAutoMerge}, got)
}

func TestPullRequestAutoUpdate_TurnedOffForThePullRequestBeatsAutoMerge(t *testing.T) {
	t.Parallel()

	got := dashboard.PullRequestAutoUpdate(behindUnderAutoMerge(), false, new(false))

	assert.Equal(t, dashboard.AutoUpdate{Enabled: false, Source: dashboard.AutoUpdateFromPullRequest}, got)
}

func TestPullRequestAutoUpdate_AutoMergeLeavesAloneWhatABehindBranchDoesNotHold(t *testing.T) {
	t.Parallel()

	cases := map[string]func(pr *dashboard.PullRequest){
		"auto-merge off":           func(pr *dashboard.PullRequest) { pr.AutoMergeEnabled = new(false) },
		"base does not require it": func(pr *dashboard.PullRequest) { pr.BaseRequiresUpToDate = new(false) },
		"base rule unknown":        func(pr *dashboard.PullRequest) { pr.BaseRequiresUpToDate = nil },
		"conflicting":              func(pr *dashboard.PullRequest) { pr.MergeStatus = dashboard.MergeConflicting },
		"draft":                    func(pr *dashboard.PullRequest) { pr.Draft = true },
		"release":                  func(pr *dashboard.PullRequest) { pr.Labels = releasePR().Labels },
	}
	for name, change := range cases {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			pr := behindUnderAutoMerge()
			change(&pr)

			got := dashboard.PullRequestAutoUpdate(pr, false, nil)

			assert.False(t, got.Enabled)
		})
	}
}

func TestPullRequestAutoUpdate_CarriesTheLastFailureWhileOn(t *testing.T) {
	t.Parallel()
	pr := behindUnderAutoMerge()
	pr.AutoUpdateFailure = &dashboard.AutoUpdateFailure{Code: dashboard.ForgeErrorConflict}

	got := dashboard.PullRequestAutoUpdate(pr, false, nil)

	assert.Equal(t, pr.AutoUpdateFailure, got.Failure)
}

// Nothing is going to retry a pull request switched off, so the old failure
// says nothing about it.
func TestPullRequestAutoUpdate_DropsTheFailureWhenOff(t *testing.T) {
	t.Parallel()
	pr := behindUnderAutoMerge()
	pr.AutoUpdateFailure = &dashboard.AutoUpdateFailure{Code: dashboard.ForgeErrorConflict}

	got := dashboard.PullRequestAutoUpdate(pr, false, new(false))

	assert.Nil(t, got.Failure)
}
