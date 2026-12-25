package oauth_test

import (
	"bytes"
	"context"
	"log/slog"
	"net/http"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/oauth"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// A sign-in that lands while the old pair is being refreshed retires that pair.
// The refresh then fails, the request succeeds with the new pair, and there is
// nothing to warn the owner about (#7214).
//
// Not parallel: it swaps the process's logger.
func TestForgejo_Bearer_AFailedRefreshIsReportedOnlyWithoutANewerPair(t *testing.T) {
	for name, tc := range map[string]struct {
		signIn bool
		refuse func(http.ResponseWriter) // nil refuses the retired token
		report bool
	}{
		"a sign-in retired the pair":     {signIn: true},
		"a sign-in and a busy forge":     {signIn: true, refuse: answer(http.StatusServiceUnavailable, ``)},
		"no newer pair":                  {refuse: answer(http.StatusBadRequest, `{"error":"invalid_grant"}`), report: true},
		"no newer pair and a busy forge": {refuse: answer(http.StatusServiceUnavailable, ``), report: true},
	} {
		t.Run(name, func(t *testing.T) {
			var logs bytes.Buffer
			previous := slog.Default()
			slog.SetDefault(slog.New(slog.NewTextHandler(&logs, nil)))
			t.Cleanup(func() { slog.SetDefault(previous) })

			conn, forge, store := signingIn(t, expired("access-1", "refresh-1"))
			recorded := &renewals{}
			conn.SetRenewalRecorder(recorded)
			forge.refuse = tc.refuse
			forge.gate, forge.entered = make(chan struct{}), make(chan struct{})
			bearer, ok := conn.Bearer(t.Context(), forge.server.URL)
			require.True(t, ok)

			var token string
			done := make(chan error, 1)
			go func() {
				var err error
				token, err = bearer()
				done <- err
			}()
			<-forge.entered
			if tc.signIn {
				signIn(t, conn, forge)
			}
			close(forge.gate)
			err := <-done

			if tc.report {
				require.Error(t, err)
				require.Len(t, recorded.all(), 1)
				assert.Equal(t, oauth.RenewalRefresh, recorded.all()[0].Step)
				assert.Contains(t, logs.String(), "could not renew")

				return
			}

			require.NoError(t, err)
			assert.Equal(t, "access-grant-1", token)
			assert.False(t, store.needsSignIn())
			assert.Empty(t, recorded.all())
			assert.NotContains(t, logs.String(), "could not renew")
		})
	}
}

// A sign-in retires the old pair when it exchanges its code, and stores its own
// only after reading the account. A renewal refused in between waits to see how
// that ends (#7226).
//
// Not parallel: it swaps the process's logger.
func TestForgejo_Bearer_ARefusalDuringASignInWaitsForItsPair(t *testing.T) {
	for name, tc := range map[string]struct {
		signInFails bool
	}{
		"the sign-in stores its pair": {},
		"the sign-in fails":           {signInFails: true},
	} {
		t.Run(name, func(t *testing.T) {
			var logs bytes.Buffer
			previous := slog.Default()
			slog.SetDefault(slog.New(slog.NewTextHandler(&logs, nil)))
			t.Cleanup(func() { slog.SetDefault(previous) })

			conn, forge, store := signingIn(t, expired("access-1", "refresh-1"))
			recorded := &renewals{}
			conn.SetRenewalRecorder(recorded)
			waiting := make(chan struct{})
			conn.OnSignInWait(func() { close(waiting) })
			forge.gate, forge.entered = make(chan struct{}), make(chan struct{})
			forge.userGate, forge.userEntered = make(chan struct{}), make(chan struct{})
			bearer, ok := conn.Bearer(t.Context(), forge.server.URL)
			require.True(t, ok)
			state, browser := loginState(t, conn, forge)

			var token string
			renewed := make(chan error, 1)
			go func() {
				var err error
				token, err = bearer()
				renewed <- err
			}()
			<-forge.entered

			signedIn := make(chan error, 1)
			go func() {
				_, err := conn.FinishLogin(t.Context(), state, browser, goodCode)
				signedIn <- err
			}()
			<-forge.userEntered // the code is exchanged, the pair not yet stored.
			close(forge.gate)

			var err error
			select {
			case <-waiting:
				forge.failUser(tc.signInFails)
				close(forge.userGate)
				err = <-renewed
			case err = <-renewed:
				forge.failUser(tc.signInFails)
				close(forge.userGate)
			}
			signInErr := <-signedIn

			if tc.signInFails {
				require.Error(t, signInErr)
				require.Error(t, err)
				require.Len(t, recorded.all(), 1)
				assert.True(t, recorded.all()[0].SignInDead)
				assert.True(t, store.needsSignIn())

				return
			}

			require.NoError(t, signInErr)
			require.NoError(t, err)
			assert.Equal(t, "access-grant-1", token)
			assert.False(t, store.needsSignIn())
			assert.Empty(t, recorded.all())
			assert.NotContains(t, logs.String(), "could not renew")
		})
	}
}

// A reconnect from the setup page leaves the same gap as a sign-in: the code is
// exchanged, the pair not yet stored. It replaces the link, so the waiting
// request moves to the new one (#7234).
//
// Not parallel: it swaps the process's logger.
func TestForgejo_Bearer_ARefusalDuringAReconnectWaitsForItsPair(t *testing.T) {
	for name, tc := range map[string]struct {
		accountFails, saveFails bool
	}{
		"the reconnect stores its pair":        {},
		"the reconnect can't read the account": {accountFails: true},
		"the reconnect can't save":             {saveFails: true},
	} {
		t.Run(name, func(t *testing.T) {
			var logs bytes.Buffer
			previous := slog.Default()
			slog.SetDefault(slog.New(slog.NewTextHandler(&logs, nil)))
			t.Cleanup(func() { slog.SetDefault(previous) })

			conn, forge, store := signingIn(t, expired("access-1", "refresh-1"))
			recorded := &renewals{}
			conn.SetRenewalRecorder(recorded)
			waiting := make(chan struct{})
			conn.OnSignInWait(func() { close(waiting) })
			forge.gate, forge.entered = make(chan struct{}), make(chan struct{})
			forge.userGate, forge.userEntered = make(chan struct{}), make(chan struct{})
			bearer, ok := conn.Bearer(t.Context(), forge.server.URL)
			require.True(t, ok)
			state := begun(t, conn, forge, forge.server.URL).Get("state")

			var token string
			renewed := make(chan error, 1)
			go func() {
				var err error
				token, err = bearer()
				renewed <- err
			}()
			<-forge.entered

			reconnected := make(chan error, 1)
			go func() {
				_, _, err := conn.FinishWith(t.Context(), state, goodCode, func(ctx context.Context, link oauth.Link) error {
					if tc.saveFails {
						return errDiskFull
					}

					return store.SaveOAuthAccount(ctx, "forgejo", link.Instance, link.AccountID, link.AvatarURL, link.Token)
				})
				reconnected <- err
			}()
			<-forge.userEntered // the code is exchanged, the pair not yet stored.
			close(forge.gate)

			var err error
			select {
			case <-waiting:
				forge.failUser(tc.accountFails)
				close(forge.userGate)
				err = <-renewed
			case err = <-renewed:
				forge.failUser(tc.accountFails)
				close(forge.userGate)
			}
			reconnectErr := <-reconnected

			if tc.accountFails || tc.saveFails {
				require.Error(t, reconnectErr)
				require.Error(t, err)
				require.Len(t, recorded.all(), 1)
				assert.True(t, recorded.all()[0].SignInDead)
				assert.True(t, store.needsSignIn())

				return
			}

			require.NoError(t, reconnectErr)
			require.NoError(t, err)
			assert.Equal(t, "access-grant-1", token)
			assert.False(t, store.needsSignIn())
			assert.Empty(t, recorded.all())
			assert.NotContains(t, logs.String(), "could not renew")
		})
	}
}

// A client built for the instance a reconnect moved away from must leave the
// new link's refresh state alone, or two of them spend one refresh token.
func TestForgejo_Bearer_AClientOfAReplacedInstanceLeavesTheNewLinkRefreshingOnce(t *testing.T) {
	t.Parallel()

	conn, old, store := signingIn(t, linkedPair())
	stale, ok := conn.Bearer(t.Context(), old.server.URL)
	require.True(t, ok)

	forge := newFakeForgejo(t)
	state := begun(t, conn, forge, forge.server.URL).Get("state")
	_, _, err := conn.FinishWith(t.Context(), state, goodCode, func(ctx context.Context, link oauth.Link) error {
		return store.SaveOAuthAccount(ctx, "forgejo", link.Instance, link.AccountID, link.AvatarURL, expired("access-1", "refresh-1"))
	})
	require.NoError(t, err)

	first, ok := conn.Bearer(t.Context(), forge.server.URL)
	require.True(t, ok)
	_, err = stale()
	require.NoError(t, err)
	second, ok := conn.Bearer(t.Context(), forge.server.URL)
	require.True(t, ok)

	_, err = first()
	require.NoError(t, err)
	_, err = second()
	require.NoError(t, err)
	assert.Equal(t, 1, forge.refreshCount())
}

func (f *fakeForgejo) failUser(fail bool) {
	f.mu.Lock()
	defer f.mu.Unlock()

	f.userFails = fail
}
