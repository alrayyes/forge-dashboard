package dashboard_test

import (
	"context"
	"fmt"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
)

// cancelledListClient fails the way a real HTTP client does when the context
// ends mid-request: with the context's own error.
type cancelledListClient struct{ fakeForgeClient }

func (c *cancelledListClient) ListRepos(ctx context.Context) ([]dashboard.RepoRef, error) {
	<-ctx.Done()

	return nil, fmt.Errorf("list repos: %w", ctx.Err())
}

func TestAggregator_Refresh_CancelledByShutdown_DoesNotPublishForgeUnreachable(t *testing.T) {
	t.Parallel()

	src := dashboard.NewGenericSource(dashboard.ForgeGitHub, &cancelledListClient{}, 4)
	agg := dashboard.NewAggregator([]dashboard.Source{src})
	ctx, cancel := context.WithCancel(t.Context())
	cancel()

	agg.Refresh(ctx)

	for _, h := range agg.Get().Forges {
		assert.True(t, h.Reachable || h.Starting, "a read the process cancelled says nothing about the forge: %+v", h)
	}
}
