package github

import (
	"crypto/rand"
	"crypto/rsa"
	"crypto/x509"
	"encoding/json"
	"encoding/pem"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// The approval lines follow the same eligibility as the rows.
func TestApprovalOf_AReadOnlyInstallationListsNoDeployment(t *testing.T) {
	t.Parallel()
	for level, lines := range map[string]int{"read": 0, "write": 1} {
		t.Run(level, func(t *testing.T) {
			t.Parallel()
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				var answer any
				switch {
				case strings.HasSuffix(r.URL.Path, "/access_tokens"):
					answer = map[string]any{
						"token": "t", "expires_at": time.Now().Add(time.Hour).UTC().Format(time.RFC3339),
						"permissions": map[string]any{"deployments": level},
					}
				case strings.HasSuffix(r.URL.Path, "/pending_deployments"):
					answer = []map[string]any{{
						"environment":              map[string]any{"id": 1, "name": "staging"},
						"current_user_can_approve": true,
						"reviewers":                []map[string]any{{"type": "User", "reviewer": map[string]any{"login": "me"}}},
					}}
				default:
					answer = map[string]any{"total_count": 1, "workflow_runs": []map[string]any{{"id": 9, "name": "ci", "status": "waiting"}}}
				}
				assert.NoError(t, json.NewEncoder(w).Encode(answer))
			}))
			t.Cleanup(srv.Close)
			c, err := NewAppClient(1, 2, testGrantKey(t), srv.URL)
			require.NoError(t, err)
			c.SetCommandBearer(func() (string, error) { return "user-token", nil })

			approval := c.approvalOf(t.Context(), "o", "r", "abc")

			if lines == 0 {
				assert.Nil(t, approval)

				return
			}
			require.NotNil(t, approval)
			assert.Len(t, approval.Runs, lines)
		})
	}
}

func testGrantKey(t *testing.T) []byte {
	t.Helper()
	key, err := rsa.GenerateKey(rand.Reader, 2048)
	require.NoError(t, err)

	return pem.EncodeToMemory(&pem.Block{Type: "RSA PRIVATE KEY", Bytes: x509.MarshalPKCS1PrivateKey(key)})
}
