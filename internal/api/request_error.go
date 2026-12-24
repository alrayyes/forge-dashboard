package api

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"runtime/debug"

	"github.com/alrayyes/forge-dashboard/internal/auth"
	"github.com/alrayyes/forge-dashboard/internal/logmask"
)

type requestErrorKey struct{}

// withRequestErrorSlot returns a context carrying a slot a handler fills, with
// serverError or noteRequestError, with the error behind a 5xx answer. The
// access log reads it back the way it reads the route pattern, so the one line
// that carries the request's id also says why it failed (#8174).
func withRequestErrorSlot(ctx context.Context) (context.Context, *error) {
	slot := new(error)

	return context.WithValue(ctx, requestErrorKey{}, slot), slot
}

// noteRequestError remembers err as why the request failed. The first one
// stays: it is nearest the cause, and a later one is usually its fallout.
func noteRequestError(ctx context.Context, err error) {
	if err == nil {
		return
	}
	if slot, ok := ctx.Value(requestErrorKey{}).(*error); ok && *slot == nil {
		*slot = err
	}
}

// serverError answers 500 with message, which the visitor sees, and keeps err,
// which they don't, for the access log's line. Pass the wrapped error as it is:
// the log masks secrets in it, so no handler needs to trim it first.
func serverError(w http.ResponseWriter, r *http.Request, err error, message string) {
	noteRequestError(r.Context(), err)
	writeJSON(w, http.StatusInternalServerError, errorBody(message))
}

// clientGone reports whether the client cancelled the request that err ended:
// err is context.Canceled and the request's own context is cancelled too.
// DeadlineExceeded, a cancel the store made itself and any other error are
// failures (#8424).
func clientGone(ctx context.Context, err error) bool { return auth.ClientGone(ctx, err) }

// logRequestFailure logs a handler's failure at error, or at debug when the
// client cancelled the request: the failure then is the visitor leaving.
func logRequestFailure(ctx context.Context, msg string, err error, attrs ...any) {
	attrs = append(attrs, "error", err)
	if clientGone(ctx, err) {
		slog.DebugContext(ctx, msg+": the client went away", attrs...)

		return
	}
	slog.ErrorContext(ctx, msg, attrs...)
}

// panicError is what a recovered panic is kept as, with the stack it came from.
func panicError(rec any) error {
	if err, ok := rec.(error); ok {
		return fmt.Errorf("%w: %w", errPanicked, err)
	}

	return fmt.Errorf("%w: %v", errPanicked, rec)
}

// errorChain is err's text for a log line, with secrets masked.
func errorChain(err error) string {
	if err == nil {
		return ""
	}

	return maskLogText(err.Error())
}

// maskLogText takes what can be a credential out of text bound for a log.
func maskLogText(s string) string { return logmask.Text(s) }

// subjectAttrs is the repository the request named, as log attributes.
func subjectAttrs(subject map[string]string) []any {
	var attrs []any
	for _, key := range []string{"forge", "repo", "number"} {
		if v := subject[key]; v != "" {
			attrs = append(attrs, key, v)
		}
	}

	return attrs
}

// errPanicked starts the text of an error kept for a recovered panic.
var errPanicked = errors.New("panic")

// errNoUser is what a handler reports when a signed-in route finds no user,
// which only a wiring mistake can cause.
var (
	errNoUser        = errors.New("no authenticated user in the request context")
	errNoFlusher     = errors.New("the response writer cannot flush")
	errNoAppVerifier = errors.New("no GitHub App verifier is configured")
	errNoAppCreator  = errors.New("no GitHub App creator is configured")
)

// stackOf is the calling goroutine's stack, trimmed to a bounded size.
func stackOf() string {
	const limit = 8 << 10
	stack := debug.Stack()
	if len(stack) > limit {
		stack = stack[:limit]
	}

	return string(stack)
}
