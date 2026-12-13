package api_test

import (
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/stretchr/testify/assert"
)

// Creating a different App removes the old sign-in. When GitHub did not
// confirm revoking its grant, the way back to Settings has to say so (#7210).
func TestGitHubAppManifest_Created_SaysWhenTheOldGrantWasNotRevoked(t *testing.T) {
	t.Parallel()

	yes, no := true, false

	for name, tc := range map[string]struct {
		applied api.GitHubAppApplied
		hookErr error
		failed  bool
		want    string
	}{
		"refused": {
			applied: api.GitHubAppApplied{SignInRemoved: true, Revoked: &no},
			want:    "/settings.html?revoke=not_confirmed#connections",
		},
		"never asked": {
			applied: api.GitHubAppApplied{SignInRemoved: true},
			want:    "/settings.html?revoke=not_tried#connections",
		},
		"with the app not applied": {
			applied: api.GitHubAppApplied{SignInRemoved: true, Revoked: &no},
			failed:  true,
			want:    "/settings.html?error=apply_failed&forge=github&revoke=not_confirmed#connections",
		},
		"revoked": {
			applied: api.GitHubAppApplied{SignInRemoved: true, Revoked: &yes},
			want:    "/settings.html#connections",
		},
		"no linked sign-in": {
			applied: api.GitHubAppApplied{Revoked: &no},
			want:    "/settings.html#connections",
		},
		"with the webhook not set": {
			applied: api.GitHubAppApplied{SignInRemoved: true, Revoked: &no},
			hookErr: assert.AnError,
			want:    "/settings.html?revoke=not_confirmed&webhook=not_set#connections",
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			f := newManifestFixture(t, boardOrigin, func(d *api.Deps) {
				if tc.failed {
					d.DisconnectTimeout = time.Nanosecond // the source rebuild fails
				}
			})
			f.runtime.applied = tc.applied
			f.creator.hookErr = tc.hookErr
			state := stateOf(t, f.start(t, `{"webhook":true,"returnTo":"settings"}`).PostURL)

			resp := f.created(t, f.cookie, "code=c&state="+state) //nolint:bodyclose // the helper closes the body in t.Cleanup

			assert.Equal(t, tc.want, resp.Header.Get("Location"))
		})
	}
}
