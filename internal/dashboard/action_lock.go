package dashboard

import (
	"slices"
	"time"
)

// LockScope says how much of a forge's actions are locked.
type LockScope string

const (
	// LockAll locks every action.
	LockAll LockScope = "all"
	// LockREST locks the actions that spend the REST budget.
	LockREST LockScope = "rest"
	// LockGraphQL locks the actions that spend the GraphQL budget.
	LockGraphQL LockScope = "graphql"
)

// ActionLock is which of a forge's actions can't run, and why. Matches
// components.schemas.ActionLock.
type ActionLock struct {
	Scope LockScope `json:"scope"`
	// Code is ActionRateLimited or ActionForgeUnreachable.
	Code    ActionCode   `json:"code"`
	Actions []ActionName `json:"actions"`
	// ResetsAt is the first reset among the spent budgets, set only with
	// ActionRateLimited.
	ResetsAt *time.Time `json:"resetsAt,omitempty"`
}

const rateLimitedWords = "The forge's API rate limit is reached. Try again once it resets."

// everyAction lists the actions in the order a lock names them.
func everyAction() []ActionName {
	return []ActionName{
		ActionMerge, ActionClose, ActionUpdateBranch, ActionAutoMerge, ActionCancelAutoMerge,
		ActionDependabotRebase, ActionDependabotRecreate, ActionRenovateRebase,
		ActionCancelRenovateRebase, ActionRerunChecks, ActionCancelRun,
	}
}

// spendsGraphQL is true for the actions that go over GraphQL: arming and
// disarming on a forge that holds the armed merge itself. Everywhere else an
// action spends the REST budget.
func spendsGraphQL(forge Forge, action ActionName) bool {
	return forgeMergesArmed(forge) && (action == ActionAutoMerge || action == ActionCancelAutoMerge)
}

func spent(rl *RateLimit, now time.Time) bool {
	return rl != nil && rl.Limit > 0 && rl.Remaining == 0 && rl.ResetsAt.After(now)
}

// ActionLockOf is what a forge's health locks at now, or nil when nothing is.
// A forge that can't be asked locks everything; a spent budget locks only the
// actions that spend it (#6348). AllowedActionsOn reads the same answer.
func ActionLockOf(h ForgeHealth, now time.Time) *ActionLock {
	if !ClaimOf(ClaimAction, h, true).ActionsOpen {
		return &ActionLock{Scope: LockAll, Code: ActionForgeUnreachable, Actions: everyAction()}
	}

	rest, graphQL := spent(h.RateLimitREST, now), spent(h.RateLimitGraphQL, now)
	var locked []ActionName
	var resetsAt *time.Time
	for _, action := range everyAction() {
		budget, isSpent := h.RateLimitREST, rest
		if spendsGraphQL(h.Forge, action) {
			budget, isSpent = h.RateLimitGraphQL, graphQL
		}
		if !isSpent {
			continue
		}
		locked = append(locked, action)
		if resetsAt == nil || budget.ResetsAt.Before(*resetsAt) {
			reset := budget.ResetsAt
			resetsAt = &reset
		}
	}
	if len(locked) == 0 {
		return nil
	}
	scope := LockREST
	switch {
	case len(locked) == len(everyAction()):
		scope = LockAll
	case !slices.Contains(locked, ActionMerge):
		scope = LockGraphQL
	}

	return &ActionLock{Scope: scope, Code: ActionRateLimited, Actions: locked, ResetsAt: resetsAt}
}

// WithActionLocks returns the entries with ActionLock filled in. It copies, so
// the snapshot's own entries stay as read.
func WithActionLocks(forges []ForgeHealth, now time.Time) []ForgeHealth {
	if forges == nil {
		return nil
	}
	out := make([]ForgeHealth, len(forges))
	for i, h := range forges {
		h.ActionLock = ActionLockOf(h, now)
		if h.ActionLock != nil {
			h.ActionLock.Actions = publicActionNames(h.ActionLock.Actions)
		}
		out[i] = h
	}

	return out
}
