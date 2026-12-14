package main

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/oauth"
	"github.com/alrayyes/forge-dashboard/internal/serverevent"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestRenewalFailureEvents(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct {
		failure oauth.RenewalFailure
		code    string
		status  int
		attrs   map[string]string
	}{
		"a refused refresh token": {
			failure: oauth.RenewalFailure{Forge: dashboard.ForgeGitHub, Step: oauth.RenewalRefresh, Kind: dashboard.ForgeErrorSigninExpired, Status: 200, ErrorCode: "bad_refresh_token", SignInDead: true},
			code:    "signin_expired", status: 200,
			attrs: map[string]string{"forge": "github", "step": "refresh", "oauthError": "bad_refresh_token", "signInDead": "true"},
		},
		"no answer": {
			failure: oauth.RenewalFailure{Forge: dashboard.ForgeForgejo, Step: oauth.RenewalRefresh, Kind: dashboard.ForgeErrorUnreachable, Fault: dashboard.FaultRefused},
			code:    "unreachable",
			attrs:   map[string]string{"forge": "forgejo", "step": "refresh", "fault": "refused"},
		},
		"a pair that can't be saved": {
			failure: oauth.RenewalFailure{Forge: dashboard.ForgeGitHub, Step: oauth.RenewalSave, Kind: dashboard.ForgeErrorUnknown},
			code:    "unknown",
			attrs:   map[string]string{"forge": "github", "step": "save"},
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			c := &captured{}

			renewalFailureEvents{c}.RecordRenewalFailure(t.Context(), tc.failure)

			require.Len(t, c.events, 1)
			e := c.events[0]
			assert.Equal(t, serverevent.TypeForgeCall, e.Type)
			assert.Equal(t, serverevent.SeverityWarn, e.Severity)
			assert.Equal(t, "token_refresh", e.Subject)
			assert.Equal(t, tc.code, e.Code)
			assert.Equal(t, tc.status, e.Status)
			assert.Equal(t, tc.attrs, e.Attrs)
		})
	}
}
