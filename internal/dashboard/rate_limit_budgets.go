package dashboard

import (
	"encoding/json"
	"fmt"
	"time"
)

// BudgetName says which of a forge's request budgets a RateLimitBudget is.
// Matches components.schemas.RateLimitBudget.name. It is an identifier, not
// display text.
type BudgetName string

// The budgets a forge can report.
const (
	BudgetGraphQL BudgetName = "graphql"
	BudgetREST    BudgetName = "rest"
)

// RateLimitBudget matches components.schemas.RateLimitBudget: one named
// request budget, with the forge's own page about it when it has one.
type RateLimitBudget struct {
	Name      BudgetName `json:"name"`
	Limit     int        `json:"limit"`
	Remaining int        `json:"remaining"`
	ResetsAt  time.Time  `json:"resetsAt"`
	HelpURL   string     `json:"helpUrl,omitempty"`
}

// RateLimitBudgets lists the budgets h reported, so the page draws one entry
// per budget without knowing which forge has which. A budget the forge didn't
// report is left out, never sent as an empty one.
func RateLimitBudgets(h ForgeHealth) []RateLimitBudget {
	caps, _ := CapabilitiesOf(h.Forge)
	out := []RateLimitBudget{}

	for _, b := range []struct {
		name BudgetName
		rl   *RateLimit
	}{{BudgetGraphQL, h.RateLimitGraphQL}, {BudgetREST, h.RateLimitREST}} {
		if b.rl == nil {
			continue
		}

		out = append(out, RateLimitBudget{
			Name: b.name, Limit: b.rl.Limit, Remaining: b.rl.Remaining,
			ResetsAt: b.rl.ResetsAt, HelpURL: caps.RateLimitDocsURL,
		})
	}

	return out
}

// MarshalJSON adds rateLimits, worked out from the two older budget fields, so
// every place that sends a forge's health sends it and it can't drift.
func (h ForgeHealth) MarshalJSON() ([]byte, error) {
	type plain ForgeHealth

	h.RateLimits = RateLimitBudgets(h)

	b, err := json.Marshal(plain(h))
	if err != nil {
		return nil, fmt.Errorf("marshal forge health: %w", err)
	}

	return b, nil
}
