package dashboard_test

import (
	"context"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/forgejo"
	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// A reply that can't be read says nothing about whether the forge would reopen
// the pull request, so the dialog must not claim a refusal and drop its Retry.
func TestClassifyActionRefusalFor_Reopen_AnUnreadableReplyIsNoRefusal(t *testing.T) {
	t.Parallel()

	reopeners := map[string]func(ctx context.Context, url string) error{
		"GitHub": func(ctx context.Context, url string) error {
			return github.NewClient("token", "", url).ReopenPullRequest(ctx, "o", "r", 1)
		},
		"Forgejo": func(ctx context.Context, url string) error {
			return forgejo.NewClient(url, "token", "").ReopenPullRequest(ctx, "o", "r", 1)
		},
	}

	for name, reopen := range reopeners {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			err := reopen(t.Context(), wholeNotJSONServer(t).URL)
			require.Error(t, err)

			got := dashboard.ClassifyActionRefusalFor(dashboard.PullRequestActionReopen, err, nil)

			assert.Equal(t, dashboard.ActionUnknown, got.Code)
			assert.NotContains(t, got.Message, "invalid character")
		})
	}
}
