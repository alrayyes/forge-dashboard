package dashboard

import "context"

// ReviewWait is the deployments of one run that wait for a reviewer. A
// deployment behind a wait timer alone asks nobody, so it isn't listed.
type ReviewWait struct {
	Environments []ReviewEnvironment
}

// ReviewEnvironment is one environment whose deployment waits for review.
type ReviewEnvironment struct {
	ID int64
	// Name is the environment's own name.
	Name string
	// CanApprove is the owner's own answer. It is false for an App with no
	// linked account, which reads the deployments as itself.
	CanApprove bool
}

// ApprovalReader is what a notification about a waiting run has to ask a forge
// that a delivery doesn't say.
type ApprovalReader interface {
	// ReviewWait reads run's waiting deployments now.
	ReviewWait(ctx context.Context, owner, name string, runID int64) (ReviewWait, error)
	// PullRequestForHead is the open pull request whose head is headSHA on
	// headOwner's headBranch, or 0 when there is none.
	PullRequestForHead(ctx context.Context, owner, name, headOwner, headBranch, headSHA string) (int, error)
	// RunHead is the owner of the repository and the branch run tests, each
	// empty when the forge no longer says.
	RunHead(ctx context.Context, owner, name string, runID int64) (headOwner, headBranch string, err error)
}
