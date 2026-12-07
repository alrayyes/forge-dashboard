package api

import (
	"bytes"
	"context"
	"log/slog"
	"strings"
	"testing"
	"time"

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

// liveContextVerifier fails when the context it is handed is already done, like
// a GitHub client that honours the bound.
type liveContextVerifier struct{}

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

// flakyVerifier fails while err is set, and counts the asks.
type flakyVerifier struct {
	err   error
	asked int
}

func (v *flakyVerifier) Verify(context.Context, int64, string) (GitHubAppIdentity, error) {
	v.asked++

	if v.err != nil {
		return GitHubAppIdentity{}, v.err
	}

	return GitHubAppIdentity{Name: "An App"}, nil
}

// nameWarnings counts the warnings fn logs. The logger is process-wide, so
// the tests using it are not parallel.
func nameWarnings(fn func()) int {
	var buf bytes.Buffer

	prev := slog.Default()
	slog.SetDefault(slog.New(slog.NewTextHandler(&buf, nil)))

	defer slog.SetDefault(prev)

	fn()

	return strings.Count(buf.String(), "could not read the app's name")
}

func TestAppNames_AFailureRepeatedThroughAnOutageWarnsOnce(t *testing.T) {
	now := time.Unix(1_000_000, 0)
	names := newAppNames(func() time.Time { return now })
	verifier := &flakyVerifier{err: ErrGitHubAppUnreachable}
	deps := Deps{GitHubAppVerifier: verifier}

	warned := nameWarnings(func() {
		names.nameOf(t.Context(), deps, 1, "key")

		now = now.Add(appNameRetry + time.Second)

		names.nameOf(t.Context(), deps, 1, "key")
	})

	assert.Equal(t, 2, verifier.asked, "both lookups ran")
	assert.Equal(t, 1, warned)
}

func TestAppNames_ASuccessEndsTheOutageSoTheNextFailureWarnsAgain(t *testing.T) {
	now := time.Unix(1_000_000, 0)
	names := newAppNames(func() time.Time { return now })
	verifier := &flakyVerifier{err: ErrGitHubAppUnreachable}
	deps := Deps{GitHubAppVerifier: verifier}

	warned := nameWarnings(func() {
		names.nameOf(t.Context(), deps, 1, "key")

		now = now.Add(appNameRetry + time.Second)
		verifier.err = nil

		names.nameOf(t.Context(), deps, 1, "key")

		now = now.Add(appNameTTL + time.Second)
		verifier.err = ErrGitHubAppUnreachable

		names.nameOf(t.Context(), deps, 1, "key")
	})

	assert.Equal(t, 3, verifier.asked)
	assert.Equal(t, 2, warned, "one per outage")
}

func TestAppNames_EachAppWarnsForItsOwnOutage(t *testing.T) {
	now := time.Unix(1_000_000, 0)
	names := newAppNames(func() time.Time { return now })
	deps := Deps{GitHubAppVerifier: &flakyVerifier{err: ErrGitHubAppUnreachable}}

	warned := nameWarnings(func() {
		names.nameOf(t.Context(), deps, 1, "key")
		names.nameOf(t.Context(), deps, 2, "key")

		now = now.Add(appNameRetry + time.Second)

		names.nameOf(t.Context(), deps, 1, "key")
		names.nameOf(t.Context(), deps, 2, "key")
	})

	assert.Equal(t, 2, warned)
}

func TestNameOutage_ANilOutageWarnsOnEveryFailure(t *testing.T) {
	t.Parallel()

	var outage *nameOutage

	assert.True(t, outage.failed(), "first failure")
	assert.True(t, outage.failed(), "second failure")
}
