package auth

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"

	"github.com/alrayyes/forge-dashboard/internal/logmask"
)

// logAuthFailure says why an auth check answered 500, with the id the access
// log puts on the same request. The credential itself is never logged: the
// path has no query, and the store's error is masked like the access log's.
func logAuthFailure(w http.ResponseWriter, r *http.Request, what string, err error) {
	if ClientGone(r.Context(), err) {
		slog.DebugContext(r.Context(), what+": the client went away", "path", r.URL.Path, "request_id", w.Header().Get("X-Request-Id"))

		return
	}
	slog.ErrorContext(r.Context(), what, "method", r.Method, "path", r.URL.Path, "request_id", w.Header().Get("X-Request-Id"), "error", logmask.Text(err.Error()))
}

// ClientGone reports whether err only says the client cancelled the request: the
// error is context.Canceled and the request's own context is cancelled too. A
// store that cancelled its own work, or a deadline running out, is a failure
// and returns false (#8424).
func ClientGone(ctx context.Context, err error) bool {
	return errors.Is(err, context.Canceled) && errors.Is(ctx.Err(), context.Canceled)
}

type contextKey int

const (
	userContextKey contextKey = iota
	accessLogUsernameKey
	noPasskeyKey
)

// UserFromContext returns the authenticated user a RequireAuth-wrapped
// handler is running for. Only ever called from inside such a handler, so
// the zero value (found false) means RequireAuth itself has a bug, not a
// condition a caller needs to handle gracefully.
func UserFromContext(ctx context.Context) (*User, bool) {
	u, ok := ctx.Value(userContextKey).(*User)

	return u, ok
}

// WithAccessLogUsername returns a context carrying a pointer RequireAuth
// fills in with the resolved username, once it resolves one, plus that
// same pointer for the caller to read back later (#371).
//
// An access-log middleware has to wrap outside RequireAuth — a rejected or
// unauthenticated request still needs logging — so by the time it can log
// anything, whatever RequireAuth put in *its own* request's context is
// already gone: r.WithContext returns a new *http.Request rather than
// mutating the caller's, so a value added deeper in the chain never
// becomes visible on the outer handler's own (now-stale) request. What
// does survive the round trip is a pointer carried through that context:
// writing to what it points at is visible to anyone still holding the
// same pointer, however many WithContext copies sit in between — which is
// exactly what the caller here keeps hold of.
func WithAccessLogUsername(ctx context.Context) (context.Context, *string) {
	slot := new(string)

	return context.WithValue(ctx, accessLogUsernameKey, slot), slot
}

// RequireAuth wraps next so it only ever runs for a request carrying a
// valid, unexpired session cookie or a valid personal API token
// (Authorization: Bearer <token>) — everyone else gets a 401 JSON body,
// never the handler underneath. Cookie checked first, Bearer as the
// fallback: the common case (a browser) never pays for a second lookup,
// and a script sending both would be unusual enough that "cookie wins"
// is a fine tiebreak rather than something worth its own rule.
func RequireAuth(store *Store) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			var (
				u   *User
				err error
			)
			if token, ok := SessionToken(r); ok {
				u, err = store.UserForSession(r.Context(), token)
			} else if token, ok := BearerToken(r); ok {
				u, err = store.UserForAPIToken(r.Context(), token)
			} else {
				unauthorized(w)

				return
			}

			if err != nil {
				if !errors.Is(err, ErrNotFound) {
					logAuthFailure(w, r, "session or token lookup failed", err)
					http.Error(w, "internal error", http.StatusInternalServerError)

					return
				}
				unauthorized(w)

				return
			}

			if slot, ok := r.Context().Value(accessLogUsernameKey).(*string); ok {
				*slot = u.Username
			}

			ctx := context.WithValue(r.Context(), userContextKey, u)
			next.ServeHTTP(w, r.WithContext(ctx))
		})
	}
}

// RequireSession is RequireAuth for what belongs to the browser alone, such as
// its saved filters and some changes to the account:
// only a session cookie gets in, and a personal API token is answered with a
// 403 rather than being treated as the user at a keyboard (#1000). A request
// with no credentials at all still gets the same 401 as everywhere else.
func RequireSession(store *Store) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		authed := RequireAuth(store)(next)

		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if _, ok := SessionToken(r); !ok {
				if _, bearer := BearerToken(r); bearer {
					w.Header().Set("Content-Type", "application/json")
					w.WriteHeader(http.StatusForbidden)
					_ = json.NewEncoder(w).Encode(map[string]string{"error": "this endpoint is for a signed-in browser session, not an API token"})

					return
				}
			}

			authed.ServeHTTP(w, r)
		})
	}
}

// RequirePasskeySession is RequireAuth for the actions that change how the
// owner signs in or what is connected: a session that began with a forge
// account is refused with a 403 and the code passkey_required, so a stolen
// forge session can neither make itself permanent nor cut the owner off. A
// personal API token and a passkey session pass as under RequireAuth.
func RequirePasskeySession(store *Store) func(http.Handler) http.Handler {
	return guardForgeSession(store, func(w http.ResponseWriter, _ *http.Request, _ http.Handler) {
		WritePasskeyRequired(w)
	})
}

// RequirePasskeySessionOnceRegistered is RequirePasskeySession with one
// exception: while no passkey is registered a forge session gets through, for
// what the owner could otherwise never do again, adding a passkey and
// disconnecting a forge. The request is marked (OnlyWhileNoPasskey), and the
// write it leads to must check again in its own transaction.
func RequirePasskeySessionOnceRegistered(store *Store) func(http.Handler) http.Handler {
	return guardForgeSession(store, func(w http.ResponseWriter, r *http.Request, next http.Handler) {
		registered, err := store.HasPasskey(r.Context())
		if err != nil {
			logAuthFailure(w, r, "passkey lookup failed", err)
			http.Error(w, "internal error", http.StatusInternalServerError)

			return
		}
		if registered {
			WritePasskeyRequired(w)

			return
		}

		next.ServeHTTP(w, r.WithContext(context.WithValue(r.Context(), noPasskeyKey, true)))
	})
}

// OnlyWhileNoPasskey reports whether this request may change anything only
// while no passkey is registered (see RequirePasskeySessionOnceRegistered).
func OnlyWhileNoPasskey(ctx context.Context) bool {
	only, _ := ctx.Value(noPasskeyKey).(bool)

	return only
}

// WritePasskeyRequired answers 403 with the code passkey_required.
func WritePasskeyRequired(w http.ResponseWriter) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusForbidden)
	_ = json.NewEncoder(w).Encode(map[string]string{
		"error": "sign in with a passkey to do this",
		"code":  "passkey_required",
	})
}

// guardForgeSession is RequireAuth with forge handling the requests of a
// session that began with a forge account.
func guardForgeSession(store *Store, forge func(http.ResponseWriter, *http.Request, http.Handler)) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		// RequireAuth runs first, so an expired or unknown session is a plain
		// 401 and only a live forge session reaches the kind check.
		return RequireAuth(store)(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if token, ok := SessionToken(r); ok {
				kind, err := store.SessionKind(r.Context(), token)
				if err != nil {
					logAuthFailure(w, r, "session kind lookup failed", err)
					http.Error(w, "internal error", http.StatusInternalServerError)

					return
				}

				if kind == SessionForge {
					forge(w, r, next)

					return
				}
			}

			next.ServeHTTP(w, r)
		}))
	}
}

func unauthorized(w http.ResponseWriter) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusUnauthorized)
	_ = json.NewEncoder(w).Encode(map[string]string{"error": "not authenticated"})
}
