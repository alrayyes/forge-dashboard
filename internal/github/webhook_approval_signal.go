package github

import (
	"cmp"
	"encoding/json"
	"strings"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// signalRun is a workflow run as a delivery writes it.
type signalRun struct {
	ID         int64  `json:"id"`
	Event      string `json:"event"`
	Status     string `json:"status"`
	Conclusion string `json:"conclusion"`
	HeadSHA    string `json:"head_sha"`
	HeadBranch string `json:"head_branch"`
	Head       struct {
		Owner struct {
			Login string `json:"login"`
		} `json:"owner"`
	} `json:"head_repository"`
	PullRequests []signalPull `json:"pull_requests"`
}

type signalPull struct {
	Number int `json:"number"`
}

type signalBody struct {
	Action      string     `json:"action"`
	WorkflowRun *signalRun `json:"workflow_run"`
	CheckRun    *struct {
		Status       string       `json:"status"`
		HeadSHA      string       `json:"head_sha"`
		HTMLURL      string       `json:"html_url"`
		PullRequests []signalPull `json:"pull_requests"`
		CheckSuite   struct {
			HeadBranch string `json:"head_branch"`
		} `json:"check_suite"`
	} `json:"check_run"`
	DeploymentStatus *struct {
		State string `json:"state"`
	} `json:"deployment_status"`
	Repository struct {
		FullName      string `json:"full_name"`
		DefaultBranch string `json:"default_branch"`
	} `json:"repository"`
}

// readApprovalSignal is what a delivery says about a run that may need
// approving. Nil unless it names the repository, the run and its commit.
func readApprovalSignal(body []byte) *dashboard.ApprovalSignal {
	var p signalBody
	if json.Unmarshal(body, &p) != nil || p.Repository.FullName == "" {
		return nil
	}
	s := signalOfBody(p)
	if s == nil || s.RunID <= 0 || !isCommitSHA(s.HeadSHA) {
		return nil
	}
	s.Forge, s.Repo, s.DefaultBranch = dashboard.ForgeGitHub, p.Repository.FullName, p.Repository.DefaultBranch
	s.HeadSHA = strings.ToLower(s.HeadSHA)

	return s
}

func signalOfBody(p signalBody) *dashboard.ApprovalSignal {
	switch run := p.WorkflowRun; {
	case p.CheckRun != nil:
		if p.CheckRun.Status != waitingStatus {
			return nil
		}

		return &dashboard.ApprovalSignal{
			State: dashboard.ApprovalRunWaiting, RunID: runIDOf(p.CheckRun.HTMLURL), HeadSHA: p.CheckRun.HeadSHA,
			HeadBranch: p.CheckRun.CheckSuite.HeadBranch, PullRequest: firstPull(p.CheckRun.PullRequests),
		}
	case run == nil:
		return nil
	case p.DeploymentStatus != nil:
		if p.DeploymentStatus.State != waitingStatus {
			return nil
		}

		return signalOfRun(run, dashboard.ApprovalRunWaiting)
	case cmp.Or(run.Conclusion, run.Status) == "action_required" || p.Action == "action_required":
		// Only a pull request's: the default branch's status announces its own.
		if run.Event != "pull_request" && run.Event != "pull_request_target" {
			return nil
		}

		return signalOfRun(run, dashboard.ApprovalRunHeld)
	case run.Status == waitingStatus:
		return signalOfRun(run, dashboard.ApprovalRunWaiting)
	case p.Action == "completed":
		return signalOfRun(run, dashboard.ApprovalRunEnded)
	default:
		return nil
	}
}

func signalOfRun(run *signalRun, state dashboard.ApprovalState) *dashboard.ApprovalSignal {
	return &dashboard.ApprovalSignal{
		State: state, RunID: run.ID, HeadSHA: run.HeadSHA, HeadBranch: run.HeadBranch,
		HeadOwner: run.Head.Owner.Login, PullRequest: firstPull(run.PullRequests),
	}
}

func firstPull(pulls []signalPull) int {
	if len(pulls) == 0 {
		return 0
	}

	return pulls[0].Number
}
