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
	// Reviewer is true where the forge says the owner is one of the required
	// reviewers, whether or not they can approve here.
	Reviewer bool
	// Blocked says why not, "" when CanApprove.
	Blocked ApproveBlock
}

// ApproveBlock is why the owner can't approve a waiting deployment.
type ApproveBlock string

// The reasons, the one to fix first ahead of the others.
const (
	// ApproveNoLinkedAccount is an App with no linked account: a review is a
	// person's, and the App can't tell whether the owner is a reviewer.
	ApproveNoLinkedAccount ApproveBlock = "no_linked_account"
	// ApproveMissingPermission is an App installation without Deployments
	// write.
	ApproveMissingPermission ApproveBlock = "missing_permission"
	// ApproveNotReviewer is someone who isn't a required reviewer.
	ApproveNotReviewer ApproveBlock = "not_reviewer"
)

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
