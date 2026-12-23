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

// PollCostState says whether the backend knows what a poll costs. Matches
// components.schemas.PollCost.state.
type PollCostState string

// The states a poll cost can be in. Unknown is never sent as zero points.
const (
	PollCostKnown   PollCostState = "known"
	PollCostUnknown PollCostState = "unknown"
)

// PollCost matches components.schemas.PollCost.
type PollCost struct {
	State  PollCostState `json:"state"`
	Points int           `json:"points,omitempty"`
}

// RateLimitKind says whether a forge has a request limit. Matches
// components.schemas.ForgeHealth.rateLimitKind.
type RateLimitKind string

// The kinds. Unreported is a forge that has a limit and sent none, never a
// forge without one.
const (
	RateLimitLimited    RateLimitKind = "limited"
	RateLimitUnlimited  RateLimitKind = "unlimited"
	RateLimitUnreported RateLimitKind = "unreported"
)

// rateLimitKindOf is limited when h reported a budget, unlimited when the
// forge has no limit to report, and unreported otherwise.
func rateLimitKindOf(h ForgeHealth) RateLimitKind {
	if len(h.RateLimits) > 0 {
		return RateLimitLimited
	}

	if caps, _ := CapabilitiesOf(h.Forge); caps.NoRateLimit {
		return RateLimitUnlimited
	}

	return RateLimitUnreported
}

// RateLimitBudget matches components.schemas.RateLimitBudget: one named
// request budget, with the forge's own page about it when it has one.
type RateLimitBudget struct {
	Name      BudgetName `json:"name"`
	Limit     int        `json:"limit"`
	Remaining int        `json:"remaining"`
	ResetsAt  time.Time  `json:"resetsAt"`
	HelpURL   string     `json:"helpUrl,omitempty"`
	// PollCost is set on the GraphQL budget only.
	PollCost *PollCost `json:"pollCost,omitempty"`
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

		budget := RateLimitBudget{
			Name: b.name, Limit: b.rl.Limit, Remaining: b.rl.Remaining,
			ResetsAt: b.rl.ResetsAt, HelpURL: caps.RateLimitDocsURL,
		}
		if b.name == BudgetGraphQL {
			budget.PollCost = pollCostOf(b.rl)
		}

		out = append(out, budget)
	}

	return out
}

// MarshalJSON adds rateLimits, worked out from the two older budget fields, so
// every place that sends a forge's health sends it and it can't drift.
func (h ForgeHealth) MarshalJSON() ([]byte, error) {
	type plain ForgeHealth

	h.RateLimits = RateLimitBudgets(h)
	h.RateLimitKind = rateLimitKindOf(h)

	b, err := json.Marshal(plain(h))
	if err != nil {
		return nil, fmt.Errorf("marshal forge health: %w", err)
	}

	return b, nil
}

// pollCostOf reads the cost the last GraphQL call was charged. A call whose
// cost wasn't read (a mutation, or a forge that doesn't say) is unknown, never
// zero points.
func pollCostOf(rl *RateLimit) *PollCost {
	if rl.Cost <= 0 {
		return &PollCost{State: PollCostUnknown}
	}

	return &PollCost{State: PollCostKnown, Points: rl.Cost}
}
