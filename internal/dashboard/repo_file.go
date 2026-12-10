package dashboard

import (
	"context"
	"errors"
)

// ErrRepoFileTooLarge is a file over the limit the caller set.
var ErrRepoFileTooLarge = errors.New("dashboard: repository file too large")

// RepoFileReader is implemented by a Source that can read one file of a
// repository the account can see. An image in an issue's text may link to a
// file of a private repository, which the host serves to no one without a
// session; the account's own token reads it through the API instead.
type RepoFileReader interface {
	// ReadRepoImage returns the bytes of path at ref (a commit or a ref name),
	// refusing a file over limit bytes.
	ReadRepoImage(ctx context.Context, owner, name, ref, path string, limit int) ([]byte, error)
}
