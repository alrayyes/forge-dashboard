package dashboard_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
)

func TestIncludedActionsUSD(t *testing.T) {
	t.Parallel()

	for plan, want := range map[string]float64{"free": 12, "Free": 12, "team": 18, "pro": 18} {
		got, known := dashboard.IncludedActionsUSD(plan)
		assert.True(t, known, plan)
		assert.InDelta(t, want, got, 0.001, plan)
	}
	for _, plan := range []string{"", "enterprise", "business_plus"} {
		_, known := dashboard.IncludedActionsUSD(plan)
		assert.False(t, known, plan)
	}
}

func TestUsedActionsAllowance_CountsDiscountedPrivateComputeOnly(t *testing.T) {
	t.Parallel()

	items := []dashboard.BillingItem{
		{Product: "actions", SKU: "Actions Linux", UnitType: "Minutes", Repository: "secret", Quantity: 100, DiscountUSD: 0.8},
		{Product: "Actions", SKU: "Actions Linux", UnitType: "minutes", Repository: "acme/inside", Quantity: 10, DiscountUSD: 0.1},
		{Product: "sandbox", SKU: "sandbox_linux", UnitType: "Hours", Repository: "secret", Quantity: 3, DiscountUSD: 0.5},
		{Product: "actions", SKU: "Actions Linux", UnitType: "Minutes", Repository: "unheard-of", Quantity: 5, DiscountUSD: 0.04},
		{Product: "actions", SKU: "Actions Linux", UnitType: "Minutes", Repository: "open", Quantity: 1000, DiscountUSD: 8},
		{Product: "actions", SKU: "Actions storage", UnitType: "GigabyteHours", Repository: "secret", Quantity: 7, DiscountUSD: 2},
		{Product: "sandbox", SKU: "sandbox_snapshot", UnitType: "GigabyteHours", Repository: "secret", Quantity: 7, DiscountUSD: 2},
		{Product: "actions", SKU: "actions_self_hosted_linux", UnitType: "Minutes", Repository: "secret", Quantity: 50, DiscountUSD: 1},
		{Product: "actions", SKU: "Actions Self-hosted Linux", UnitType: "Minutes", Repository: "secret", Quantity: 50, DiscountUSD: 1},
		// Paid for, past the included amount: no dollars taken, still minutes used.
		{Product: "actions", SKU: "Actions Linux", UnitType: "Minutes", Repository: "secret", Quantity: 20},
		{Product: "copilot", SKU: "Copilot premium", UnitType: "Requests", Repository: "secret", Quantity: 7, DiscountUSD: 3},
	}
	public := func(repo string) bool { return repo == "acme/open" }

	used, minutes := dashboard.UsedActionsAllowance("Acme", items, public)

	assert.InDelta(t, 1.44, used, 0.001)
	assert.InDelta(t, 135, minutes, 0.001)
}
