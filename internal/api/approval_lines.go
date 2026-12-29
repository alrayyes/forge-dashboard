package api

import (
	"strconv"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/settings"
)

// A line's hideId names the commit, so hiding it lasts until a new push.
func pullRequestApprovalID(number int) string { return "pr:" + strconv.Itoa(number) }

func branchApprovalID(branch string) string { return "branch:" + branch }

// markApproval is a copy of a with its hideId and whether it is hidden, nil
// for a row with none. The snapshot keeps its own as it is.
func (hides needsYouHides) markApproval(a *dashboard.Approval, line string, forge dashboard.Forge, repo string) *dashboard.Approval {
	if a == nil || len(a.Runs) == 0 {
		return nil
	}
	out := &dashboard.Approval{Runs: a.Runs}
	out.HideID = line + "@" + a.Runs[0].HeadSHA
	hides.mark(&out.Hiding, settings.HiddenApproval, forge, repo)

	return out
}

// approvalLines is the open approval lines of the pull requests and branch
// rows, hidden ones left out. rows are the marked ones mainBranchRows gives.
// An ignored repository and a hidden pull request have none.
func (b boardSettings) approvalLines(prs []dashboard.PullRequest, rows []dashboard.MainBranch) int {
	open := 0
	for _, pr := range prs {
		if b.ignored[settings.WebhookDeliveryKey(string(pr.Forge), pr.Repo)].PRs || b.hidesPullRequest(pr) {
			continue
		}
		if a := b.needsYouHides.markApproval(pr.Approval, pullRequestApprovalID(pr.Number), pr.Forge, pr.Repo); a != nil && !a.Hidden {
			open++
		}
	}
	for _, row := range rows {
		if row.Approval != nil && !row.Approval.Hidden {
			open++
		}
	}

	return open
}

// hidesPullRequest says the user hid pr. A dependency pull request can't be
// hidden (#7345).
func (b boardSettings) hidesPullRequest(pr dashboard.PullRequest) bool {
	_, hidden := b.hidden[settings.AutoMergeKey(string(pr.Forge), pr.Repo, pr.Number)]

	return hidden && dashboard.KindOf(pr, b.renovateAuthors) != dashboard.KindDependency
}
