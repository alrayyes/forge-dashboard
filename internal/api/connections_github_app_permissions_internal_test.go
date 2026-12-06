package api

import (
	"context"
	"testing"

	"github.com/stretchr/testify/assert"
)

type failingVerifier struct{}

func (failingVerifier) Verify(context.Context, int64, string) (GitHubAppIdentity, error) {
	return GitHubAppIdentity{}, ErrGitHubAppUnreachable
}

type okVerifier struct{}

func (okVerifier) Verify(context.Context, int64, string) (GitHubAppIdentity, error) {
	return GitHubAppIdentity{}, nil
}

func TestCheckSavedAppPermissions_WithoutNewMux_ASuccessfulReadDoesNotPanic(t *testing.T) {
	t.Parallel()

	deps := Deps{GitHubAppVerifier: okVerifier{}}

	assert.NotPanics(t, func() {
		assert.NotEmpty(t, checkSavedAppPermissions(t.Context(), deps, 1, "key"))
	})
}

func TestMissingAppPermissions_AnAdminGrantOfEveryRequiredPermissionLacksNone(t *testing.T) {
	t.Parallel()

	granted := map[string]string{}
	for _, want := range requiredAppPermissions {
		granted[want.name] = "admin"
	}

	assert.Empty(t, missingAppPermissions(granted))
}

func TestCheckSavedAppPermissions_WithoutNewMux_AFailedReadDoesNotPanic(t *testing.T) {
	t.Parallel()

	deps := Deps{GitHubAppVerifier: failingVerifier{}}

	assert.NotPanics(t, func() {
		assert.Nil(t, checkSavedAppPermissions(t.Context(), deps, 1, "key"))
	})
}
