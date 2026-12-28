package github_test

import (
	"net/http"
	"sync/atomic"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestReadSecretAlerts_ARetryAsksAgainAfterAFailedRead(t *testing.T) {
	t.Parallel()

	var failing atomic.Bool
	failing.Store(true)
	var requests atomic.Int32
	client := secretClient(t, func(w http.ResponseWriter, _ *http.Request) {
		requests.Add(1)
		if failing.Load() {
			w.WriteHeader(http.StatusBadGateway)

			return
		}
		writeJSON(t, w, []map[string]any{secretAlert("active")})
	})
	_, err := client.ReadSecretAlerts(t.Context(), "alrayyes", "a")
	require.Error(t, err)
	failing.Store(false)

	got, err := client.ReadSecretAlerts(dashboard.WithFreshAdvisories(t.Context()), "alrayyes", "a")

	require.NoError(t, err)
	assert.Len(t, got, 1)

	_, err = client.ReadSecretAlerts(dashboard.WithFreshAdvisories(t.Context()), "alrayyes", "a")

	require.NoError(t, err)
	assert.Equal(t, int32(2), requests.Load())
}
