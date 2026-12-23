package api_test

import (
	"net/http"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func leakedSecretsOf(t *testing.T, body map[string]any) (float64, bool) {
	t.Helper()
	counts, ok := body["countsByKind"].(map[string]any)
	require.True(t, ok, "countsByKind is always present")
	n, ok := counts["leakedSecrets"].(float64)

	return n, ok
}

func waitForLeakedSecrets(t *testing.T, srvURL string, cookie *http.Cookie, want float64) {
	t.Helper()
	require.Eventually(t, func() bool {
		n, ok := leakedSecretsOf(t, fetchDashboard(t, srvURL, cookie))

		return ok && n == want
	}, 10*time.Second, 20*time.Millisecond, "countsByKind.leakedSecrets should reach %v", want)
}

func TestDashboard_CountsByKindCarriesTheOpenLeakedSecrets(t *testing.T) {
	t.Parallel()

	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, &fakeSecretSource{forge: dashboard.ForgeGitHub})

	waitForLeakedSecrets(t, srvURL, cookie, 1)
}

func TestDashboard_ALeakedSecretCountIsZeroWithoutSecretScanning(t *testing.T) {
	t.Parallel()

	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeForgejo, &fakeSecretSource{forge: dashboard.ForgeForgejo})

	body := fetchDashboard(t, srvURL, cookie)
	n, ok := leakedSecretsOf(t, body)

	assert.True(t, ok, "the field is always sent")
	assert.Zero(t, n)
}

// An agent reads the dashboard through MCP, which never sees a secret alert,
// so it doesn't see how many there are either.
func TestMCP_GetDashboard_LeavesOutTheLeakedSecretCount(t *testing.T) {
	t.Parallel()

	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, &fakeSecretSource{forge: dashboard.ForgeGitHub})
	waitForLeakedSecrets(t, srvURL, cookie, 1)
	session := connectMCP(t, srvURL, createAPIToken(t, srvURL, cookie))

	result, err := session.CallTool(t.Context(), &mcp.CallToolParams{Name: "get_dashboard"})
	require.NoError(t, err)
	content, _ := plainStructured(t, result).(map[string]any)
	n, _ := leakedSecretsOf(t, content)

	assert.Zero(t, n)
}
