package dashboard

import "context"

// ApprovalState is what a delivery says about a run and the approval it may
// need.
type ApprovalState int

const (
	// ApprovalRunHeld is a pull request's run held until someone approves it.
	ApprovalRunHeld ApprovalState = iota + 1
	// ApprovalRunWaiting is a run GitHub calls waiting: a deployment review or
	// a wait timer, which the delivery doesn't tell apart.
	ApprovalRunWaiting
	// ApprovalRunEnded is a run that finished, so a later wait of it is a new
	// one.
	ApprovalRunEnded
)

// ApprovalSignal is what a delivery says for the "a run waits for approval"
// notification. It carries no title.
type ApprovalSignal struct {
	Forge Forge
	// Repo is "owner/name".
	Repo  string
	State ApprovalState
	RunID int64
	// HeadSHA, HeadBranch and HeadOwner are of what the run tests, each empty
	// when the delivery doesn't say.
	HeadSHA    string
	HeadBranch string
	HeadOwner  string
	// DefaultBranch is the repository's, empty when the delivery doesn't say.
	DefaultBranch string
	// PullRequest is the pull request the run is of, 0 when none is named.
	PullRequest int
}

// ApprovalRecorder is where a delivery's ApprovalSignal is handed. It must not
// block.
type ApprovalRecorder interface {
	RecordApproval(ctx context.Context, s ApprovalSignal)
}

// ApprovalNotice is one thing waiting for the owner to approve it.
type ApprovalNotice struct {
	Forge Forge
	Repo  string
	// PullRequest is 0 for a run of none, which Branch then names if known.
	PullRequest int
	Branch      string
	// Deployment says it is a deployment's review rather than a held run.
	Deployment bool
}
