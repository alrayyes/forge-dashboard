package api_test

import (
	"bytes"
	"errors"
	"log/slog"
	"net/http"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestGitHubAppManifest_Created_RecordsThatTheWebhookWasAskedFor(t *testing.T) {
	t.Parallel()

	f := newManifestFixture(t, boardOrigin)
	state := stateOf(t, f.start(t, `{"webhook":true}`).PostURL)

	_ = f.created(t, f.cookie, "code=c&state="+state) //nolint:bodyclose // the helper closes the body in t.Cleanup

	app, _ := f.savedApp(t)
	assert.True(t, app.WebhookRequested)
}

func TestGitHubAppManifest_Created_AFailedWebhookReadsAsNotSetOnGet(t *testing.T) {
	t.Parallel()

	f := newManifestFixture(t, boardOrigin)
	f.creator.hookErr = errors.New("refused")
	state := stateOf(t, f.start(t, `{"webhook":true}`).PostURL)

	_ = f.created(t, f.cookie, "code=c&state="+state) //nolint:bodyclose // the helper closes the body in t.Cleanup

	got, _ := getApp(t, f.srv, f.cookie)

	require.NotNil(t, got.App)
	assert.Equal(t, "not_set", got.App.Webhook)
}

func TestGitHubAppManifest_Created_WithoutTheWebhookRecordsNoRequest(t *testing.T) {
	t.Parallel()

	f := newManifestFixture(t, boardOrigin)
	state := stateOf(t, f.start(t, `{"webhook":false}`).PostURL)

	_ = f.created(t, f.cookie, "code=c&state="+state) //nolint:bodyclose // the helper closes the body in t.Cleanup

	app, _ := f.savedApp(t)
	assert.False(t, app.WebhookRequested)
}

// TestGitHubApp_Put_NeverShowsTheWebhookSecret is not parallel: it swaps the
// process-wide logger to read what the handler logs.
func TestGitHubApp_Put_NeverShowsTheWebhookSecret(t *testing.T) {
	for name, hookErr := range map[string]error{"set": nil, "refused": errors.New("github refused")} {
		t.Run(name, func(t *testing.T) {
			f := newHookFixture(t, boardOrigin)
			f.creator.hookErr = hookErr

			var buf bytes.Buffer

			prev := slog.Default()
			slog.SetDefault(slog.New(slog.NewTextHandler(&buf, &slog.HandlerOptions{Level: slog.LevelDebug})))
			defer slog.SetDefault(prev)

			resp := doJSON(t, http.MethodPut, f.srv+appURL, saveBodyWithWebhook, f.cookie)
			defer func() { _ = resp.Body.Close() }()
			require.Equal(t, http.StatusOK, resp.StatusCode)

			answer := readAll(t, resp)

			_, secret, err := f.store.EnsureWebhookCredentials(t.Context())
			require.NoError(t, err)
			require.NotEmpty(t, secret)

			assert.NotContains(t, answer, secret, "answer")
			assert.NotContains(t, buf.String(), secret, "log")
		})
	}
}
