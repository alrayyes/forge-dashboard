package api

import (
	"context"
	"errors"
	"net/http"
	"strings"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/github"
)

// splitFullName splits "owner/repo" into its two halves. false for
// anything else: no slash, more than one, an empty side, a "." or ".." side,
// or a character that could change the forge URL it is later put into (a
// query, a fragment, an escape, whitespace or a control character).
func splitFullName(fullName string) (owner, name string, ok bool) {
	parts := strings.Split(fullName, "/")
	if len(parts) != 2 || !safeRepoSegment(parts[0]) || !safeRepoSegment(parts[1]) {
		return "", "", false
	}

	return parts[0], parts[1], true
}

// safeRepoSegment reports whether s can be one half of an "owner/repo" name
// without altering the path it is joined into.
func safeRepoSegment(s string) bool {
	if s == "" || s == "." || s == ".." {
		return false
	}

	return !strings.ContainsFunc(s, func(r rune) bool {
		return r <= ' ' || r == 0x7f || strings.ContainsRune(`?#%\`, r)
	})
}

// clientErrorStatus maps a forge error's Kind to the HTTP status a caller
// should see — the same coarse categories ForgeHealth.ErrorKind already
// classifies forge failures into elsewhere, applied here to a single
// write instead of a whole snapshot. Shared by every endpoint that writes
// to a forge (pull-request actions, issue actions), not just one.
func clientErrorStatus(err error) int {
	if errors.Is(err, github.ErrUnknownRepository) {
		return http.StatusNotFound
	}
	var clientErr *dashboard.ClientError
	if !errors.As(err, &clientErr) {
		return http.StatusBadGateway
	}
	switch clientErr.Kind {
	case dashboard.ForgeErrorUnauthorized:
		return http.StatusForbidden
	case dashboard.ForgeErrorNotFound:
		return http.StatusNotFound
	case dashboard.ForgeErrorConflict:
		return http.StatusConflict
	case dashboard.ForgeErrorRateLimited:
		return http.StatusTooManyRequests
	default:
		return http.StatusBadGateway
	}
}

// forgeReadErrorFor is forgeReadError for a read made through src, so a Not
// Found names the installation that read it.
func forgeReadErrorFor(ctx context.Context, deps Deps, src dashboard.Source, owner, name string, err error) *statusError {
	e := forgeReadError(err)
	e.message, e.code = explainReadFailure(ctx, deps, src, owner, name, err)

	return e
}

// forgeReadError is the refusal for a read the forge failed.
func forgeReadError(err error) *statusError {
	return &statusError{status: clientErrorStatus(err), message: err.Error(), resetsAt: rateLimitReset(err)}
}

// rateLimitReset is when the exhausted budget behind err comes back, and nil
// where that isn't known. A limit hit with budget left (GitHub's secondary
// limit) says nothing about when it lifts, so the budget's own reset time
// would mislead.
func rateLimitReset(err error) *time.Time {
	clientErr, ok := errors.AsType[*dashboard.ClientError](err)
	if !ok || clientErr.Kind != dashboard.ForgeErrorRateLimited {
		return nil
	}
	budget := clientErr.RateLimit
	if budget == nil || budget.Remaining > 0 || budget.ResetsAt.IsZero() {
		return nil
	}

	return &budget.ResetsAt
}
