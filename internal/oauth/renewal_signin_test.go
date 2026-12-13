package oauth_test

import (
	"bytes"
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
