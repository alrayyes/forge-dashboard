package dashboard

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"slices"
	"strings"
	"time"
)

// AccessChangeKind is what changed about who can reach a repository.
type AccessChangeKind string

const (
	// AccessPublic is a private repository made public.
	AccessPublic AccessChangeKind = "public"
	// AccessDeployKey is a deploy key added.
	AccessDeployKey AccessChangeKind = "deployKey"
	// AccessCollaborator is an account added as a collaborator.
	AccessCollaborator AccessChangeKind = "collaborator"
)

// rank orders kinds on the board: the widest exposure first.
func (k AccessChangeKind) rank() int {
	switch k {
	case AccessPublic:
		return 0
	case AccessDeployKey:
		return 1
	default:
		return 2
	}
}

// AccessChange is a change to who can reach a repository that its owner hasn't
// answered yet. It names the repository and, for a key, its title and whether
// it can write, or for a collaborator the account. Key material and
// fingerprints have no field here, so none can be stored or served.
type AccessChange struct {
	// ID is opaque and stable for one key, account or repository.
	ID    string           `json:"id"`
	Forge Forge            `json:"forge"`
	Repo  string           `json:"fullName"`
	Kind  AccessChangeKind `json:"kind"`
	// Subject is a deploy key's title or a collaborator's login, empty for a
	// repository made public.
	Subject  string    `json:"subject,omitempty"`
	CanWrite bool      `json:"canWrite,omitempty"`
	At       time.Time `json:"at"`
	// URL is the forge's page for that repository's keys, collaborators or
	// visibility.
	URL string `json:"url"`
}

// AccessChangeRetention is how long a stored access change is kept, dismissed
// or not. After it the row is deleted whatever its repository does.
const AccessChangeRetention = 90 * 24 * time.Hour

// AccessChangesPruned counts what one retention pass deleted. Counts only: a
// repository, key title or account name has no place in a log line.
type AccessChangesPruned struct {
	// Gone is rows of a repository the forge no longer lists.
	Gone int
	// Aged is rows older than AccessChangeRetention.
	Aged int
}

// AccessChangePruner deletes the access changes that no longer belong on the
// board: those older than cutoff, and those of a repository missing from
// tracked although its forge has repositories there. Nothing tracked at all
// prunes by age only, since an empty list is as likely a failed read as an
// empty account.
type AccessChangePruner interface {
	PruneAccessChanges(ctx context.Context, tracked []Repo, cutoff time.Time) (AccessChangesPruned, error)
}

// AccessChangeID names one access change. ref is the forge's own identifier
// for the key or account, empty for a repository made public. It is hashed so
// the ID is safe in a URL path.
func AccessChangeID(forge Forge, repo string, kind AccessChangeKind, ref string) string {
	sum := sha256.Sum256([]byte(strings.Join([]string{string(forge), repo, string(kind), ref}, "\x00")))

	return hex.EncodeToString(sum[:8])
}

// SortAccessChanges puts a repository made public first, then deploy keys,
// then collaborators, the newest first within a kind.
func SortAccessChanges(changes []AccessChange) {
	slices.SortFunc(changes, func(a, b AccessChange) int {
		if c := a.Kind.rank() - b.Kind.rank(); c != 0 {
			return c
		}
		if c := b.At.Compare(a.At); c != 0 {
			return c
		}

		return strings.Compare(a.ID, b.ID)
	})
}
