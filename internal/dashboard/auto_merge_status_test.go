package dashboard_test

import (
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestAutoMergeStatusOf(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name      string
		mutate    func(*dashboard.PullRequest)
		wantState dashboard.AutoMergeState
		wantCode  dashboard.ActionCode
	}{
		{"checks pending", func(p *dashboard.PullRequest) { p.CI = dashboard.CIPending }, dashboard.AutoMergeWaiting, dashboard.ActionChecksPending},
		{"no checks reported yet", func(p *dashboard.PullRequest) { p.CI = dashboard.CINone }, dashboard.AutoMergeWaiting, dashboard.ActionChecksPending},
		{"only a cancelled run is left", func(p *dashboard.PullRequest) { p.CI = dashboard.CICancelled }, dashboard.AutoMergeWaiting, dashboard.ActionChecksPending},
		{"checks failing", func(p *dashboard.PullRequest) { p.CI = dashboard.CIFailure }, dashboard.AutoMergeStopped, dashboard.ActionChecksFailing},
		{"checks failing only because workflow runs are held for approval", func(p *dashboard.PullRequest) {
			p.CI, p.AwaitingWorkflowApproval, p.FailingOnlyForApproval = dashboard.CIFailure, true, true
		}, dashboard.AutoMergeWaiting, dashboard.ActionBlockedByProtection},
		{"conflicts", func(p *dashboard.PullRequest) { p.MergeStatus = dashboard.MergeConflicting }, dashboard.AutoMergeStopped, dashboard.ActionConflict},
		{"nothing to merge", func(p *dashboard.PullRequest) { p.Empty = true }, dashboard.AutoMergeStopped, dashboard.ActionAlreadyUpToDate},
		{"draft", func(p *dashboard.PullRequest) { p.Draft = true }, dashboard.AutoMergeWaiting, dashboard.ActionNotMergeable},
		{"forge hasn't said it can merge", func(p *dashboard.PullRequest) { p.MergeStatus = dashboard.MergeUnknown }, dashboard.AutoMergeWaiting, dashboard.ActionNotMergeable},
		{"ready: the next refresh merges it", nil, dashboard.AutoMergeWaiting, ""},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			got := dashboard.AutoMergeStatusOf(amPR(tc.mutate), nil)

			assert.Equal(t, tc.wantState, got.State)
			assert.Equal(t, tc.wantCode, got.Code)
			assert.NotEmpty(t, got.Message)
		})
	}
}

func TestAutoMergeStatusOf_BehindInAStrictRepo_WaitsForTheBranchUpdate(t *testing.T) {
	t.Parallel()
	pr := amPR(func(p *dashboard.PullRequest) {
		p.Behind, p.BaseRequiresUpToDate = true, new(true)
	})

	got := dashboard.AutoMergeStatusOf(pr, nil)

	assert.Equal(t, dashboard.AutoMergeWaiting, got.State)
	assert.Equal(t, dashboard.ActionBehind, got.Code)
	assert.Equal(t, "Auto-merge is waiting for the branch to be updated.", got.Message)
}

// How auto-merge carries on is in docs/merge-when-checks-pass.md, so these
// rows keep their first sentence only (#4672).
func TestAutoMergeStatusOf_MechanicsAreLeftToTheDocs(t *testing.T) {
	t.Parallel()

	failing := dashboard.AutoMergeStatusOf(amPR(func(p *dashboard.PullRequest) { p.CI = dashboard.CIFailure }), nil)
	assert.Equal(t, "Auto-merge stopped: a check failed.", failing.Message)

	for _, forge := range []dashboard.Forge{dashboard.ForgeGitHub, dashboard.ForgeForgejo} {
		passed := dashboard.AutoMergeStatusOf(amPR(func(p *dashboard.PullRequest) { p.Forge = forge }), nil)
		assert.Equal(t, "Checks passed.", passed.Message, string(forge))
	}
}

func TestAutoMergeStatusOf_BehindWithoutAStrictRule_DoesNotBlameBeingBehind(t *testing.T) {
	t.Parallel()
	for name, rule := range map[string]*bool{"not required": new(false), "unknown": nil} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			pr := amPR(func(p *dashboard.PullRequest) {
				p.Behind, p.BaseRequiresUpToDate, p.CI = true, rule, dashboard.CICancelled
			})

			got := dashboard.AutoMergeStatusOf(pr, nil)

			assert.Equal(t, dashboard.ActionChecksPending, got.Code)
			assert.Contains(t, got.Message, "cancelled")
		})
	}
}

func TestAutoMergeStatusOf_BehindInAStrictRepoWithAFailedCheck_NamesTheCheck(t *testing.T) {
	t.Parallel()
	pr := amPR(func(p *dashboard.PullRequest) {
		p.Behind, p.BaseRequiresUpToDate, p.CI = true, new(true), dashboard.CIFailure
	})

	assert.Equal(t, dashboard.ActionChecksFailing, dashboard.AutoMergeStatusOf(pr, nil).Code)
}

func TestAutoMergeStatusOf_ConflictBehindInAStrictRepo_StaysStopped(t *testing.T) {
	t.Parallel()
	pr := amPR(func(p *dashboard.PullRequest) {
		p.Behind, p.BaseRequiresUpToDate, p.MergeStatus = true, new(true), dashboard.MergeConflicting
	})

	got := dashboard.AutoMergeStatusOf(pr, nil)

	assert.Equal(t, dashboard.AutoMergeStopped, got.State)
	assert.Equal(t, dashboard.ActionConflict, got.Code)
}

func TestAutoMergeStatusOf_StackedOnAParent_WaitsForIt(t *testing.T) {
	t.Parallel()
	pr := amPR(func(p *dashboard.PullRequest) { p.StackedOn = &dashboard.StackRef{Number: 9} })

	got := dashboard.AutoMergeStatusOf(pr, nil)

	assert.Equal(t, dashboard.ActionStacked, got.Code)
}

func TestAutoMergeStatusOf_RefusedMerge_StopsWithTheRefusal(t *testing.T) {
	t.Parallel()
	pr := amPR(nil)
	failure := &dashboard.AutoMergeFailure{UpdatedAt: pr.UpdatedAt, Refusal: dashboard.ActionRefusal{Code: dashboard.ActionPermission, Message: "No merge permission."}}

	got := dashboard.AutoMergeStatusOf(pr, failure)

	assert.Equal(t, dashboard.AutoMergeStopped, got.State)
	assert.Contains(t, got.Message, "no merge permission")
}

func TestAutoMergeStatusOf_RateLimitedMerge_Waits(t *testing.T) {
	t.Parallel()
	pr := amPR(nil)
	failure := &dashboard.AutoMergeFailure{UpdatedAt: pr.UpdatedAt, Refusal: dashboard.ActionRefusal{Code: dashboard.ActionRateLimited, Message: "Rate limited."}}

	got := dashboard.AutoMergeStatusOf(pr, failure)

	assert.Equal(t, dashboard.AutoMergeWaiting, got.State)
}

func TestAutoMergeStatusOf_RefusalOfAnOlderVersion_IsIgnored(t *testing.T) {
	t.Parallel()
	pr := amPR(nil)
	failure := &dashboard.AutoMergeFailure{UpdatedAt: pr.UpdatedAt.Add(-time.Hour), Refusal: dashboard.ActionRefusal{Code: dashboard.ActionPermission, Message: "old"}}

	got := dashboard.AutoMergeStatusOf(pr, failure)

	assert.NotEqual(t, dashboard.ActionPermission, got.Code)
}

func TestAutoMerge_RefusedMerge_IsReportedAsAPermissionStop(t *testing.T) {
	t.Parallel()
	store := armedStore(armedKey)
	agg, src := autoMergeAggregator(t, store, amPR(nil))
	src.mergeErr = &dashboard.ClientError{Kind: dashboard.ForgeErrorConflict, Err: errors.New("forgejo: POST /repos/a/b/pulls/1/merge: User not allowed to merge PR")}

	agg.Refresh(t.Context())

	failure, ok := agg.AutoMergeReport().Failures[armedKey]
	require.True(t, ok)
	assert.Equal(t, dashboard.ActionPermission, failure.Refusal.Code)
}

func TestAutoMerge_Merged_IsReportedForTheMessage(t *testing.T) {
	t.Parallel()
	store := armedStore(armedKey)
	agg, _ := autoMergeAggregator(t, store, amPR(nil))

	agg.Refresh(t.Context())

	merged := agg.AutoMergeReport().Merged
	require.Len(t, merged, 1)
	assert.Equal(t, "alrayyes/a", merged[0].Repo)
	assert.Equal(t, 1, merged[0].Number)
}

func TestAutoMerge_Merged_IsForgottenAfterTenMinutes(t *testing.T) {
	t.Parallel()
	now := time.Date(2026, 10, 1, 12, 0, 0, 0, time.UTC)
	src := &fakeAutoMergeSource{}
	src.result = dashboard.Result{Health: dashboard.ForgeHealth{Forge: dashboard.ForgeForgejo, Reachable: true}, PullRequests: []dashboard.PullRequest{amPR(nil)}}
	agg := dashboard.NewAggregator([]dashboard.Source{src}, dashboard.WithClock(func() time.Time { return now }))
	agg.EnableAutoMerge(armedStore(armedKey))
	agg.Refresh(t.Context())

	now = now.Add(11 * time.Minute)

	assert.Empty(t, agg.AutoMergeReport().Merged)
}

// GitHub's auto-merge is GitHub's own (#1293): the words name GitHub, never
// Forgejo, and a clean pull request is merged by GitHub, not by the next
// refresh of this app.
func TestAutoMergeStatusOf_GitHub_NamesGitHubNotForgejo(t *testing.T) {
	t.Parallel()

	for name, mutate := range map[string]func(*dashboard.PullRequest){
		"conflict":   func(p *dashboard.PullRequest) { p.MergeStatus = dashboard.MergeConflicting },
		"not clean":  func(p *dashboard.PullRequest) { p.MergeStatus = dashboard.MergeUnknown },
		"all green":  nil,
		"pending CI": func(p *dashboard.PullRequest) { p.CI = dashboard.CIPending },
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			pr := amPR(func(p *dashboard.PullRequest) {
				p.Forge = dashboard.ForgeGitHub
				if mutate != nil {
					mutate(p)
				}
			})

			got := dashboard.AutoMergeStatusOf(pr, nil)

			assert.NotContains(t, got.Message, "Forgejo")
			assert.NotContains(t, got.Message, "next refresh")
		})
	}
}

// A held workflow run is waiting on a person, not failing, so the line says so
// instead of "a check failed" (#1946).
func TestAutoMergeStatusOf_HeldWorkflowRuns_AskForApproval(t *testing.T) {
	t.Parallel()

	got := dashboard.AutoMergeStatusOf(amPR(func(p *dashboard.PullRequest) {
		p.CI, p.AwaitingWorkflowApproval, p.FailingOnlyForApproval = dashboard.CIFailure, true, true
	}), nil)

	assert.Contains(t, got.Message, "waiting for workflow approval")
	assert.NotContains(t, got.Message, "a check failed")
}

func TestAutoMergeStatusOf_CancelledOnly_SaysTheRunWasCancelled(t *testing.T) {
	t.Parallel()

	got := dashboard.AutoMergeStatusOf(amPR(func(p *dashboard.PullRequest) { p.CI = dashboard.CICancelled }), nil)

	assert.Equal(t, "Auto-merge is waiting: the only run left was cancelled. It carries on once a run passes.", got.Message)
}

// The server sends facts, the page words them with the forge's label (#4072),
// so no sentence carries a forge's name, whichever forge the pull request is on.
func TestAutoMergeStatusOf_NeverNamesAForge(t *testing.T) {
	t.Parallel()

	behind := true
	cases := map[string]func(*dashboard.PullRequest){
		"conflict": func(p *dashboard.PullRequest) { p.MergeStatus = dashboard.MergeConflicting },
		"approval": func(p *dashboard.PullRequest) {
			p.CI, p.AwaitingWorkflowApproval, p.FailingOnlyForApproval = dashboard.CIFailure, true, true
		},
		"behind":        func(p *dashboard.PullRequest) { p.Behind, p.BaseRequiresUpToDate = true, &behind },
		"not mergeable": func(p *dashboard.PullRequest) { p.MergeStatus = dashboard.MergeUnknown },
		"checks passed": nil,
	}

	for _, forge := range []dashboard.Forge{dashboard.ForgeGitHub, dashboard.ForgeForgejo} {
		for name, mutate := range cases {
			t.Run(string(forge)+"/"+name, func(t *testing.T) {
				t.Parallel()

				pr := amPR(func(p *dashboard.PullRequest) {
					p.Forge = forge
					if mutate != nil {
						mutate(p)
					}
				})

				got := dashboard.AutoMergeStatusOf(pr, nil)

				assert.NotContains(t, got.Message, "GitHub")
				assert.NotContains(t, got.Message, "Forgejo")
				if name != "checks passed" && name != "behind" {
					assert.Contains(t, strings.ToLower(got.Message), "the forge")
				}
			})
		}
	}
}

func TestMergeRefusal_PermissionDoesNotNameAForge(t *testing.T) {
	t.Parallel()

	got := dashboard.MergeRefusalForTest(errors.New("not allowed to merge"))

	assert.Equal(t, dashboard.ActionPermission, got.Code)
	assert.NotContains(t, got.Message, "Forgejo")
}

// No forge is merged with a token the owner saved any more, so the reason must
// not send them looking for one.
func TestMergeRefusal_PermissionDoesNotNameASavedToken(t *testing.T) {
	t.Parallel()

	got := dashboard.MergeRefusalForTest(errors.New("not allowed to merge"))

	assert.NotContains(t, got.Message, "token")
}

func TestAutoMergeStatusOf_ADeploymentWaiting_WaitsForChecks(t *testing.T) {
	t.Parallel()

	got := dashboard.AutoMergeStatusOf(amPR(func(p *dashboard.PullRequest) {
		p.CI, p.AwaitingWorkflowApproval, p.FailingOnlyForApproval, p.DeploymentWaitOnly = dashboard.CIFailure, true, true, true
	}), nil)

	assert.Equal(t, dashboard.AutoMergeWaiting, got.State)
	assert.Equal(t, "Auto-merge is waiting for checks to finish.", got.Message)
}
