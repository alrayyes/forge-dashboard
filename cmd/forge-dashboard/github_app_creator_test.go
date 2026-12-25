package main

import (
	"context"
	"errors"
	"fmt"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type hookInner struct{ err error }

func (hookInner) Convert(context.Context, string) (github.CreatedApp, error) {
	return github.CreatedApp{}, nil
}

func (h hookInner) SetHookConfig(context.Context, int64, string, string, string) error { return h.err }

func TestGitHubAppCreator_SetHookConfigPassesOnOnlyTheFailureCategory(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name string
		err  error
		want string
	}{
		{"unauthorized", &github.HookConfigError{Status: 401}, "bad_credentials"},
		{"not found", &github.HookConfigError{Status: 404}, "not_found"},
		{"unavailable", &github.HookConfigError{Status: 503}, "unavailable"},
		{"network", &github.HookConfigError{}, "network"},
		{"key unreadable", fmt.Errorf("PRIVATE-KEY-TEXT: %w", github.ErrAppKeyInvalid), "bad_credentials"},
		{"unknown", errors.New("PRIVATE-KEY-TEXT"), "other"},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			err := githubAppCreator{inner: hookInner{err: tc.err}}.SetHookConfig(t.Context(), 1, "k", "u", "s")

			require.Error(t, err)
			reason := api.WebhookOther
			if hookErr, ok := errors.AsType[*api.HookConfigError](err); ok {
				reason = hookErr.Reason
			}
			assert.Equal(t, tc.want, string(reason))
			assert.NotContains(t, err.Error(), "PRIVATE-KEY-TEXT")
		})
	}
}
