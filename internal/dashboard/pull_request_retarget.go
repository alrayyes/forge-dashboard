package dashboard

import "context"

// PullRequestRetargeter is implemented by a Source that can say which branch a
// pull request targets and point it at another one — checked via a type
// assertion, like PullRequestBodyEditor. Merging a stack bottom first needs
// both: once the parent lands, its child has to target the branch the parent
// merged into, and a forge may already have done that itself.
type PullRequestRetargeter interface {
	// PullRequestBase is the branch owner/name#number targets right now.
	PullRequestBase(ctx context.Context, owner, name string, number int) (string, error)
	// RetargetPullRequest points owner/name#number at base. A pull request
	// that already targets base is left alone and is not an error. sent says
	// whether a write went to the forge, whatever came of it.
	RetargetPullRequest(ctx context.Context, owner, name string, number int, base string) (sent bool, err error)
}
