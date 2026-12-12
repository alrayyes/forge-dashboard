package dashboard_test

import (
	"context"
	"errors"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
)

// brokenCreds is ledgerCreds whose calls can each be made to fail.
type brokenCreds struct {
	ledgerCreds

	loadErr, readErr, saveErr error
}

func (b *brokenCreds) EnsureWebhookCredentials(context.Context) (string, string, error) {
	return "tok", "sec", b.loadErr
}

func (b *brokenCreds) WebhookSecretSynced(ctx context.Context) (string, error) {
	if b.readErr != nil {
		return "", b.readErr
	}

	return b.ledgerCreds.WebhookSecretSynced(ctx)
}

func (b *brokenCreds) MarkWebhookSecretSynced(ctx context.Context, fp string) error {
	if b.saveErr != nil {
		return b.saveErr
	}

	return b.ledgerCreds.MarkWebhookSecretSynced(ctx, fp)
}

func storageRecording(t *testing.T, creds *brokenCreds) (*dashboard.Aggregator, *hookFailures) {
	t.Helper()
	got := &hookFailures{}
	agg := dashboard.NewAggregator([]dashboard.Source{newRewriteSource("me/a")}, dashboard.WithHookFailureRecorder(got))
	agg.EnableWebhookUpgrade(t.Context(), creds, "https://dash.example", dashboard.NewWebhookUpgrades(0))

	return agg, got
}

func TestHookStorageFailures(t *testing.T) {
	t.Parallel()

	broken := errors.New("disk at /secret/path is full")
	for _, tc := range []struct {
		name      string
		creds     *brokenCreds
		operation dashboard.HookOperation
	}{
		{name: "loading the credentials", creds: &brokenCreds{loadErr: broken}, operation: dashboard.HookLoadCredentials},
		{name: "reading the secret's record", creds: &brokenCreds{readErr: broken}, operation: dashboard.HookReadSecretRecord},
		{name: "saving the first secret's record", creds: &brokenCreds{saveErr: broken}, operation: dashboard.HookSaveSecretRecord},
		{name: "saving a rotated secret's record", creds: &brokenCreds{synced: "old", saveErr: broken}, operation: dashboard.HookSaveSecretRecord},
	} {
		t.Run(tc.name+" is recorded once", func(t *testing.T) {
			t.Parallel()
			agg, got := storageRecording(t, tc.creds)

			refreshAndWait(t, agg)
			refreshAndWait(t, agg)

			assert.Equal(t, []dashboard.HookFailure{{Operation: tc.operation, Outcome: dashboard.HookFailed}}, got.recorded(t))
		})
	}

	t.Run("a success makes the next failure news again", func(t *testing.T) {
		t.Parallel()
		creds := &brokenCreds{loadErr: broken}
		agg, got := storageRecording(t, creds)

		refreshAndWait(t, agg)
		creds.loadErr = nil
		refreshAndWait(t, agg)
		creds.loadErr = broken
		refreshAndWait(t, agg)

		assert.Len(t, got.recorded(t), 2)
	})

	t.Run("shutdown records nothing", func(t *testing.T) {
		t.Parallel()
		agg, got := storageRecording(t, &brokenCreds{loadErr: context.Canceled})

		refreshAndWait(t, agg)

		assert.Empty(t, got.recorded(t))
	})
}
