package api_test

import (
	"fmt"
	"net/http"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
)

func TestWebhook_ADeletedOrTransferredIssueLeavesTheClosedList(t *testing.T) {
	t.Parallel()

	for _, action := range []string{"deleted", "transferred"} {
		t.Run(action, func(t *testing.T) {
			t.Parallel()

			srvURL, cookie := closedIssuesServer(t, ledgerWithOneClose(dashboard.ForgeGitHub, dashboard.CloseCompleted))
			token, secret := webhookCredentials(t, srvURL, cookie)

			postGitHubEvent(t, srvURL, token, secret, "issues", fmt.Appendf(nil,
				`{"action":%q,"issue":{"number":4,"state":"closed"},"repository":{"full_name":"alrayyes/a","name":"a","owner":{"login":"alrayyes"}}}`, action))

			_, got := record(t, http.MethodGet, srvURL+"/api/v1/issues/closed", cookie)
			assert.Contains(t, string(got.body), `"items":[]`)
		})
	}
}
