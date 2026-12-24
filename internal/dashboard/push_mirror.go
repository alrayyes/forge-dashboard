package dashboard

import (
	"context"
	"errors"
	"net/url"
	"regexp"
	"strings"
	"time"
)

// MirrorErrorFallback is what a failing mirror says when its error text can't
// be put into words safely.
const MirrorErrorFallback = "The last sync failed."

// ErrMirrorsUnavailable is the answer of a forge that won't list a repository's
// push mirrors to this account, for want of access or because the repository
// has none to show. The repository then has nothing to draw.
var ErrMirrorsUnavailable = errors.New("push mirrors are not available")

// ErrMirrorSyncNotAllowed is the answer of a forge that won't sync a
// repository's push mirrors for this token.
var ErrMirrorSyncNotAllowed = errors.New("push mirror sync is not allowed")

// PushMirrorState is what one read says of one push mirror. It has no field for
// the mirror's address, only its host, and no field for the forge's own error
// text, only the words MirrorError chose: a mirror address or its error can hold
// the name and password the mirror signs in with.
type PushMirrorState struct {
	// Name is the forge's name for the mirror, which tells it from the repository's others.
	Name string
	Host string
	// Error is empty while the last sync worked. A failing mirror whose error
	// can't be put into words has MirrorErrorFallback.
	Error string
	// LastUpdate is when the forge last tried the mirror; zero when it never has.
	LastUpdate time.Time
}

// Failing reports whether the mirror's last sync failed.
func (m PushMirrorState) Failing() bool { return m.Error != "" }

// PushMirror is a push mirror that is failing, as the Needs you card draws it.
type PushMirror struct {
	Forge Forge  `json:"forge"`
	Repo  string `json:"fullName"`
	// Host is where the mirror pushes to, never its address. It is empty where it could not be read.
	Host string `json:"host"`
	// Error is the cleaned text of the last failure.
	Error string `json:"error"`
	// FailingSince is when the dashboard first saw this mirror fail. The forge
	// only says when it last tried.
	FailingSince time.Time `json:"failingSince"`
	// Mirrors is how many push mirrors the repository has. A sync runs them all.
	Mirrors int `json:"mirrors"`
	Hiding
}

// PushMirrorReader is a Source that can list a repository's push mirrors. A
// repository whose mirrors it won't list answers ErrMirrorsUnavailable.
type PushMirrorReader interface {
	ReadPushMirrors(ctx context.Context, owner, name string) ([]PushMirrorState, error)
}

// PushMirrorSyncer is a Source that can ask for every push mirror of a
// repository to sync now. The forge syncs them in the background.
type PushMirrorSyncer interface {
	SyncPushMirrors(ctx context.Context, owner, name string) error
}

// MirrorHost is the host a mirror address points at, or empty when it can't be
// read. Whatever else the address holds, the name and password included, goes.
func MirrorHost(address string) string {
	address = strings.TrimSpace(address)
	if address == "" {
		return ""
	}
	if !strings.Contains(address, "://") {
		// The scp form: user@host:path.
		rest := address
		if _, after, ok := strings.Cut(rest, "@"); ok {
			rest = after
		}
		host, _, ok := strings.Cut(rest, ":")
		if !ok || !validHost(host) {
			return ""
		}

		return strings.ToLower(host)
	}
	u, err := url.Parse(address)
	if err != nil || !validHost(u.Hostname()) {
		return ""
	}

	return strings.ToLower(u.Hostname())
}

var hostName = regexp.MustCompile(`^[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?$`)

func validHost(host string) bool { return len(host) <= 253 && hostName.MatchString(host) }

// mirrorWords are the failures a mirror can be said to have, each with the
// words the card uses. The forge's own text is git's output and can hold the
// address with its password, so nothing of it is kept but which of these it
// matches.
var mirrorWords = []struct {
	match *regexp.Regexp
	words string
}{
	{regexp.MustCompile(`(?i)authentication failed|invalid username|could not read username|bad credentials|invalid credentials|\b401 unauthorized\b|\bstatus(?: code)?[: ]+401\b`), "Authentication failed."},
	{regexp.MustCompile(`(?i)permission denied|publickey|access denied|not allowed`), "Permission denied."},
	{regexp.MustCompile(`(?i)could not resolve host|no such host|name or service not known`), "The host couldn't be found."},
	{regexp.MustCompile(`(?i)connection refused`), "The connection was refused."},
	{regexp.MustCompile(`(?i)timed out|timeout|deadline exceeded`), "The connection timed out."},
	{regexp.MustCompile(`(?i)certificate|x509|ssl`), "The host's certificate wasn't accepted."},
	{regexp.MustCompile(`(?i)repository not found|not found`), "The remote repository wasn't found."},
	{regexp.MustCompile(`(?i)remote rejected|rejected|non-fast-forward|protected branch|declined`), "The remote rejected the push."},
}

// MirrorError puts a mirror's last error into the card's own words, or returns
// empty when it matches none. The caller then says MirrorErrorFallback.
func MirrorError(raw string) string {
	for _, w := range mirrorWords {
		if w.match.MatchString(raw) {
			return w.words
		}
	}

	return ""
}
