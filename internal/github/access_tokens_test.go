package github_test

import (
	"net/http"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

//nolint:gosec // G101: a path, not a credential.
const accessTokensPath = "/orgs/demo-org/personal-access-tokens"

func TestClient_ReadAccessTokens_KeepsTheOnesThatExpire(t *testing.T) {
	t.Parallel()

	var asked string
	client := billingClient(t, accessTokensPath, http.StatusOK, []map[string]any{
		{"id": 1, "token_id": 11, "token_name": "release-bot", "owner": map[string]any{"login": "demo-user"}, "token_expires_at": "2026-03-13T09:00:00Z"}, //nolint:gosec // G101: dummy data.
		{"id": 2, "token_id": 12, "token_name": "forever", "owner": map[string]any{"login": "demo-user"}, "token_expires_at": nil},
	}, &asked)

	got, err := client.ReadAccessTokens(t.Context(), "demo-org")

	require.NoError(t, err)
	assert.Equal(t, "GET "+accessTokensPath+"?per_page=100", asked)
	assert.Equal(t, []dashboard.AccessToken{{
		Org: "demo-org", ID: 11, Name: "release-bot", Owner: "demo-user", ExpiresAt: time.Date(2026, time.March, 13, 9, 0, 0, 0, time.UTC),
	}}, got)
}

func TestClient_ReadAccessTokens_AFailureSaysNothingOfTheReply(t *testing.T) {
	t.Parallel()

	client := billingClient(t, accessTokensPath, http.StatusForbidden, map[string]any{"message": "secret reply text"}, nil)

	_, err := client.ReadAccessTokens(t.Context(), "demo-org")

	require.Error(t, err)
	assert.NotContains(t, err.Error(), "secret reply text")
}
