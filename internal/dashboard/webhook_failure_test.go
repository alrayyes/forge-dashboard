package dashboard_test

import (
	"context"
	"errors"
	"sync"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type hookFailures struct {
	mu   sync.Mutex
	seen []dashboard.HookFailure
}

func (h *hookFailures) RecordHookFailure(_ context.Context, f dashboard.HookFailure) {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.seen = append(h.seen, f)
}

// recorded is what was handed over, with the times checked and taken out.
func (h *hookFailures) recorded(t *testing.T) []dashboard.HookFailure {
	t.Helper()
	h.mu.Lock()
	defer h.mu.Unlock()
	out := make([]dashboard.HookFailure, 0, len(h.seen))
	for _, f := range h.seen {
		assert.False(t, f.At.IsZero())
		f.At = time.Time{}
		out = append(out, f)
	}

	return out
}

func recordingHooks(t *testing.T, state *dashboard.WebhookUpgrades, src dashboard.Source) (*dashboard.Aggregator, *hookFailures) {
	t.Helper()
	got := &hookFailures{}
	agg := dashboard.NewAggregator([]dashboard.Source{src}, dashboard.WithHookFailureRecorder(got))
	agg.EnableWebhookUpgrade(t.Context(), fakeCreds{}, "https://dash.example", state)

	return agg, got
}

func githubUp() dashboard.ForgeHealth {
	return dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true}
}

func TestHookFailures(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name    string
		err     error
		outcome dashboard.HookOutcome
		kind    dashboard.ForgeErrorKind
		status  int
	}{
		{
			name:    "a refusal",
			err:     &dashboard.ClientError{Kind: dashboard.ForgeErrorUnauthorized, Err: errors.New("token abc refused")},
			outcome: dashboard.HookRefused, kind: dashboard.ForgeErrorUnauthorized,
		},
		{
			name:    "the forge failing on its side",
			err:     &dashboard.ClientError{Kind: dashboard.ForgeErrorUpstream, Err: errors.New("boom"), UpstreamStatus: 502},
			outcome: dashboard.HookUnavailable, kind: dashboard.ForgeErrorUpstream, status: 502,
		},
		{name: "a failure of the server's own", err: errors.New("parse target URL"), outcome: dashboard.HookFailed},
	} {
		t.Run(tc.name+" to create a hook is recorded", func(t *testing.T) {
			t.Parallel()
			src := upgradeSource(githubUp(), hookless(dashboard.ForgeGitHub, true, "me/bare")...)
			src.ensureResults = map[string]error{"me/bare": tc.err}
			agg, got := recordingHooks(t, dashboard.NewWebhookUpgrades(0), src)

			refreshAndWait(t, agg)

			assert.Equal(t, []dashboard.HookFailure{{
				Forge: dashboard.ForgeGitHub, Repo: "me/bare", Operation: dashboard.HookCreate,
				Outcome: tc.outcome, ErrorKind: tc.kind, UpstreamStatus: tc.status,
			}}, got.recorded(t))
		})
	}

	t.Run("a failed upgrade is recorded", func(t *testing.T) {
		t.Parallel()
		src := upgradeSource(githubUp(), covered(dashboard.ForgeGitHub, "me/a")...)
		src.results = map[string]error{"me/a": errors.New("nope")}
		agg, got := recordingHooks(t, dashboard.NewWebhookUpgrades(0), src)

		refreshAndWait(t, agg)

		recorded := got.recorded(t)
		require.Len(t, recorded, 1)
		assert.Equal(t, dashboard.HookUpgrade, recorded[0].Operation)
	})

	t.Run("success and shutdown record nothing", func(t *testing.T) {
		t.Parallel()
		src := upgradeSource(githubUp(), hookless(dashboard.ForgeGitHub, true, "me/a", "me/b")...)
		src.ensureResults = map[string]error{"me/b": context.Canceled}
		agg, got := recordingHooks(t, dashboard.NewWebhookUpgrades(0), src)

		refreshAndWait(t, agg)

		assert.Empty(t, got.recorded(t))
	})

	t.Run("a token that could not be renewed is not the forge refusing the hook", func(t *testing.T) {
		t.Parallel()
		src := upgradeSource(githubUp(), hookless(dashboard.ForgeGitHub, true, "me/bare")...)
		src.ensureResults = map[string]error{"me/bare": &dashboard.ClientError{Kind: dashboard.ForgeErrorUnknown, Err: errors.New("save"), TokenNotRenewed: true}}
		agg, got := recordingHooks(t, dashboard.NewWebhookUpgrades(0), src)

		refreshAndWait(t, agg)

		require.Len(t, got.recorded(t), 1)
		assert.Equal(t, dashboard.HookUnavailable, got.recorded(t)[0].Outcome)
	})

	t.Run("a forge that stays unavailable is recorded once an hour", func(t *testing.T) {
		t.Parallel()
		now := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
		state := dashboard.NewWebhookUpgrades(0).WithRetry(time.Hour, func() time.Time { return now })
		src := upgradeSource(githubUp(), hookless(dashboard.ForgeGitHub, true, "me/bare")...)
		src.ensureResults = map[string]error{"me/bare": &dashboard.ClientError{Kind: dashboard.ForgeErrorUnreachable, Err: errors.New("down")}}
		agg, got := recordingHooks(t, state, src)

		refreshAndWait(t, agg)
		refreshAndWait(t, agg)
		assert.Len(t, got.recorded(t), 1)

		now = now.Add(time.Hour)
		refreshAndWait(t, agg)
		assert.Len(t, got.recorded(t), 2)
	})
}

func TestService_SetHookFailureRecorder_ReachesTheAggregatorsItBuilds(t *testing.T) {
	t.Parallel()

	src := upgradeSource(githubUp(), covered(dashboard.ForgeGitHub, "me/a")...)
	src.results = map[string]error{"me/a": errors.New("nope")}
	got := &hookFailures{}
	mgr := dashboard.NewService(time.Hour)
	t.Cleanup(mgr.Stop)
	mgr.SetWebhookUpgrade(fakeCreds{}, "https://dash.example")
	mgr.SetHookFailureRecorder(got)

	mgr.Ensure(t.Context(), []dashboard.Source{src})

	assert.Eventually(t, func() bool { return len(got.recorded(t)) == 1 }, 5*time.Second, 10*time.Millisecond)
}

// secretCreds is ledgerCreds whose webhook secret can be changed.
type secretCreds struct {
	ledgerCreds

	secret string
}

func (c *secretCreds) EnsureWebhookCredentials(context.Context) (string, string, error) {
	return "tok", c.secret, nil
}

func rewriteRecording(t *testing.T) (*secretCreds, *rewriteSource, *dashboard.Aggregator, *hookFailures) {
	t.Helper()
	creds := &secretCreds{synced: "old", secret: "first"}
	src := newRewriteSource("me/a")
	got := &hookFailures{}
	agg := dashboard.NewAggregator([]dashboard.Source{src}, dashboard.WithHookFailureRecorder(got))
	agg.EnableWebhookUpgrade(t.Context(), creds, "https://dash.example", dashboard.NewWebhookUpgrades(0))

	return creds, src, agg, got
}

func rewriteAnswers(kind dashboard.ForgeErrorKind) map[string]error {
	return map[string]error{"me/a": &dashboard.ClientError{Kind: kind, Err: errors.New("no")}}
}

func outcomes(failures []dashboard.HookFailure) []dashboard.HookOutcome {
	out := make([]dashboard.HookOutcome, 0, len(failures))
	for _, f := range failures {
		out = append(out, f.Outcome)
	}

	return out
}

func TestHookFailures_ARefusalAfterAnUnavailableForgeIsRecordedToo(t *testing.T) {
	t.Parallel()

	_, src, agg, got := rewriteRecording(t)

	src.setRewriteResults(rewriteAnswers(dashboard.ForgeErrorUpstream))
	refreshAndWait(t, agg)
	src.setRewriteResults(rewriteAnswers(dashboard.ForgeErrorUnauthorized))
	refreshAndWait(t, agg)

	assert.Equal(t, []dashboard.HookOutcome{dashboard.HookUnavailable, dashboard.HookRefused}, outcomes(got.recorded(t)))
}

func TestHookFailures_ASuccessMakesTheNextFailureNewsAgain(t *testing.T) {
	t.Parallel()

	creds, src, agg, got := rewriteRecording(t)

	src.setRewriteResults(rewriteAnswers(dashboard.ForgeErrorUpstream))
	refreshAndWait(t, agg)
	src.setRewriteResults(nil)
	refreshAndWait(t, agg)
	// A new secret is a new rewrite of the same hook, well within the hour.
	creds.secret = "second"
	src.setRewriteResults(rewriteAnswers(dashboard.ForgeErrorUpstream))
	refreshAndWait(t, agg)

	assert.Equal(t, []dashboard.HookOutcome{dashboard.HookUnavailable, dashboard.HookUnavailable}, outcomes(got.recorded(t)))
}
