package dashboard

import (
	"slices"
	"strings"
	"time"
)

// A ruleset states the same of each branch it names outright, but only that it
// requires one up to date: classic protection or another ruleset may require
// what it doesn't. Its statements are counted apart from protection rules'. A
// later delivery of a rule or a ruleset that no longer states something takes
// back what it stated before and no read has compared yet.
//
// A protection rule of GitHub states its name, when it changed and, while its
// required checks are enforced, whether a branch must be up to date with its
// base before it merges. That is what a pull request row holds as
// BaseRequiresUpToDate, so it is remembered and compared with the next
// complete read that began after it, and shown nowhere. A rule that is deleted,
// or whose checks are not enforced, states nothing to compare. A name with a
// wildcard covers branches the delivery doesn't list, so it is not compared
// either, and neither is a rule read as unknown (the row has no answer for a
// pull request that isn't behind, or when the rule can't be read).

// UpToDateRule is whether a rule asks for a branch up to date with its base, in
// no forge's words. It is empty when the rule doesn't say.
type UpToDateRule string

const (
	// UpToDateRequired is a rule that asks for the branch to be up to date.
	UpToDateRequired UpToDateRule = "required"
	// UpToDateNotRequired is a rule that enforces checks without asking for it.
	UpToDateNotRequired UpToDateRule = "notRequired"
)

// ruleKey says two facts are about the same rule.
func ruleKey(a, b Fact) bool {
	return a.Forge == b.Forge && a.Repo == b.Repo && a.Rule == b.Rule && a.Ruleset == b.Ruleset
}

// comparableRule says whether f states something a read can be set against.
func comparableRule(f Fact) bool {
	return f.Kind == FactBranchRule && f.Rule != "" && f.UpToDate != "" && !strings.ContainsAny(f.Rule, `*?[\`)
}

// rememberComparedRule keeps p, the newest per rule, and forgets what has
// expired.
func (b *board) rememberComparedRule(p pendingFact, at time.Time) {
	kept := slices.DeleteFunc(slices.Clone(b.comparedRules), func(o pendingFact) bool {
		return at.Sub(o.at) >= pendingLife || ruleKey(o.fact, p.fact)
	})
	if len(kept) >= maxComparedFacts {
		kept = kept[len(kept)-maxComparedFacts+1:]
	}
	b.comparedRules = slices.Concat(kept, []pendingFact{p})
}

// alreadyComparedRule says whether f is the statement compared last for its
// rule, or an older one. A statement whose time couldn't be read (At 0) is
// older than any with a real time.
func (b *board) alreadyComparedRule(f Fact, at time.Time) bool {
	return slices.ContainsFunc(b.comparedRules, func(o pendingFact) bool {
		return at.Sub(o.at) < pendingLife && ruleKey(o.fact, f) &&
			(f.At < o.fact.At || f.At == o.fact.At && f.UpToDate == o.fact.UpToDate)
	})
}

// noteRule remembers what a rule states, once per rule. A delivery out of
// order is told by its time: the later one wins, and the same time with
// another answer, which can't be put in order, is forgotten unseen.
func (b *board) noteRule(c factArrived, at time.Time) {
	f := c.fact
	if !comparableRule(f) {
		b.withdrawRule(f)

		return
	}
	if b.alreadyComparedRule(f, at) {
		return
	}
	same := func(p pendingFact) bool { return p.fact.Kind == FactBranchRule && ruleKey(p.fact, f) }
	ambiguous := false
	if i := slices.IndexFunc(b.pending, same); i >= 0 {
		o := b.pending[i]
		switch {
		case f.At < o.fact.At, f.At == o.fact.At && f.UpToDate == o.fact.UpToDate:
			return
		case f.At == o.fact.At:
			ambiguous = true
			c.seq = max(c.seq, o.seq)
		}
	}
	b.keepPending(c, at, same)
	b.pending[len(b.pending)-1].ambiguous = ambiguous
}

// withdrawRule drops the statements still to be compared that f, a rule or a
// ruleset that states nothing, is no older than: of the same rule, or of every
// branch of the same ruleset.
func (b *board) withdrawRule(f Fact) {
	if f.Kind != FactBranchRule || f.Rule == "" && f.Ruleset == 0 {
		return
	}
	b.pending = slices.DeleteFunc(slices.Clone(b.pending), func(p pendingFact) bool {
		o := p.fact

		return o.Kind == FactBranchRule && o.Forge == f.Forge && o.Repo == f.Repo && o.Ruleset == f.Ruleset &&
			o.At <= f.At && (f.Rule == "" || o.Rule == f.Rule)
	})
}

// compareRule sets the rule against the pull requests a read has that are based
// on its branch and know whether their base requires them up to date.
func (p pendingFact) compareRule(prs []PullRequest) []Comparison {
	f := p.fact
	if p.ambiguous {
		return nil
	}
	var out []Comparison
	for _, pr := range prs {
		if pr.Forge != f.Forge || pr.Repo != f.Repo || pr.BaseBranch != f.Rule || pr.BaseRequiresUpToDate == nil {
			continue
		}
		read := UpToDateNotRequired
		if *pr.BaseRequiresUpToDate {
			read = UpToDateRequired
		}
		out = append(out, Comparison{Fact: f, Row: ItemPullRequest, Number: pr.Number, Stated: string(f.UpToDate), Read: string(read), Differs: f.UpToDate != read})
	}

	return out
}
