package api_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/getkin/kin-openapi/openapi3"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// ForgeHealth.rateLimits lists the named budgets (#5239); the spec and the Go
// names must agree, and the old fields stay, marked deprecated.
func TestContract_ForgeHealthRateLimitsIsInTheSpec(t *testing.T) {
	t.Parallel()

	doc, err := openapi3.NewLoader().LoadFromFile("../../api/openapi.yaml")
	require.NoError(t, err)

	health := doc.Components.Schemas["ForgeHealth"].Value
	require.NotNil(t, health.Properties["rateLimits"])
	assert.True(t, health.Properties["rateLimitGraphQL"].Value.Deprecated)
	assert.True(t, health.Properties["rateLimitREST"].Value.Deprecated)

	var names []any
	names = append(names, doc.Components.Schemas["RateLimitBudget"].Value.Properties["name"].Value.Enum...)
	assert.ElementsMatch(t, []any{string(dashboard.BudgetGraphQL), string(dashboard.BudgetREST)}, names)
}

// ForgeApiBudget.rateLimits lists the same budgets, each GraphQL one with a
// poll cost; the old fields stay, deprecated.
func TestContract_ForgeApiBudgetRateLimitsIsInTheSpec(t *testing.T) {
	t.Parallel()

	doc, err := openapi3.NewLoader().LoadFromFile("../../api/openapi.yaml")
	require.NoError(t, err)

	budget := doc.Components.Schemas["ForgeApiBudget"].Value
	require.NotNil(t, budget.Properties["rateLimits"])
	assert.Contains(t, budget.Required, "rateLimits")
	assert.True(t, budget.Properties["rateLimitGraphQL"].Value.Deprecated)
	assert.True(t, budget.Properties["rateLimitREST"].Value.Deprecated)

	cost := doc.Components.Schemas["PollCost"].Value
	var states []any
	states = append(states, cost.Properties["state"].Value.Enum...)
	assert.ElementsMatch(t, []any{string(dashboard.PollCostKnown), string(dashboard.PollCostUnknown)}, states)
}
