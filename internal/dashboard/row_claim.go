package dashboard

import (
	"slices"
	"time"
)

// ClaimKind is what a row is about to claim: a conflict flag, any other fact
// the forge reports (behind, checks, merge status, auto-merge), or whether a
// control may be offered.
type ClaimKind string

const (
	// ClaimConflict is a conflict flag.
	ClaimConflict ClaimKind = "conflict"
	// ClaimState is any other fact the forge reports.
	ClaimState ClaimKind = "state"
	// ClaimAction is whether a control may be offered. It differs from
	// ClaimState in one case: a read refused for the rate limit leaves the
	// rows old but the controls open, for ActionLockOf to close by budget.
	ClaimAction ClaimKind = "action"
)

// ClaimTrust is how far a row's claim can be trusted.
type ClaimTrust string

const (
	// ClaimConfirmed means the forge answered.
	ClaimConfirmed ClaimTrust = "confirmed"
	// ClaimCarriedOver means the forge can't be asked, so the row is an
	// earlier answer.
	ClaimCarriedOver ClaimTrust = "carried_over"
	// ClaimUnknown means the forge answered but has not said (an
	// unconfirmed conflict).
	ClaimUnknown ClaimTrust = "unknown"
)

// RowClaim is what a row may claim given its forge's health.
type RowClaim struct {
	State ClaimTrust
	// Since is when the rows on show were read, when known.
	Since *time.Time
	// ActionsOpen is false while the forge can't be asked. A spent request
	// budget is a separate question (ActionLockOf), not a claim about the
	// data's age.
	ActionsOpen bool
	// Reason says why the claim is not confirmed; empty when it is.
	Reason string
}

// ClaimOf is the one place the server decides what a row may claim while its
// forge is unreachable or has never been read, so no caller reads Reachable,
// Starting or StaleSince for that itself (#3968). It reads the forge's health
// and never its name, so a row from any forge gets the same answer. answered is false when the forge
// has not said, which only a conflict can be. The web's rowClaim
// (web/src/lib/data/row-claim.ts) is the same rule.
func ClaimOf(kind ClaimKind, h ForgeHealth, answered bool) RowClaim {
	if !h.Reachable || h.Starting || h.NeverRead() {
		claim := carriedOver(h.StaleSince)
		if kind == ClaimAction && refusedForBudget(h) {
			claim.ActionsOpen, claim.Reason = true, refusedWords
		}

		return claim
	}
	if kind == ClaimConflict && !answered {
		return RowClaim{
			State:       ClaimUnknown,
			ActionsOpen: true,
			Reason:      "The forge hasn't confirmed it.",
		}
	}

	return RowClaim{State: ClaimConfirmed, ActionsOpen: true}
}

// refusedForBudget is true when the forge answered that a request budget is
// spent and says which budgets it has. With no figures there is nothing to
// tell which actions would still go through, so they all stay locked.
func refusedForBudget(h ForgeHealth) bool {
	return h.ErrorKind == ForgeErrorRateLimited && !h.Starting && !h.NeverRead() &&
		(h.RateLimitREST != nil || h.RateLimitGraphQL != nil)
}

// ClaimOfRow is ClaimOf for a row that carries its own since-time (a main
// branch row or a repo, StaleSince): a row with one is an earlier answer, with
// the words and since-time ClaimOf gives a forge that can't be asked. No
// caller tests a row's StaleSince for that itself (#3993).
func ClaimOfRow(kind ClaimKind, since *time.Time) RowClaim {
	if since != nil {
		return carriedOver(since)
	}

	return ClaimOf(kind, ForgeHealth{Reachable: true}, true)
}

// HostsOf is the health entries a row of kind forge is judged by: the snapshot
// holds one per host, and a row names its forge kind, not its host.
func HostsOf(forges []ForgeHealth, forge Forge) []ForgeHealth {
	var hosts []ForgeHealth
	for _, h := range forges {
		if h.Forge == forge {
			hosts = append(hosts, h)
		}
	}

	return hosts
}

// HostsForReadRepo is hosts as they judge a row of a repository that carries no
// stale mark. After a full refresh that failed for an unknown reason, such a
// repository has been read since, so that failure no longer says its rows are
// old (#6364). Spent budgets still count, and any other failure stands.
func HostsForReadRepo(hosts []ForgeHealth) []ForgeHealth {
	out := slices.Clone(hosts)
	for i := range out {
		if out[i].ErrorKind == ForgeErrorUnknown && !out[i].Starting && !out[i].NeverRead() {
			out[i].Reachable = true
		}
	}

	return out
}

// carriedOverWords is the web's sentence for a carried-over row with no
// since-time (web/src/lib/data/row-claim.ts), word for word. The since-time travels
// in RowClaim.Since, not in the text.
const carriedOverWords = "Showing data. The forge isn't answering yet, so this may be an earlier answer, and no action can run until it does."

const refusedWords = "The forge's rate limit refused the last read, so this may be an earlier answer."

func carriedOver(since *time.Time) RowClaim {
	return RowClaim{
		State:       ClaimCarriedOver,
		Since:       since,
		ActionsOpen: false,
		Reason:      carriedOverWords,
	}
}
