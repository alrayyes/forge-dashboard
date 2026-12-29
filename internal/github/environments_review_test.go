package github_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
)

func TestFetch_Deployments_ADeliveryDuringAReadIsNotLost(t *testing.T) {
	t.Parallel()
	f, c := newDeploymentForge(t, deployed("production", "ACTIVE", shaA, nil, "2026-12-22T10:00:00Z"))
	f.set(func() {
		f.during = func() {
			c.Forget(dashboard.Fact{Kind: dashboard.FactDeployment, Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a"})
		}
	})

	sweptRow(t, c)
	sweptRow(t, c)

	assert.Len(t, f.queries, 2, "what was read before the delivery is read again")
}
