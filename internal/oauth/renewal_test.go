package oauth_test

import (
	"bytes"
	"context"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"sync"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/oauth"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"golang.org/x/oauth2"
)

type renewals struct {
	mu  sync.Mutex
	got []oauth.RenewalFailure
}

func (r *renewals) RecordRenewalFailure(_ context.Context, f oauth.RenewalFailure) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.got = append(r.got, f)
}

func (r *renewals) all() []oauth.RenewalFailure {
	r.mu.Lock()
	defer r.mu.Unlock()

	return append([]oauth.RenewalFailure(nil), r.got...)
}

// brokenStore refuses to save the rotated pair, quoting it as a careless
// database error would.
type brokenStore struct{ *ghTokens }

func (brokenStore) SaveOAuthToken(_ context.Context, _, _ string, t *oauth2.Token) error {
	return fmt.Errorf("disk full writing %s %s gh-secret", t.AccessToken, t.RefreshToken)
}

func answer(status int, body string) func(http.ResponseWriter) {
	return func(w http.ResponseWriter) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(status)
		_, _ = io.WriteString(w, body)
	}
}

type renewalCase struct {
	reply     func(http.ResponseWriter) // nil hangs up
	saveFails bool
	noRefresh bool
	want      oauth.RenewalFailure
}

// renewTwice links an expired GitHub token, breaks its renewal as tc says and
// reads with it twice, so a repeat of one failure is seen to be kept once.
func renewTwice(t *testing.T, tc renewalCase) (*renewals, *ghTokens, []error) {
	t.Helper()
	gh := newFakeGitHub(t)
	store := &ghTokens{instance: gh.server.URL, token: &oauth2.Token{AccessToken: "ghu-1", RefreshToken: "ghr-1", Expiry: time.Now().Add(-time.Minute)}}
	if tc.noRefresh {
		store.token.RefreshToken = ""
	}
	var tokens oauth.TokenStore = store
	if tc.saveFails {
		tokens = brokenStore{store}
	}
	if tc.reply == nil {
		gh.hangUp()
	} else {
		gh.answerToken(tc.reply)
	}
	conn := oauth.NewGitHubAt(t.Context(), "gh-id", "gh-secret", ghRedirect, tokens, gh.urls())
	recorded := &renewals{}
	conn.SetRenewalRecorder(recorded)

	_, first := conn.InstallationRepos(t.Context(), 42)
	_, second := conn.InstallationRepos(t.Context(), 42)

	return recorded, store, []error{first, second}
}

func requireRenewalKind(t *testing.T, err error, kind dashboard.ForgeErrorKind) {
	t.Helper()
	require.ErrorIs(t, err, oauth.ErrAccount)
	var clientErr *dashboard.ClientError
	require.ErrorAs(t, err, &clientErr)
	require.Equal(t, kind, clientErr.Kind)
}

func assertNoSecrets(t *testing.T, said string) {
	t.Helper()
	for _, secret := range []string{"ghu-1", "ghu-2", "ghr-1", "ghr-2", "gh-secret"} {
		assert.NotContains(t, said, secret)
	}
}

// Not parallel: it swaps the process's logger.
func TestGitHub_AFailedRenewal_SaysWhatFailed(t *testing.T) {
	rotated := answer(http.StatusOK, `{"access_token":"ghu-2","refresh_token":"ghr-2","token_type":"bearer","expires_in":3600}`)
	refresh := func(kind dashboard.ForgeErrorKind, status int, code string) oauth.RenewalFailure {
		return oauth.RenewalFailure{Step: oauth.RenewalRefresh, Kind: kind, Status: status, ErrorCode: code}
	}
	dead := func(status int, code string) oauth.RenewalFailure {
		f := refresh(dashboard.ForgeErrorSigninExpired, status, code)
		f.SignInDead = true

		return f
	}

	for name, tc := range map[string]renewalCase{
		"no answer":           {want: refresh(dashboard.ForgeErrorUnreachable, 0, "")},
		"server error":        {reply: answer(500, `echo ghr-1`), want: refresh(dashboard.ForgeErrorUnreachable, 500, "")},
		"unavailable":         {reply: answer(503, ``), want: refresh(dashboard.ForgeErrorUnreachable, 503, "")},
		"rate limited":        {reply: answer(429, ``), want: refresh(dashboard.ForgeErrorRateLimited, 429, "")},
		"unreadable answer":   {reply: answer(200, `<html>ghr-1`), want: refresh(dashboard.ForgeErrorUnknown, 0, "")},
		"wrong client secret": {reply: answer(200, `{"error":"incorrect_client_credentials"}`), want: refresh(dashboard.ForgeErrorUnauthorized, 200, "incorrect_client_credentials")},
		"invalid_grant":       {reply: answer(400, `{"error":"invalid_grant"}`), want: dead(400, "invalid_grant")},
		"bad_refresh_token":   {reply: answer(200, `{"error":"bad_refresh_token"}`), want: dead(200, "bad_refresh_token")},
		"bare 401":            {reply: answer(401, ``), want: dead(401, "")},
		"no refresh token":    {reply: rotated, noRefresh: true, want: refresh(dashboard.ForgeErrorSigninExpired, 0, "")},
		"save fails":          {reply: rotated, saveFails: true, want: oauth.RenewalFailure{Step: oauth.RenewalSave, Kind: dashboard.ForgeErrorUnknown}},
	} {
		t.Run(name, func(t *testing.T) {
			var logs bytes.Buffer
			previous := slog.Default()
			slog.SetDefault(slog.New(slog.NewTextHandler(&logs, nil)))
			t.Cleanup(func() { slog.SetDefault(previous) })

			recorded, store, errs := renewTwice(t, tc)

			requireRenewalKind(t, errs[0], tc.want.Kind)
			requireRenewalKind(t, errs[1], tc.want.Kind)
			require.Len(t, recorded.all(), 1)
			got := recorded.all()[0]
			got.Fault = "" // the transport's own word for it, covered by FaultOf
			tc.want.Forge = dashboard.ForgeGitHub
			assert.Equal(t, tc.want, got)
			assert.Equal(t, tc.want.SignInDead, store.needsSignIn())
			assert.Contains(t, logs.String(), "step="+string(tc.want.Step))
			assert.Contains(t, logs.String(), "reason=")
			assertNoSecrets(t, logs.String()+errs[0].Error())
			if tc.saveFails {
				assert.Contains(t, logs.String(), "disk full")
			}
		})
	}
}

func TestForgejo_AFailedRenewal_IsRecordedAndLogged(t *testing.T) {
	t.Parallel()

	forge := newFakeForgejo(t)
	forge.refuse = answer(503, ``)
	store := &memoryTokens{instance: forge.server.URL, token: &oauth2.Token{AccessToken: "access-1", RefreshToken: "refresh-1", Expiry: time.Now().Add(-time.Minute)}}
	conn := oauth.NewForgejo(t.Context(), "id", "secret", testRedirect, store)
	recorded := &renewals{}
	conn.SetRenewalRecorder(recorded)

	bearer, ok := conn.Bearer(t.Context(), forge.server.URL)
	require.True(t, ok)
	_, err := bearer()

	require.Error(t, err)
	require.Len(t, recorded.all(), 1)
	assert.Equal(t, dashboard.ForgeForgejo, recorded.all()[0].Forge)
	assert.Equal(t, 503, recorded.all()[0].Status)
}
