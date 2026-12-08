package api_test

import (
	"encoding/json"
	"io"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// An already_merged refusal carries who merged and when, as far as the forge
// said (#6187). Whatever it didn't say is left out of the answer.
func TestPullRequestMerge_AlreadyMerged_SaysWhoAndWhenTheForgeReported(t *testing.T) {
	t.Parallel()

	at := time.Date(2026, 10, 1, 10, 0, 0, 0, time.UTC)
	cases := []struct {
		name  string
		state dashboard.PullRequestState
		want  map[string]string
	}{
		{"both", dashboard.PullRequestState{Merged: true, Closed: true, MergedBy: "octo", MergedAt: &at}, map[string]string{"mergedBy": "octo", "mergedAt": "2026-10-01T10:00:00Z"}},
		{"neither", dashboard.PullRequestState{Merged: true, Closed: true}, map[string]string{}},
		{"closed, not merged", dashboard.PullRequestState{Closed: true, MergedBy: "octo", MergedAt: &at}, map[string]string{}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			source := &fakePullRequestMergerSource{
				forge:    dashboard.ForgeGitHub,
				mergeErr: mergeRefusal(dashboard.ForgeErrorConflict, "github: PUT x: Pull Request is not mergeable"),
				state:    tc.state,
			}
			srvURL, sessionCookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, source)

			resp := postMergePullRequest(t, srvURL, sessionCookie, "github", "alrayyes/a", 1)
			defer func() { _ = resp.Body.Close() }()

			raw, err := io.ReadAll(resp.Body)
			require.NoError(t, err)
			got := map[string]any{}
			require.NoError(t, json.Unmarshal(raw, &got))
			for _, key := range []string{"mergedBy", "mergedAt"} {
				if want, ok := tc.want[key]; ok {
					assert.Equal(t, want, got[key], key)
				} else {
					assert.NotContains(t, got, key)
				}
			}
		})
	}
}
