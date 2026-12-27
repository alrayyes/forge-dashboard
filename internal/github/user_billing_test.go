package github_test

import (
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// userBillingClient is a linked account's client whose GitHub answers path
// with status and body.
func userBillingClient(t *testing.T, path string, status int, body any, asked *string) *github.Client {
	t.Helper()

	mux := http.NewServeMux()
	mux.HandleFunc(path, func(w http.ResponseWriter, r *http.Request) {
		if asked != nil {
			*asked = r.URL.RequestURI() + " " + r.Header.Get("Authorization")
		}
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(status)
		writeJSON(t, w, body)
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	return github.NewBearerClient(func() (string, error) { return "user-token", nil }, "octo", srv.URL)
}

func TestClient_ReadUserBillingUsage_AsksForThePersonsMonth(t *testing.T) {
	t.Parallel()

	var asked string
	client := userBillingClient(t, "/users/octo/settings/billing/usage", http.StatusOK, map[string]any{"usageItems": []map[string]any{{
		"product": "actions", "sku": "Actions Linux", "unitType": "Minutes", "quantity": 100,
		"discountAmount": 0.8, "repositoryName": "octo/secret",
	}}}, &asked)

	items, err := client.ReadUserBillingUsage(t.Context(), "octo", 2026, time.March)

	require.NoError(t, err)
	assert.Equal(t, "/users/octo/settings/billing/usage?month=3&year=2026 Bearer user-token", asked)
	assert.Equal(t, []dashboard.BillingItem{{
		Product: "actions", SKU: "Actions Linux", UnitType: "Minutes", Repository: "octo/secret", Quantity: 100, DiscountUSD: 0.8,
	}}, items)
}

func TestClient_ReadUserBillingUsage_SaysWhyGitHubDidNotAnswer(t *testing.T) {
	t.Parallel()

	for status, want := range map[int]error{
		http.StatusForbidden: dashboard.ErrBillingRefused,
		http.StatusNotFound:  dashboard.ErrBillingUnavailable,
	} {
		client := userBillingClient(t, "/users/octo/settings/billing/usage", status, map[string]any{"message": "no"}, nil)

		_, err := client.ReadUserBillingUsage(t.Context(), "octo", 2026, time.March)

		assert.ErrorIs(t, err, want)
	}
}

func TestClient_ReadUserPlan(t *testing.T) {
	t.Parallel()

	for want, body := range map[string]map[string]any{
		"pro": {"login": "octo", "plan": map[string]any{"name": "pro"}},
		"":    {"login": "octo"},
	} {
		client := userBillingClient(t, "/user", http.StatusOK, body, nil)

		plan, err := client.ReadUserPlan(t.Context())

		require.NoError(t, err)
		assert.Equal(t, want, plan)
	}
}
