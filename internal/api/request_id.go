package api

import (
	"crypto/rand"
	"encoding/hex"
	"net/http"
	"regexp"
)

// requestIDHeader names the id every answer carries, so a person who copies
// the facts of a failure can hand over the one line of the server log it
// belongs to. It is the dashboard's own id, not the forge's (ActionError's
// requestId is what the forge called its failing request).
const requestIDHeader = "X-Request-Id"

// callerRequestID is what a caller's own id may look like: short and plain,
// so echoing it back can't carry markup or a forged log line.
var callerRequestID = regexp.MustCompile(`^[A-Za-z0-9_-]{1,64}$`)

// requestIDFor returns the id to use for r: the caller's when it is well
// formed (a proxy or a test can then tie its own trace to ours), a fresh
// random one otherwise.
func requestIDFor(r *http.Request) string {
	if sent := r.Header.Get(requestIDHeader); callerRequestID.MatchString(sent) {
		return sent
	}

	var b [16]byte
	if _, err := rand.Read(b[:]); err != nil {
		return "unavailable"
	}

	return hex.EncodeToString(b[:])
}
