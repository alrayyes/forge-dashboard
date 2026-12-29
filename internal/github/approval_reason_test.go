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

func TestFetch_Environments_SomeoneWhoIsNoReviewerIsToldSo(t *testing.T) {
	t.Parallel()
	f, c := newDeploymentForge(t, deployed("staging", "WAITING", shaB, nil, "2026-12-22T10:00:00Z"))
	pending := pendingOn(1, "staging")
	pending[0]["current_user_can_approve"] = false
	f.set(func() { f.pending = pending })

	attempt := environmentsOf(t, sweptRow(t, c))["staging"].Attempt

	require.NotNil(t, attempt)
	assert.False(t, attempt.CanApprove)
	assert.Equal(t, dashboard.ApproveNotReviewer, attempt.CannotApprove)
	assert.Empty(t, attempt.Environments)
}

// One approval of a run deploys to every environment of it that waits for the
// person, so the row names them.
func TestFetch_Environments_AnApprovalNamesEveryEnvironmentItDeploysTo(t *testing.T) {
	t.Parallel()
	f, c := newDeploymentForge(t, deployed("staging", "WAITING", shaB, nil, "2026-12-22T10:00:00Z"))
	others := pendingOn(3, "theirs")
	others[0]["current_user_can_approve"] = false
	f.set(func() {
		f.pending = append(append(pendingOn(1, "staging"), pendingOn(2, "production")...), others...)
	})

	attempt := environmentsOf(t, sweptRow(t, c))["staging"].Attempt

	require.NotNil(t, attempt)
	assert.True(t, attempt.CanApprove)
	assert.Empty(t, attempt.CannotApprove)
	assert.Equal(t, []string{"production", "staging"}, attempt.Environments)
}

// appWaits is a GitHub App client on a forge where run 9 waits for a review on
// staging. deployments is the installation's Deployments level, "" where
// GitHub names no permissions.
func appWaits(t *testing.T, deployments string, canApprove bool) *github.Client {
	t.Helper()
	mux := http.NewServeMux()
	mux.HandleFunc(fmt.Sprintf("/app/installations/%d/access_tokens", testInstallationID), func(w http.ResponseWriter, _ *http.Request) {
		token := map[string]any{"token": "installation-token", "expires_at": time.Now().Add(time.Hour).UTC().Format(time.RFC3339)}
		if deployments != "" {
			token["permissions"] = map[string]any{"deployments": deployments, "metadata": "read"}
		}
		writeJSON(t, w, token)
	})
	mux.HandleFunc("/repos/alrayyes/a/actions/runs/9/pending_deployments", func(w http.ResponseWriter, _ *http.Request) {
		pending := pendingOn(1, "staging")
		pending[0]["current_user_can_approve"] = canApprove
		writeJSON(t, w, pending)
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	c, err := github.NewAppClient(1, testInstallationID, testAppPrivateKeyPEM, srv.URL)
	require.NoError(t, err)

	return c
}

func TestReviewWait_AnAppSaysWhyItsOwnerCannotApprove(t *testing.T) {
	t.Parallel()
	cases := map[string]struct {
		deployments        string
		linked, gitHubSays bool
		want               dashboard.ApproveBlock
	}{
		"no linked account":              {"write", false, false, dashboard.ApproveNoLinkedAccount},
		"the app only reads deployments": {"read", true, true, dashboard.ApproveMissingPermission},
		"not a reviewer":                 {"write", true, false, dashboard.ApproveNotReviewer},
		"a reviewer":                     {"write", true, true, ""},
		"permissions GitHub didn't name": {"", true, true, ""},
	}
	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			c := appWaits(t, tc.deployments, tc.gitHubSays)
			if tc.linked {
				c.SetCommandBearer(func() (string, error) { return "user-token", nil })
			}

			wait, err := c.ReviewWait(t.Context(), "alrayyes", "a", 9)

			require.NoError(t, err)
			require.Len(t, wait.Environments, 1)
			assert.Equal(t, tc.want, wait.Environments[0].Blocked)
			assert.Equal(t, tc.want == "", wait.Environments[0].CanApprove)
		})
	}
}
