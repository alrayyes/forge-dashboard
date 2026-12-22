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

// AccessReader is a Source that can list a repository's deploy keys and
// collaborators, for a forge whose webhooks don't report them. A repository
// whose lists it may not read answers ErrAccessRefused.
type AccessReader interface {
	ReadAccess(ctx context.Context, owner, name string) (AccessState, error)
}
