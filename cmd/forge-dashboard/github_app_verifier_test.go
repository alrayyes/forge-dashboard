package main

import (
	"fmt"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/require"
)

func TestAPIIdentity_AnUnknownAppIsToldApartFromAnUnreachableGitHub(t *testing.T) {
	t.Parallel()

	_, unknown := apiIdentity(github.AppIdentity{}, fmt.Errorf("%w: %w", github.ErrAppUnreachable, github.ErrAppNotFound))
	_, down := apiIdentity(github.AppIdentity{}, github.ErrAppUnreachable)

	require.ErrorIs(t, unknown, api.ErrGitHubAppUnknown)
	require.ErrorIs(t, unknown, api.ErrGitHubAppUnreachable)
	require.NotErrorIs(t, down, api.ErrGitHubAppUnknown)
}
