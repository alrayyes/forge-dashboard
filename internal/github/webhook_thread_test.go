package github_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestWebhookChange_AReviewThreadStatesWhetherItIsOpen(t *testing.T) {
	t.Parallel()

	for action, want := range map[string]dashboard.ThreadState{
		"resolved":   dashboard.ThreadResolved,
		"unresolved": dashboard.ThreadUnresolved,
		"edited":     "",
	} {
		t.Run(action, func(t *testing.T) {
			t.Parallel()

			got, ok := github.WebhookChange([]byte(`{"action":"` + action + `","pull_request":{"number":4},"thread":{},"repository":{"full_name":"o/r"}}`))

			require.True(t, ok)
			assert.Equal(t, []dashboard.Fact{{Kind: dashboard.FactReview, Forge: dashboard.ForgeGitHub, Repo: "o/r", Number: 4, Thread: want}}, got.Facts)
		})
	}
}

func TestWebhookChange_OnlyAThreadStatesAThread(t *testing.T) {
	t.Parallel()

	for _, action := range []string{"resolved", "unresolved"} {
		t.Run(action, func(t *testing.T) {
			t.Parallel()

			got, ok := github.WebhookChange([]byte(`{"action":"` + action + `","pull_request":{"number":4},"comment":{},"repository":{"full_name":"o/r"}}`))

			require.True(t, ok)
			require.Len(t, got.Facts, 1)
			assert.Empty(t, got.Facts[0].Thread)
		})
	}
}
