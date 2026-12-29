package github

import (
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
)

func rememberingDeployments(t *testing.T) *Client {
	t.Helper()
	c := NewClient("token", "")
	for _, full := range []string{"o/r", "o/other"} {
		c.deployments.Store(full, deploymentsEntry{value: []dashboard.MainBranchDeployment{{Environment: "production"}}, at: time.Now()})
	}

	return c
}

func TestClient_Forget_ADeploymentDropsThatRepositorysKeptAnswerOnly(t *testing.T) {
	t.Parallel()
	c := rememberingDeployments(t)

	NewMulti([]Member{{Source: c}}).Forget(dashboard.Fact{Kind: dashboard.FactDeployment, Forge: dashboard.ForgeGitHub, Repo: "o/r"})

	dropped, _ := c.keptEntry("o/r")
	kept, _ := c.keptEntry("o/other")
	assert.False(t, dropped.fresh(), "the next read asks again")
	assert.Len(t, dropped.value, 1, "what had been read stays until that read answers")
	assert.True(t, kept.fresh(), "another repository keeps its answer")
}

func TestClient_Forget_ADeploymentDropsARefusalToo(t *testing.T) {
	t.Parallel()
	c := NewClient("token", "")
	c.deployments.Store("o/r", deploymentsEntry{at: time.Now(), refused: true})

	c.Forget(dashboard.Fact{Kind: dashboard.FactDeployment, Forge: dashboard.ForgeGitHub, Repo: "o/r"})

	_, held := c.deployments.Load("o/r")
	assert.False(t, held, "a permission granted since is found at once")
}

func TestClient_Forget_OtherFactsLeaveTheDeploymentsAlone(t *testing.T) {
	t.Parallel()
	c := rememberingDeployments(t)

	for _, kind := range []dashboard.FactKind{dashboard.FactPush, dashboard.FactCheck, dashboard.FactRelease, dashboard.FactBranchRule} {
		c.Forget(dashboard.Fact{Kind: kind, Forge: dashboard.ForgeGitHub, Repo: "o/r", Commit: "abc"})
	}

	kept, _ := c.keptEntry("o/r")
	assert.True(t, kept.fresh())
}
