package dashboard

import (
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func approvalRow(forge Forge) PullRequest {
	return PullRequest{Forge: forge, Repo: "o/r", Number: 4, Approval: &Approval{Runs: []ApprovalRun{{RunID: 9}}}}
}

func branchApprovalRow(forge Forge) MainBranch {
	return MainBranch{
		Forge: forge, FullName: "o/r", Approval: &Approval{Runs: []ApprovalRun{{RunID: 9}}},
		DeploymentApprovals: []Approval{{Runs: []ApprovalRun{{RunID: 9}}}},
	}
}

// A read begun before the approval can land after it, and still list the run.
func TestApply_AReadBegunBeforeAnApproval_DoesNotBringItBack(t *testing.T) {
	t.Parallel()
	result := func() Result {
		return Result{
			Health:       ForgeHealth{Forge: ForgeGitHub, Reachable: true},
			PullRequests: []PullRequest{approvalRow(ForgeGitHub)},
			MainBranches: []MainBranch{branchApprovalRow(ForgeGitHub)},
		}
	}
	reads := map[string]func(seq uint64) change{
		"full": func(seq uint64) change {
			return fullRead{seq: seq, forges: []forgeRead{{forge: ForgeGitHub, result: result(), asked: true}}}
		},
		"late": func(seq uint64) change {
			return lateRead{seq: seq, read: forgeRead{forge: ForgeGitHub, result: result(), asked: true}}
		},
		"repo": func(seq uint64) change {
			branch := branchApprovalRow(ForgeGitHub)

			return repoRead{forge: ForgeGitHub, seq: seq, fullName: "o/r", pullRequests: []PullRequest{approvalRow(ForgeGitHub)}, branch: &branch, branchOK: true}
		},
		"branch": func(seq uint64) change {
			return branchRead{forge: ForgeGitHub, seq: seq, fullName: "o/r", branch: branchApprovalRow(ForgeGitHub)}
		},
		"poll": func(seq uint64) change {
			return pollRead{forge: ForgeGitHub, seq: seq, result: PendingResult{Pulls: []PullRequest{approvalRow(ForgeGitHub)}}}
		},
	}
	// A branch read carries no pull request, and a poll no branch.
	noPulls, noBranch := map[string]bool{"branch": true}, map[string]bool{"poll": true}

	for name, read := range reads {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			at := time.Now()
			start := newBoard()
			// A poll only replaces a pull request the board already has.
			start.snap.PullRequests = []PullRequest{{Forge: ForgeGitHub, Repo: "o/r", Number: 4}}
			approved, _ := apply(start, runApproved{forge: ForgeGitHub, repo: "o/r", runID: 9, seq: 5}, at)

			older, _ := apply(approved, read(5), at)
			// A later read lists what waits now, such as the run's next stage.
			later, _ := apply(approved, read(6), at)

			if !noPulls[name] {
				require.Len(t, older.snap.PullRequests, 1)
				assert.Nil(t, older.snap.PullRequests[0].Approval)
				require.Len(t, later.snap.PullRequests, 1)
				assert.NotNil(t, later.snap.PullRequests[0].Approval)
			}
			if !noBranch[name] {
				require.Len(t, older.snap.MainBranches, 1)
				assert.Nil(t, older.snap.MainBranches[0].Approval)
				assert.Empty(t, older.snap.MainBranches[0].DeploymentApprovals)
				assert.Len(t, later.snap.MainBranches[0].DeploymentApprovals, 1)
				require.Len(t, later.snap.MainBranches, 1)
				assert.NotNil(t, later.snap.MainBranches[0].Approval)
			}
		})
	}
}
