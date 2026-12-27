package github_test

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// billingClient is an installation client whose GitHub answers path with
// status and body.
func billingClient(t *testing.T, path string, status int, body any, asked *string) *github.Client {
	t.Helper()

	mux := http.NewServeMux()
	mux.HandleFunc(fmt.Sprintf("/app/installations/%d/access_tokens", testInstallationID), func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"token": "installation-token-value", "expires_at": time.Now().Add(time.Hour).UTC().Format(time.RFC3339)})
	})
	mux.HandleFunc(path, func(w http.ResponseWriter, r *http.Request) {
		if asked != nil {
			*asked = r.Method + " " + r.URL.RequestURI()
		}
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(status)
		writeJSON(t, w, body)
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	client, err := github.NewAppClient(1, testInstallationID, testAppPrivateKeyPEM, srv.URL)
	require.NoError(t, err)

	return client
}

const usagePath = "/organizations/acme/settings/billing/usage"

func TestClient_ReadBillingUsage_AsksForOneMonth(t *testing.T) {
	t.Parallel()

	var asked string
	client := billingClient(t, usagePath, http.StatusOK, map[string]any{"usageItems": []map[string]any{{
		"date": "2026-03-01T00:00:00Z", "product": "actions", "sku": "Actions Linux", "quantity": 100,
		"unitType": "Minutes", "pricePerUnit": 0.008, "grossAmount": 0.8, "discountAmount": 0.8,
		"netAmount": 0, "organizationName": "acme", "repositoryName": "secret",
	}}}, &asked)

	items, err := client.ReadBillingUsage(t.Context(), "acme", 2026, time.March)

	require.NoError(t, err)
	assert.Equal(t, "GET "+usagePath+"?month=3&year=2026", asked)
	assert.Equal(t, []dashboard.BillingItem{{
		Product: "actions", SKU: "Actions Linux", UnitType: "Minutes", Repository: "secret", Quantity: 100, DiscountUSD: 0.8,
	}}, items)
}

func TestClient_ReadBillingUsage_SaysWhyGitHubDidNotAnswer(t *testing.T) {
	t.Parallel()

	for status, want := range map[int]error{
		http.StatusForbidden: dashboard.ErrBillingRefused,
		http.StatusNotFound:  dashboard.ErrBillingUnavailable,
	} {
		client := billingClient(t, usagePath, status, map[string]any{"message": "no"}, nil)

		_, err := client.ReadBillingUsage(t.Context(), "acme", 2026, time.March)

		require.ErrorIs(t, err, want, status)
	}

	client := billingClient(t, usagePath, http.StatusServiceUnavailable, map[string]any{}, nil)

	_, err := client.ReadBillingUsage(t.Context(), "acme", 2026, time.March)

	require.Error(t, err)
	require.NotErrorIs(t, err, dashboard.ErrBillingRefused)
	require.NotErrorIs(t, err, dashboard.ErrBillingUnavailable)
}

func TestClient_ReadOrganizationPlan(t *testing.T) {
	t.Parallel()

	client := billingClient(t, "/orgs/acme", http.StatusOK, map[string]any{"login": "acme", "plan": map[string]any{"name": "team"}}, nil)

	plan, err := client.ReadOrganizationPlan(t.Context(), "acme")

	require.NoError(t, err)
	assert.Equal(t, "team", plan)
}

func TestClient_ReadOrganizationPlan_Refused(t *testing.T) {
	t.Parallel()

	client := billingClient(t, "/orgs/acme", http.StatusForbidden, map[string]any{"message": "no"}, nil)

	_, err := client.ReadOrganizationPlan(t.Context(), "acme")

	require.ErrorIs(t, err, dashboard.ErrBillingRefused)
}
