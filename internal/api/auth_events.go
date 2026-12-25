package api

import (
	"context"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/auth"
	"github.com/alrayyes/forge-dashboard/internal/serverevent"
)

// The steps of signing in and setting up, the subject of an auth event.
const (
	stepSetupCode        = "setup_code"
	stepRegister         = "register"
	stepSignIn           = "sign_in"
	stepSignOut          = "sign_out"
	stepForgeSignInBegin = "forge_sign_in_begin"
	stepForgeSignIn      = "forge_sign_in"
	stepSignInGuard      = "sign_in_guard"
	stepPasskeyAdd       = "passkey_add"
	stepPasskeyRemove    = "passkey_remove"
	stepTokenCreate      = "token_create"
	stepTokenRevoke      = "token_revoke"
	stepConnect          = "connect"
	stepInstallations    = "installations"
	stepAppSave          = "app_save"
	stepAppRemove        = "app_remove"
	stepAppManifest      = "app_manifest"
)

// What a step came to, the code of its event. A redirect that names a failure
// uses the code it sends the browser.
const (
	authDone       = "done"
	authRefused    = "refused"
	authError      = "error"
	authListFailed = "list_failed"
	// authRequested is an install an organisation's owners have yet to allow.
	authRequested = "requested"
)

const (
	providerPasskey = "passkey"
	providerToken   = "token"
	providerUnknown = "unknown"
)

// authEventWindow is how often a repeated failure is recorded. Anyone can make
// a sign-in fail, so without it a flood would push older events out of the log.
const authEventWindow = 5 * time.Minute

// Whether a step that answered with a success, and named no outcome, is one.
const (
	recordSuccess = false
	quietSuccess  = true
)

type authEvents struct {
	sink      EventRecorder
	coalescer *serverevent.Coalescer
}

func newAuthEvents(sink EventRecorder, now func() time.Time) *authEvents {
	if sink == nil {
		return nil
	}

	if now == nil {
		now = time.Now
	}

	return &authEvents{sink: sink, coalescer: serverevent.NewCoalescer(sink, authEventWindow, now)}
}

// record stores e. Everything but a success is coalesced.
func (a *authEvents) record(ctx context.Context, e serverevent.Event) {
	// The recorder is a buffer that never blocks and never fails.
	ctx = context.WithoutCancel(ctx)
	if e.Code == authDone {
		_ = a.sink.Record(ctx, e)

		return
	}

	_ = a.coalescer.Record(ctx, e.Subject+" "+e.Attrs["provider"]+" "+e.Code, e)
}

// recordAuthFailure records a failure no request's answer shows.
func recordAuthFailure(ctx context.Context, deps Deps, step, provider, code string) {
	if deps.authEvents == nil {
		return
	}

	actor := "anonymous"
	if u, ok := auth.UserFromContext(ctx); ok {
		actor = u.Username
	}

	deps.authEvents.record(ctx, serverevent.Event{
		Type: serverevent.TypeAuth, Severity: serverevent.SeverityWarn, Subject: step, Code: code, Actor: actor,
		Attrs: map[string]string{"provider": provider},
	})
}

type authOutcome struct{ code, actor, issuer string }

type authOutcomeKey struct{}

// setAuthOutcome names what the request's step came to, where the status of the
// answer doesn't say. code is always one of a fixed list.
func setAuthOutcome(ctx context.Context, code string) {
	if o, ok := ctx.Value(authOutcomeKey{}).(*authOutcome); ok {
		o.code = code
	}
}

// maxIssuer bounds what an event keeps of an issuer, which is the caller's text.
const maxIssuer = 200

// setAuthIssuer keeps the issuer a forge's callback named (RFC 9207), so the
// real values can be read after a sign-in: "none" when it named none, and
// "other" for anything not shaped like one. Anyone can write the parameter.
func setAuthIssuer(ctx context.Context, iss string) {
	o, ok := ctx.Value(authOutcomeKey{}).(*authOutcome)
	if !ok {
		return
	}

	switch {
	case iss == "":
		o.issuer = "none"
	case isIssuer(iss):
		o.issuer = iss
	default:
		o.issuer = "other"
	}
}

// isIssuer says whether iss is a short http(s) address of visible ASCII with no
// user info, query or fragment, which is all RFC 9207 lets an issuer be.
func isIssuer(iss string) bool {
	if len(iss) > maxIssuer || strings.ContainsFunc(iss, func(r rune) bool { return r <= ' ' || r > '~' }) {
		return false
	}

	u, err := url.Parse(iss)

	return err == nil && (u.Scheme == "https" || u.Scheme == "http") && u.Host != "" &&
		u.User == nil && !strings.ContainsAny(iss, "?#")
}

// setAuthActor names the account of a step taken before there was a session.
func setAuthActor(ctx context.Context, username string) {
	if o, ok := ctx.Value(authOutcomeKey{}).(*authOutcome); ok {
		o.actor = username
	}
}

// setAuthActorOwner names the owner, the only account a forge sign-in can be.
func setAuthActorOwner(ctx context.Context, store *auth.Store) {
	if owner, err := store.Owner(ctx); err == nil {
		setAuthActor(ctx, owner.Username)
	}
}

func fixedProvider(name string) func(*http.Request) string {
	return func(*http.Request) string { return name }
}

// forgeOfPath is the forge a begin names. The path is the caller's text, so
// only the two known names are kept.
func forgeOfPath(r *http.Request) string {
	switch forge := r.PathValue("forge"); forge {
	case githubForge, forgejoForge:
		return forge
	default:
		return providerUnknown
	}
}

// authStep records what next came to as an auth event of step. The event keeps
// the step, the outcome, the provider, the account, the request id and, for a
// forge sign-in's callback, the issuer it named: nothing else of the path, the
// query or the body.
//
// An anonymous request's event stands for it, even when coalesced away, so a
// flood adds no request events either.
func (deps Deps) authStep(step string, provider func(*http.Request) string, quiet bool, next http.Handler) http.Handler {
	if deps.authEvents == nil {
		return next
	}

	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		outcome := &authOutcome{}
		if u, ok := auth.UserFromContext(r.Context()); ok {
			outcome.actor = u.Username
		}

		r = r.WithContext(context.WithValue(r.Context(), authOutcomeKey{}, outcome))
		answer := &statusRecorder{ResponseWriter: w, status: http.StatusOK}

		next.ServeHTTP(answer, r)

		code := outcome.code
		if code == "" {
			code = outcomeOfStatus(answer.status, quiet)
		}

		if code == "" {
			return
		}

		severity := severityOfOutcome(code, answer.status)

		actor := outcome.actor
		if actor == "" {
			actor = "anonymous"
			markOwnEvent(r.Context())
		}

		attrs := map[string]string{"provider": provider(r)}
		if requestID := w.Header().Get(requestIDHeader); requestID != "" {
			attrs["request_id"] = requestID
		}

		if outcome.issuer != "" {
			attrs["issuer"] = outcome.issuer
		}

		deps.authEvents.record(r.Context(), serverevent.Event{
			Type: serverevent.TypeAuth, Severity: severity, Subject: step, Method: knownMethod(r.Method),
			Status: answer.status, DurationMS: time.Since(start).Milliseconds(), Code: code, Actor: actor, Attrs: attrs,
		})
	})
}

// severityOfOutcome ranks a step's event. A server failure is an error, so a
// read of errors alone still finds it.
func severityOfOutcome(code string, status int) serverevent.Severity {
	switch {
	case status >= http.StatusInternalServerError:
		return serverevent.SeverityError
	case code == authDone:
		return serverevent.SeverityInfo
	default:
		return serverevent.SeverityWarn
	}
}

func outcomeOfStatus(status int, quiet bool) string {
	switch {
	case status == http.StatusTooManyRequests:
		return loginErrRateLimited
	case status >= http.StatusInternalServerError:
		return authError
	case status >= http.StatusBadRequest:
		return authRefused
	case quiet:
		return ""
	default:
		return authDone
	}
}
