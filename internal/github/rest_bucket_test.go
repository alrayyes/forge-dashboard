package github_test

import (
	"net/http"
	"net/http/httptest"
	"strconv"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// GitHub keeps several REST budgets and names the one a response spent. Only
// "core" is the budget refreshes are held by: the hooks endpoint spends a
// tenth-sized one of its own, which read as core would look nearly spent.
func TestClient_LatestBudgets_KeepsOnlyTheCoreRESTBudget(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct {
		resource string
		status   int
		body     string
		kept     bool
	}{
		"core":                       {resource: "core", status: http.StatusOK, body: "[]", kept: true},
		"unnamed":                    {resource: "", status: http.StatusOK, body: "[]", kept: true},
		"another bucket":             {resource: "webhook_deliveries", status: http.StatusOK, body: "[]"},
		"another bucket, refused":    {resource: "webhook_deliveries", status: http.StatusNotFound, body: `{"message":"Not Found"}`},
		"another bucket, unreadable": {resource: "webhook_deliveries", status: http.StatusOK, body: "<html>"},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
				if tc.resource != "" {
					w.Header().Set("X-RateLimit-Resource", tc.resource)
				}
				w.Header().Set("X-RateLimit-Limit", "500")
				w.Header().Set("X-RateLimit-Remaining", "3")
				w.Header().Set("X-RateLimit-Reset", strconv.FormatInt(time.Now().Add(time.Hour).Unix(), 10))
				w.WriteHeader(tc.status)
				_, _ = w.Write([]byte(tc.body))
			}))
			t.Cleanup(srv.Close)
			client := github.NewClient("test-token", "", srv.URL)
			client.SetWebhookPath("/hook")

			_, _ = client.HasWebhook(t.Context(), "alrayyes", "a")

			_, rest := client.LatestBudgets("alrayyes", "a")
			if !tc.kept {
				assert.Nil(t, rest)

				return
			}
			require.NotNil(t, rest)
			assert.Equal(t, 3, rest.Remaining)
		})
	}
}
