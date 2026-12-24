package api_test

import (
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// These tests swap the process logger, so they stay serial: tests that call
// t.Parallel wait until the serial ones finish.
func TestGitHubApp_Put_AFailedWebhookSaysWhyWithoutTheCauseOrTheKey(t *testing.T) {
	cases := []struct {
		name   string
		status int
		reason string
		class  string
	}{
		{"GitHub does not know the key", http.StatusUnauthorized, "bad_credentials", "4xx"},
		{"GitHub does not find the app", http.StatusNotFound, "not_found", "4xx"},
		{"GitHub refuses the app", http.StatusForbidden, "not_found", "4xx"},
		{"GitHub fails", http.StatusInternalServerError, "unavailable", "5xx"},
		{"GitHub is down", http.StatusBadGateway, "unavailable", "5xx"},
		{"GitHub is not reached", 0, "network", "none"},
		{"GitHub answers something else", http.StatusUnprocessableEntity, "other", "4xx"},
		{"lowest client error", http.StatusBadRequest, "other", "4xx"},
		{"highest client error", 499, "other", "4xx"},
		{"highest server error", 599, "unavailable", "5xx"},
		{"a redirect", http.StatusFound, "other", "none"},
		{"just under the client errors", 399, "other", "none"},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			logs := &logBuffer{}
			previous := slog.Default()
			slog.SetDefault(slog.New(slog.NewTextHandler(logs, &slog.HandlerOptions{Level: slog.LevelDebug})))
			t.Cleanup(func() { slog.SetDefault(previous) })

			f := newHookFixture(t, boardOrigin)
			// A cause that echoes the key, as GitHub's own errors can.
			f.creator.hookErr = fmt.Errorf("PATCH failed for ENTERED-PRIVATE-KEY: %w", api.NewHookConfigError(tc.status))

			resp := doJSON(t, http.MethodPut, f.srv+appURL, saveBodyWithWebhook, f.cookie)
			defer func() { _ = resp.Body.Close() }()
			require.Equal(t, http.StatusOK, resp.StatusCode)
			raw, err := io.ReadAll(resp.Body)
			require.NoError(t, err)

			assert.Contains(t, string(raw), `"webhookFailure":"`+tc.reason+`"`)
			assert.NotContains(t, string(raw), "ENTERED-PRIVATE-KEY")
			assert.NotContains(t, logs.String(), "ENTERED-PRIVATE-KEY")
			assert.Contains(t, logs.String(), "reason="+tc.reason)
			assert.Contains(t, logs.String(), "status_class="+tc.class)
			assert.Contains(t, logs.String(), "could not set the webhook address")
		})
	}
}

func TestGitHubApp_Put_AnErrorWithNoCategoryReadsAsOtherAndLeaksNothing(t *testing.T) {
	logs := &logBuffer{}
	previous := slog.Default()
	slog.SetDefault(slog.New(slog.NewTextHandler(logs, &slog.HandlerOptions{Level: slog.LevelDebug})))
	t.Cleanup(func() { slog.SetDefault(previous) })

	f := newHookFixture(t, boardOrigin)
	f.creator.hookErr = errors.New("body echoed ENTERED-PRIVATE-KEY")

	resp := doJSON(t, http.MethodPut, f.srv+appURL, saveBodyWithWebhook, f.cookie)
	defer func() { _ = resp.Body.Close() }()
	raw, err := io.ReadAll(resp.Body)
	require.NoError(t, err)

	assert.Contains(t, string(raw), `"webhookFailure":"other"`)
	assert.NotContains(t, string(raw), "ENTERED-PRIVATE-KEY")
	assert.NotContains(t, logs.String(), "ENTERED-PRIVATE-KEY")
}

func TestGitHubApp_Put_ASetWebhookCarriesNoFailure(t *testing.T) {
	t.Parallel()

	f := newHookFixture(t, boardOrigin)

	change := f.put(t, saveBodyWithWebhook)

	assert.Empty(t, change.WebhookFailure)
}
