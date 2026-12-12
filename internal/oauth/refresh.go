package oauth

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"sync"

	"golang.org/x/oauth2"
)

var errRefresh = errors.New("oauth: refresh token")

// Saver persists a token pair. The settings store implements it per forge.
type Saver interface {
	Save(ctx context.Context, token *oauth2.Token) error
}

// Rejecter is a Saver that is told when the forge refused the refresh token
// itself, so the owner can be told to sign in again.
type Rejecter interface {
	Rejected(ctx context.Context) error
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
		fresh, err := s.cfg.TokenSource(withClient(s.ctx), s.current).Token()
		if err != nil {
			if rejecter, ok := s.saver.(Rejecter); ok && refreshRejected(err) {
				// Best effort: the refresh error is the one the caller needs.
				_ = rejecter.Rejected(s.ctx)
			}

			return nil, fmt.Errorf("%w: %s", errRefresh, redact(err))
		}

		s.current, s.unsaved = fresh, true
	}

	if s.unsaved {
		if err := s.saver.Save(s.ctx, s.current); err != nil {
			return nil, fmt.Errorf("oauth: save refreshed token: %w", err)
		}

		s.unsaved = false
	}

	return s.current, nil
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
