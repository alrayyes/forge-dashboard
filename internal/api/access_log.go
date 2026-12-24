package api

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"path"
	"strings"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/auth"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// accessLogMiddleware logs one structured line per request, after the
// handler returns rather than before — the real status code and duration
// aren't known until then (#371). Wraps the whole mux from the outside,
// specifically outside auth.RequireAuth: a rejected or unauthenticated
// request still gets logged, which is what actually lets repeated failed
// auth attempts show up here at all.
//
// Never logs a Cookie or Authorization header, a raw query string, or a
// request/response body — method, path (no query), status, duration and
// remote address are the fields logged unconditionally (a webhook's path has
// its token masked, see loggedPath); username is added
// once auth.RequireAuth (further in) resolves one, via the shared slot
// auth.WithAccessLogUsername sets up.
//
// That same slot says the request was a signed-in one, so it is where the
// dashboard learns someone is using it: a request that got past
// auth.RequireAuth touches the service's Activity, and a rejected one, a
// probe or a page for people does not. Touched after the handler returns,
// because the slot is filled by then. The live stream is not use (it stays
// open, or reconnects, in a tab nobody is looking at), and neither is the
// presence report, which says whether anyone is, nor a read
// the page marks as its own timer (X-Background-Read).
func accessLogMiddleware(service *dashboard.Service, events EventRecorder, drain *Drain, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()

		// Set before the handler runs, so every answer carries it: a 5xx, a
		// rejection by auth and the 500 the recovery layer sends.
		requestID := requestIDFor(r)
		w.Header().Set(requestIDHeader, requestID)

		ctx, usernameSlot := auth.WithAccessLogUsername(r.Context())
		ctx, patternSlot := withRoutePattern(ctx)
		ctx, ownEventSlot := withOwnEventSlot(ctx)
		ctx, subjectSlot := withRequestSubjectSlot(ctx)
		ctx, probeMissSlot := withProbeMissSlot(ctx)
		ctx, errorSlot := withRequestErrorSlot(ctx)
		r = r.WithContext(ctx)

		rec := &statusRecorder{ResponseWriter: w, status: http.StatusOK}
		next.ServeHTTP(rec, r)

		if *usernameSlot != "" && countsAsUse(r) {
			service.Activity().Touch()
		}

		duration := time.Since(start)
		level := accessLogLevel(r.URL.Path, rec.status, drain.active())
		if *probeMissSlot && rec.status == http.StatusNotFound {
			level = slog.LevelInfo
		}
		level = levelForCancelled(r.Context(), rec.status, *errorSlot, level)

		attrs := []any{
			"method", r.Method,
			"path", loggedPath(r.URL.Path),
			"status", rec.status,
			"duration_ms", duration.Milliseconds(),
			"remote_addr", r.RemoteAddr,
			"request_id", requestID,
		}
		if *usernameSlot != "" {
			attrs = append(attrs, "username", *usernameSlot)
		}
		if rec.status >= http.StatusInternalServerError {
			// Said on the line that carries the request id, so a 500 a visitor
			// reports can be traced to its cause and the repository it was
			// about without reading the lines around it (#8174).
			attrs = append(attrs, "route", *patternSlot)
			attrs = append(attrs, subjectAttrs(*subjectSlot)...)
			if *errorSlot != nil {
				attrs = append(attrs, "error", errorChain(*errorSlot))
			}
		}
		slog.Log(r.Context(), level, "http request", attrs...)

		recordRequestEvent(r.Context(), events, requestOutcome{
			pattern: *patternSlot, method: r.Method, status: rec.status,
			duration: duration, username: *usernameSlot, level: level, ownEvent: *ownEventSlot, subject: *subjectSlot,
			response: rec.response(),
		})
	})
}

// levelForCancelled is debug for a 5xx the client's cancel caused: the browser
// went away mid-request (a reload, a navigation, a superseded fetch), the 500
// reached nobody and isn't a failure of ours, so it stays out of the audit log
// and the error level (#8424). Any other answer keeps level.
func levelForCancelled(ctx context.Context, status int, noted error, level slog.Level) slog.Level {
	if status >= http.StatusInternalServerError && requestCancelled(ctx, noted) {
		return slog.LevelDebug
	}

	return level
}

// requestCancelled says a 5xx came from the client cancelling the request. The
// handler's noted error must be context.Canceled; where no handler noted one,
// as in the sign-in check, the cancelled context alone says it.
func requestCancelled(ctx context.Context, noted error) bool {
	if noted == nil {
		return errors.Is(ctx.Err(), context.Canceled)
	}

	return clientGone(ctx, noted)
}

// webhookPathPrefixes are the routes whose last segment is a per-connection
// token: whoever holds it can post deliveries as that connection.
var webhookPathPrefixes = []string{"/api/webhooks/github/", "/api/webhooks/forgejo/"}

// maskedWebhookSegment stands in for the token segment in a log line.
const maskedWebhookSegment = "{webhookToken}"

// isWebhookPath reports whether path is under a webhook route.
func isWebhookPath(path string) bool {
	for _, prefix := range webhookPathPrefixes {
		if strings.HasPrefix(path, prefix) {
			return true
		}
	}

	return false
}

// loggedPath is the path as a log line may carry it. A webhook's token sits in
// its path, so everything after the forge is replaced by a fixed placeholder,
// whether or not a route matched: a probe with a wrong method or an extra
// segment would otherwise log it (#8186). The path is cleaned and compared in
// lower case first, because the mux redirects "//api/..." and "/x/../api/..."
// to the real route with the method kept, and answers a mistyped case with a
// refusal, and all of those still hold a valid token. A forge that isn't one we
// serve is masked as well, as it may be the token itself. Every other path is
// unchanged.
func loggedPath(p string) string {
	const marker = "/api/webhooks/"

	cleaned := strings.ToLower(path.Clean(p))
	if !strings.HasPrefix(cleaned, marker) {
		return p
	}
	forge, _, _ := strings.Cut(strings.TrimPrefix(cleaned, marker), "/")
	for _, prefix := range webhookPathPrefixes {
		if marker+forge+"/" == prefix {
			return prefix + maskedWebhookSegment
		}
	}

	return marker + maskedWebhookSegment
}

// streamWatchPath is where a page tells its open stream what to watch.
const streamWatchPath = "/api/v1/dashboard/stream/watch"

// readyzPath is the readiness probe the drain answers 503 on purpose.
const readyzPath = "/readyz"

// accessLogLevel picks the level a request's own outcome earns: 5xx is a
// real failure, 4xx is a client-caused rejection worth noticing but not
// alarming over, everything else is routine. /healthz, /readyz and
// /api/v1/status (every open page polls it, with no sign-in) get
// downgraded to Debug on a normal (non-error) response: the container's
// probes hit them constantly, and logging that at Info would drown out
// everything real. A genuine failure there still surfaces at its own level,
// unchanged.
func accessLogLevel(path string, status int, draining bool) slog.Level {
	switch {
	case draining && path == readyzPath && status == http.StatusServiceUnavailable:
		// Told to stop, the server answers 503 on purpose so a router stops
		// sending traffic. That's the plan working, not a failure (#7762).
		return slog.LevelInfo
	case status >= http.StatusInternalServerError:
		return slog.LevelError
	case path == streamWatchPath && status == http.StatusNotFound:
		// The only 404 this route sends is "no such stream": the server
		// dropped it and the page is about to open another (#7504).
		return slog.LevelInfo
	case status >= http.StatusBadRequest:
		return slog.LevelWarn
	case path == "/healthz" || path == readyzPath || path == "/api/v1/status":
		return slog.LevelDebug
	default:
		return slog.LevelInfo
	}
}

// statusRecorder captures the status code a handler wrote — an
// http.ResponseWriter doesn't expose it otherwise. Defaults to 200: a
// handler that only calls Write without an explicit WriteHeader gets an
// implicit 200 from the real net/http server, and this mirrors that.
type statusRecorder struct {
	http.ResponseWriter
	status int
	// failed holds the start of the body of a 4xx or 5xx answer, which the
	// request event reads its reason from (#8220).
	failed bodyTail
}

func (s *statusRecorder) WriteHeader(status int) {
	s.status = status
	s.ResponseWriter.WriteHeader(status)
}

func (s *statusRecorder) Write(p []byte) (int, error) {
	if s.status >= http.StatusBadRequest {
		s.failed.add(p)
	}

	return s.ResponseWriter.Write(p) //nolint:wrapcheck // io.Writer callers compare the writer's own error
}

// response is the reason a failed answer gave, as event attributes.
func (s *statusRecorder) response() map[string]string {
	return responseAttrs(s.status, s.Header(), s.failed.buf.Bytes(), s.failed.tooBig)
}

// Flush implements http.Flusher by delegating to the wrapped
// ResponseWriter, if it supports it — handleDashboardStream's own SSE
// handler type-asserts for this on whatever http.ResponseWriter it's
// handed, and embedding the interface alone doesn't promote a method the
// embedded *value*'s concrete type has but the interface itself doesn't
// declare (an http.ResponseWriter wrapper is exactly this trap; the real
// server's ResponseWriter satisfies Flusher, but wrapping it in a plain
// struct like this one silently hides that from a caller's own type
// assertion unless the wrapper forwards it explicitly, same as this one
// now does).
func (s *statusRecorder) Flush() {
	if f, ok := s.ResponseWriter.(http.Flusher); ok {
		f.Flush()
	}
}

// Unwrap lets http.ResponseController reach the server's own writer.
func (s *statusRecorder) Unwrap() http.ResponseWriter { return s.ResponseWriter }

// backgroundReadHeader marks a read the page makes on its own timer, which a
// hidden or unattended tab keeps making.
const backgroundReadHeader = "X-Background-Read"

// countsAsUse reports whether a signed-in request is someone using the
// dashboard. The stream and the presence report each say so another way, and
// a page's own timed read says nothing about a person.
func countsAsUse(r *http.Request) bool {
	switch r.URL.Path {
	case "/api/v1/dashboard/stream", "/api/v1/presence", clientReportPath:
		return false
	}

	return r.Header.Get(backgroundReadHeader) == ""
}
