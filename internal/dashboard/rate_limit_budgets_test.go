package dashboard_test

import (
	"encoding/json"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestRateLimitBudgets_ListEachReportedBudgetByName(t *testing.T) {
	t.Parallel()

	reset := time.Date(2026, 12, 4, 10, 0, 0, 0, time.UTC)
	gql := &dashboard.RateLimit{Limit: 5000, Remaining: 4000, ResetsAt: reset, Cost: 1}
	rest := &dashboard.RateLimit{Limit: 5000, Remaining: 10, ResetsAt: reset}
	caps, _ := dashboard.CapabilitiesOf(dashboard.ForgeGitHub)

	got := dashboard.RateLimitBudgets(dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, RateLimitGraphQL: gql, RateLimitREST: rest})
	assert.Equal(t, []dashboard.RateLimitBudget{
		{
			Name: dashboard.BudgetGraphQL, Limit: 5000, Remaining: 4000, ResetsAt: reset, HelpURL: caps.RateLimitDocsURL,
			PollCost: &dashboard.PollCost{State: dashboard.PollCostKnown, Points: 1},
		},
		{Name: dashboard.BudgetREST, Limit: 5000, Remaining: 10, ResetsAt: reset, HelpURL: caps.RateLimitDocsURL},
	}, got)
}

func TestRateLimitBudgets_OneBudgetForAForgeWithOne(t *testing.T) {
	t.Parallel()

	rest := &dashboard.RateLimit{Limit: 100, Remaining: 5, ResetsAt: time.Unix(0, 0).UTC()}
	got := dashboard.RateLimitBudgets(dashboard.ForgeHealth{Forge: dashboard.ForgeForgejo, RateLimitREST: rest})
	require.Len(t, got, 1)
	assert.Equal(t, dashboard.BudgetREST, got[0].Name)
	assert.Empty(t, got[0].HelpURL)
}

func TestRateLimitBudgets_NoneWhenNoneReported(t *testing.T) {
	t.Parallel()

	assert.Equal(t, []dashboard.RateLimitBudget{}, dashboard.RateLimitBudgets(dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub}))
}

func TestForgeHealth_SendsTheBudgetListAndNotTheOldFields(t *testing.T) {
	t.Parallel()

	rest := &dashboard.RateLimit{Limit: 100, Remaining: 5, ResetsAt: time.Unix(0, 0).UTC()}
	b, err := json.Marshal(dashboard.ForgeHealth{Forge: dashboard.ForgeForgejo, RateLimitREST: rest})
	require.NoError(t, err)
	assert.Contains(t, string(b), `"rateLimits":[{"name":"rest","limit":100,"remaining":5`)
	assert.NotContains(t, string(b), "rateLimitREST")
	assert.NotContains(t, string(b), "rateLimitGraphQL")

	b, err = json.Marshal(dashboard.ForgeHealth{Forge: dashboard.ForgeForgejo})
	require.NoError(t, err)
	assert.NotContains(t, string(b), "rateLimits")
}

func TestRateLimitBudgets_AGraphQLCostTheBackendLacksIsUnknownNotZero(t *testing.T) {
	t.Parallel()

	gql := &dashboard.RateLimit{Limit: 5000, Remaining: 4000, ResetsAt: time.Unix(0, 0).UTC()}
	got := dashboard.RateLimitBudgets(dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, RateLimitGraphQL: gql})
	require.Len(t, got, 1)
	require.NotNil(t, got[0].PollCost)
	assert.Equal(t, dashboard.PollCostUnknown, got[0].PollCost.State)

	b, err := json.Marshal(got[0].PollCost)
	require.NoError(t, err)
	assert.JSONEq(t, `{"state":"unknown"}`, string(b))
}

func TestRateLimitBudgets_ARESTBudgetHasNoPollCost(t *testing.T) {
	t.Parallel()

	rest := &dashboard.RateLimit{Limit: 100, Remaining: 5, ResetsAt: time.Unix(0, 0).UTC()}
	got := dashboard.RateLimitBudgets(dashboard.ForgeHealth{Forge: dashboard.ForgeForgejo, RateLimitREST: rest})
	require.Len(t, got, 1)
	assert.Nil(t, got[0].PollCost)
}

func rateLimitKindOf(t *testing.T, h dashboard.ForgeHealth) string {
	t.Helper()

	b, err := json.Marshal(h)
	require.NoError(t, err)

	var out struct {
		RateLimitKind string `json:"rateLimitKind"`
	}
	require.NoError(t, json.Unmarshal(b, &out))

	return out.RateLimitKind
}

func TestForgeHealth_ForgejoReportsNoBudgetAndSaysItHasNoLimit(t *testing.T) {
	t.Parallel()

	assert.Equal(t, "unlimited", rateLimitKindOf(t, dashboard.ForgeHealth{Forge: dashboard.ForgeForgejo}))
}

func TestForgeHealth_GitHubWithNoBudgetSaysUnreported(t *testing.T) {
	t.Parallel()

	assert.Equal(t, "unreported", rateLimitKindOf(t, dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub}))
}

func TestForgeHealth_AForgeThatReportsABudgetIsLimited(t *testing.T) {
	t.Parallel()

	rest := &dashboard.RateLimit{Limit: 100, Remaining: 5, ResetsAt: time.Unix(0, 0).UTC()}

	assert.Equal(t, "limited", rateLimitKindOf(t, dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, RateLimitREST: rest}))
	assert.Equal(t, "limited", rateLimitKindOf(t, dashboard.ForgeHealth{Forge: dashboard.ForgeForgejo, RateLimitREST: rest}))
}

func TestForgeHealth_AForgeThisBuildDoesNotKnowIsUnreported(t *testing.T) {
	t.Parallel()

	assert.Equal(t, "unreported", rateLimitKindOf(t, dashboard.ForgeHealth{Forge: "gitlab"}))
}
