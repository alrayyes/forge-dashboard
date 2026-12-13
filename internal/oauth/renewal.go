package oauth

import (
	"context"
	"log/slog"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// RenewalStep is which part of renewing a sign-in token failed.
type RenewalStep string

const (
	// RenewalRefresh is asking the forge for a new pair.
	RenewalRefresh RenewalStep = "refresh"
	// RenewalSave is storing the pair the forge answered with.
	RenewalSave RenewalStep = "save"
)

// RenewalFailure is why a sign-in token could not be renewed. It holds only
// fixed words and numbers, never a token or a forge's own text.
type RenewalFailure struct {
	Forge dashboard.Forge
	Step  RenewalStep
	// Kind is what a refresh of the board reports for it.
	Kind dashboard.ForgeErrorKind
	// Status is the token endpoint's HTTP status, 0 when it gave none.
	Status int
	// ErrorCode is the OAuth error code it answered with, empty when none.
	ErrorCode string
	// Fault is how a request that got no response came to none.
	Fault dashboard.Fault
	// SignInDead says the forge refused the refresh token and the link is now
	// marked as needing a sign-in.
	SignInDead bool
}

// RenewalRecorder keeps renewal failures where the owner can read them.
type RenewalRecorder interface {
	RecordRenewalFailure(ctx context.Context, f RenewalFailure)
}

// SetRenewalRecorder records each failed token renewal. Call it before use.
func (g *GitHub) SetRenewalRecorder(r RenewalRecorder) { g.renewals = r }

// SetRenewalRecorder records each failed token renewal. Call it before use.
func (f *Forgejo) SetRenewalRecorder(r RenewalRecorder) { f.renewals = r }

// logRenewalFailure logs f with reason, which the caller has redacted, and
// records it.
func logRenewalFailure(ctx context.Context, recorder RenewalRecorder, f RenewalFailure, reason string) {
	slog.Warn("oauth: could not renew the sign-in token", "forge", f.Forge, "step", f.Step,
		"error_kind", f.Kind, "status", f.Status, "oauth_error", f.ErrorCode, "sign_in_dead", f.SignInDead, "reason", reason)

	if recorder != nil {
		recorder.RecordRenewalFailure(ctx, f)
	}
}

func (s *githubSaver) renewalFailed(ctx context.Context, f RenewalFailure, reason string) {
	f.Forge = dashboard.ForgeGitHub
	logRenewalFailure(ctx, s.g.renewals, f, reason)
}

func (g *guardedSaver) renewalFailed(ctx context.Context, f RenewalFailure, reason string) {
	f.Forge = dashboard.ForgeForgejo
	logRenewalFailure(ctx, g.f.renewals, f, reason)
}
