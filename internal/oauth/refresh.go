package oauth

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"golang.org/x/oauth2"
)

var (
	errRefresh        = errors.New("oauth: refresh token")
	errNoRefreshToken = errors.New("oauth: no refresh token stored")
)

// Saver persists a token pair. The settings store implements it per forge.
type Saver interface {
	Save(ctx context.Context, token *oauth2.Token) error
}

// Rejecter is a Saver that is told when the forge refused the refresh token
// itself, so the owner can be told to sign in again.
type Rejecter interface {
	Rejected(ctx context.Context) error
}

// renewalReporter is a Saver that is told why a token could not be renewed.
type renewalReporter interface {
	renewalFailed(ctx context.Context, f RenewalFailure, reason string)
}

// superseder is a Saver that knows when a newer pair took its pair's place. A
// renewal that fails after that is not reported: the request moves to the new
// pair (#7214).
type superseder interface {
	superseded() bool
}

// settler is a Saver that waits out whatever may be replacing its pair, before
// a failed refresh is judged.
type settler interface {
	settle()
}

// renewalRepeat is how long the same renewal failure is reported once only:
// every request asks for the token, so a lasting one would otherwise fill the
// log.
const renewalRepeat = 5 * time.Minute

// renewalError is a token that could not be renewed. Its text is safe to log
// and its cause stays reachable through errors.Is.
type renewalError struct {
	kind  dashboard.ForgeErrorKind
	fault dashboard.Fault
	text  string
	cause error
}

func (e *renewalError) Error() string { return e.text }

func (e *renewalError) Unwrap() []error { return []error{errRefresh, e.cause} }

// tokenError is the error a read that needs the user's token fails with when
// there is none. It stays an ErrAccount and tells a refresh why it failed.
func tokenError(err error) error {
	kind, fault := dashboard.ForgeErrorUnknown, dashboard.Fault("")
	if re, ok := errors.AsType[*renewalError](err); ok {
		kind, fault = re.kind, re.fault
	}

	return &dashboard.ClientError{Kind: kind, Fault: fault, TokenNotRenewed: true, Err: fmt.Errorf("%w: no usable token: %w", ErrAccount, err)}
}

// bearerError is the error a request that was to carry the token fails with.
// A failed renewal says why, so a forge client reports a refused sign-in as
// that and not as a forge it couldn't reach. Anything else is left as it is.
func bearerError(err error) error {
	re, ok := errors.AsType[*renewalError](err)
	if !ok {
		return err
	}

	return &dashboard.ClientError{Kind: re.kind, Fault: re.fault, TokenNotRenewed: true, Err: err}
}

// Source hands out a valid access token, refreshing it when it expires and
// saving the new pair before anyone uses it. Refresh tokens rotate (GitHub
// invalidates the old pair on every refresh), so the pair that isn't saved is
// the pair that locks the owner out. One lock serialises refreshes, so two
// callers never spend the same refresh token.
type Source struct {
	ctx   context.Context //nolint:containedctx // oauth2 takes the context at construction for its refresh calls.
	cfg   oauth2.Config
	saver Saver

	mu      sync.Mutex
	current *oauth2.Token
	unsaved bool
	// reported and reportedAt are the last failure told to the saver.
	reported   RenewalFailure
	reportedAt time.Time
}

// NewSource starts from the stored token. ctx carries the HTTP client used to
// reach the forge's token endpoint.
func NewSource(ctx context.Context, cfg oauth2.Config, stored *oauth2.Token, saver Saver) *Source {
	return &Source{ctx: ctx, cfg: cfg, current: stored, saver: saver}
}

// Token returns a valid access token. If a refresh succeeded but saving the
// pair failed, the new pair stays in memory and the save is retried on the
// next call, and the error is returned until it lands.
func (s *Source) Token() (*oauth2.Token, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	if !s.current.Valid() {
		if s.current.RefreshToken == "" {
			return nil, s.refreshFailed(errNoRefreshToken)
		}

		fresh, err := s.cfg.TokenSource(withClient(s.ctx), s.current).Token()
		if err != nil {
			return nil, s.refreshFailed(err)
		}

		s.current, s.unsaved = fresh, true
	}

	if s.unsaved {
		if err := s.saver.Save(s.ctx, s.current); err != nil {
			return nil, s.saveFailed(err)
		}

		s.unsaved = false
	}

	s.reported, s.reportedAt = RenewalFailure{}, time.Time{}

	return s.current, nil
}

// refreshFailed marks a refused link and reports err, the failed refresh.
func (s *Source) refreshFailed(err error) error {
	if saver, ok := s.saver.(settler); ok {
		saver.settle()
	}

	f := RenewalFailure{Step: RenewalRefresh, Kind: dashboard.ForgeErrorUnknown, Fault: dashboard.FaultOf(err)}
	reason := transportReason(err)

	re, answered := errors.AsType[*oauth2.RetrieveError](err)
	if answered {
		reason = redact(err)
		if re.Response != nil {
			f.Status = re.Response.StatusCode
		}

		if errorCode.MatchString(re.ErrorCode) {
			f.ErrorCode = re.ErrorCode
		}
	}

	switch {
	case errors.Is(err, errNoRefreshToken):
		f.Kind, reason = dashboard.ForgeErrorSigninExpired, errNoRefreshToken.Error()
	case refreshRejected(err):
		f.Kind = dashboard.ForgeErrorSigninExpired
		if rejecter, ok := s.saver.(Rejecter); ok {
			// Best effort: the refresh error is the one the caller needs.
			f.SignInDead = rejecter.Rejected(s.ctx) == nil
		}
	case f.Status >= http.StatusInternalServerError:
		f.Kind = dashboard.ForgeErrorUnreachable
	case f.Status == http.StatusTooManyRequests:
		f.Kind = dashboard.ForgeErrorRateLimited
	case f.ErrorCode == "invalid_client" || f.ErrorCode == "incorrect_client_credentials":
		f.Kind = dashboard.ForgeErrorUnauthorized
	case !answered && isTransport(err):
		f.Kind = dashboard.ForgeErrorUnreachable
	}

	s.report(f, reason)

	return &renewalError{kind: f.Kind, fault: f.Fault, text: errRefresh.Error() + ": " + redact(err), cause: err}
}

// saveFailed reports a rotated pair that could not be stored. A link ended
// meanwhile is the owner's own doing, not a failure.
func (s *Source) saveFailed(err error) error {
	reason := s.scrub(err.Error())
	if !errors.Is(err, errDisconnected) {
		s.report(RenewalFailure{Step: RenewalSave, Kind: dashboard.ForgeErrorUnknown}, reason)
	}

	return &renewalError{kind: dashboard.ForgeErrorUnknown, text: "oauth: save refreshed token: " + reason, cause: err}
}

// scrub takes the pair and the client secret out of text.
func (s *Source) scrub(text string) string {
	for _, secret := range []string{s.current.AccessToken, s.current.RefreshToken, s.cfg.ClientSecret} {
		if secret != "" {
			text = strings.ReplaceAll(text, secret, "[redacted]")
		}
	}

	return text
}

func (s *Source) report(f RenewalFailure, reason string) {
	if old, ok := s.saver.(superseder); ok && old.superseded() {
		return
	}

	reporter, ok := s.saver.(renewalReporter)
	if !ok || (f == s.reported && time.Since(s.reportedAt) < renewalRepeat) {
		return
	}

	s.reported, s.reportedAt = f, time.Now()
	reporter.renewalFailed(s.ctx, f, reason)
}

// isTransport reports whether err is a request that got no usable answer, as
// opposed to an answer that made no sense.
func isTransport(err error) bool {
	_, ok := errors.AsType[*url.Error](err)

	return ok || dashboard.FaultOf(err) != ""
}

// refreshRejected reports whether the forge answered that this refresh token
// is dead: the error code invalid_grant, bad_refresh_token (GitHub sends it
// with status 200) or unauthorized_client (Forgejo's answer for a token it has
// retired or can't parse), or a bare 400 or 401 that names no code. Any other
// code is left alone on purpose: invalid_client, for one, means the
// dashboard's own client id or secret is wrong, which signing in again does not
// fix. A server error, a rate limit or no answer at all says nothing about the
// token either.
func refreshRejected(err error) bool {
	re, ok := errors.AsType[*oauth2.RetrieveError](err)
	if !ok {
		return false
	}

	switch re.ErrorCode {
	case "invalid_grant", "bad_refresh_token", "unauthorized_client":
		return true
	case "":
		return re.Response != nil && (re.Response.StatusCode == http.StatusBadRequest || re.Response.StatusCode == http.StatusUnauthorized)
	default:
		return false
	}
}
