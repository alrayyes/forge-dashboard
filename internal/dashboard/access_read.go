package dashboard

import (
	"context"
	"errors"
	"time"
)

// ErrAccessRefused is what a reader returns where the forge won't let the
// account list a repository's deploy keys or collaborators, as it doesn't for
// a repository the account doesn't own or administer. The repository has
// nothing to draw, and nothing is wrong.
var ErrAccessRefused = errors.New("access not listed")

// AccessKey is a deploy key as a read says it. It has no field for the key
// itself or its fingerprint, so neither can be kept or served.
type AccessKey struct {
	// ID is the forge's own number for the key.
	ID       string
	Title    string
	CanWrite bool
	// Added is when the forge says the key was added, zero when it doesn't.
	Added time.Time
}

// AccessState is who can reach one repository besides its owner, as one read
// of the forge says.
type AccessState struct {
	Keys []AccessKey
	// Collaborators is the logins of the accounts added as collaborators.
	Collaborators []string
}

// AccessBaseline is what the last read of a repository said about who can reach
// it: the ids of its deploy keys, the logins of its collaborators and how
// visible it was. The next read is compared with it, so only what is new draws
// a line. It has no field for a key's title, material or fingerprint.
type AccessBaseline struct {
	// Visibility is empty when the forge didn't say.
	Visibility    Visibility
	Keys          []string
	Collaborators []string
}

// AccessBaselineStore keeps an AccessBaseline per repository across restarts,
// so a restart neither raises every key again nor forgets one.
type AccessBaselineStore interface {
	// AccessBaseline reports false when the repository has never been read.
	AccessBaseline(ctx context.Context, forge Forge, repo string) (AccessBaseline, bool, error)
	// SaveAccessBaseline replaces the repository's baseline.
	SaveAccessBaseline(ctx context.Context, forge Forge, repo string, b AccessBaseline) error
}

// AccessReader is a Source that can list a repository's deploy keys and
// collaborators, for a forge whose webhooks don't report them. A repository
// whose lists it may not read answers ErrAccessRefused.
type AccessReader interface {
	ReadAccess(ctx context.Context, owner, name string) (AccessState, error)
}
