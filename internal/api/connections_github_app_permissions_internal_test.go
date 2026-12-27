package api

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
)

type failingVerifier struct{}

func (failingVerifier) VerifyClientID(context.Context, string, string) (GitHubAppIdentity, error) {
	return GitHubAppIdentity{}, errors.New("not asked in this test")
}

func (failingVerifier) Verify(context.Context, int64, string) (GitHubAppIdentity, error) {
	return GitHubAppIdentity{}, ErrGitHubAppUnreachable
}

type okVerifier struct{}

func (okVerifier) VerifyClientID(context.Context, string, string) (GitHubAppIdentity, error) {
	return GitHubAppIdentity{}, errors.New("not asked in this test")
}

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

// An account permission is the signed-in person's to grant, so no installation
// ever holds it, and none is asked to accept it.
func TestAcceptedPermissions_NoInstallationLacksAnAccountPermission(t *testing.T) {
	t.Parallel()

	assert.Contains(t, missingAppPermissions(nil), GitHubAppPermission{Name: "plan", Required: "read", Granted: "none", Optional: true})
	for _, kind := range []string{accountPerson, "Organization"} {
		for _, p := range missingAppPermissions(acceptedPermissions(InstallationGrant{AccountType: kind})) {
			assert.NotEqual(t, "plan", p.Name, kind)
		}
	}
}

func TestCheckSavedAppPermissions_WithoutNewMux_AFailedReadDoesNotPanic(t *testing.T) {
	t.Parallel()

	deps := Deps{GitHubAppVerifier: failingVerifier{}}

	assert.NotPanics(t, func() {
		assert.Nil(t, checkSavedAppPermissions(t.Context(), deps, 1, "key"))
	})
}

// liveContextVerifier fails when the context it is handed is already done, like
// a GitHub client that honours the bound.
type liveContextVerifier struct{}

func (liveContextVerifier) VerifyClientID(context.Context, string, string) (GitHubAppIdentity, error) {
	return GitHubAppIdentity{}, errors.New("not asked in this test")
}

func (liveContextVerifier) Verify(ctx context.Context, _ int64, _ string) (GitHubAppIdentity, error) {
	if ctx.Err() != nil {
		return GitHubAppIdentity{}, ErrGitHubAppUnreachable
	}

	return GitHubAppIdentity{}, nil
}

func TestPermissionCheckBound_ZeroIsTheFiveSecondDefault(t *testing.T) {
	t.Parallel()

	assert.Equal(t, 5*time.Second, permissionCheckBound(0))
}

func TestPermissionCheckBound_NegativeIsTheFiveSecondDefault(t *testing.T) {
	t.Parallel()

	assert.Equal(t, 5*time.Second, permissionCheckBound(-time.Second))
}

func TestPermissionCheckBound_APositiveValueIsKept(t *testing.T) {
	t.Parallel()

	assert.Equal(t, 50*time.Millisecond, permissionCheckBound(50*time.Millisecond))
}

func TestCheckSavedAppPermissions_ANegativeTimeoutDoesNotExpireTheReadAtOnce(t *testing.T) {
	t.Parallel()

	deps := Deps{GitHubAppVerifier: liveContextVerifier{}, PermissionCheckTimeout: -time.Second}

	assert.NotNil(t, checkSavedAppPermissions(t.Context(), deps, 1, "key"), "the read was checked")
}

func TestPermissionOutage_ANilOutageWarnsOnEveryFailure(t *testing.T) {
	t.Parallel()

	var outage *permissionOutage

	assert.True(t, outage.failed(), "first failure")
	assert.True(t, outage.failed(), "second failure")
}
