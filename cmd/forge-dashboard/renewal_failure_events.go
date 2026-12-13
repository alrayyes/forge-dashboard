package main

import (
	"context"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/oauth"
	"github.com/alrayyes/forge-dashboard/internal/serverevent"
)

// renewalFailureEvents records why a sign-in token could not be renewed, from
// the fixed words and numbers the connection hands over.
type renewalFailureEvents struct{ sink serverevent.Sink }

func (r renewalFailureEvents) RecordRenewalFailure(ctx context.Context, f oauth.RenewalFailure) {
	attrs := map[string]string{"forge": string(f.Forge), "step": string(f.Step)}
	if f.ErrorCode != "" {
		attrs["oauthError"] = f.ErrorCode
	}

	if f.Fault != "" {
		attrs["fault"] = string(f.Fault)
	}

	if f.SignInDead {
		attrs["signInDead"] = "true"
	}

	// Best effort: a lost row must not fail the request that wanted the token.
	_ = r.sink.Record(ctx, serverevent.Event{
		At: time.Now(), Type: serverevent.TypeForgeCall, Severity: serverevent.SeverityWarn,
		Subject: "token_refresh", Status: f.Status, Code: string(f.Kind), Attrs: attrs,
	})
}
