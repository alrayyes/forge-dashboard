package dashboard

import (
	"slices"
	"strconv"
)

// StackPosition is where a pull request sits in a stack of pull requests
// (#860). Matches components.schemas.StackPosition.
type StackPosition struct {
	// Position is 1 for the bottom of the stack, 2 for a pull request
	// stacked directly on it, and so on.
	Position int `json:"position"`
	// Size is how many open pull requests the stack holds.
	Size int `json:"size"`
	// ID names the stack: the same on every member, opaque to a client.
	ID string `json:"id"`
	// Members is the open pull requests of the stack, bottom to top. Equal on
	// every member.
	Members []int `json:"members"`
	// State is the worst CI state among the members. Equal on every member.
	State CIStatus `json:"state"`
	// Checks is the members' check counts summed, left out when any member's
	// counts are not reliable.
	Checks *CheckCounts `json:"checks,omitempty"`
	// Total and Merged say how many pull requests the stack had and how many of
	// them merged, from what this server saw merge. Both are left out, or
	// neither, where that is not known (after a restart, say).
	Total  int `json:"total,omitempty"`
	Merged int `json:"merged,omitempty"`
}

// StackRef names the pull request another is stacked on. Matches
// components.schemas.StackRef.
type StackRef struct {
	Number int    `json:"number"`
	URL    string `json:"url"`
}

// orEmptyIssues is refs, or an empty list where there is none, so the JSON is
// an array.
func orEmptyIssues(refs []IssueRef) []IssueRef {
	if refs == nil {
		return []IssueRef{}
	}

	return refs
}

// AnnotateStacks fills Stack, StackedOn and StackChildren on every pull
// request in prs, replacing whatever was there (#860). Pull request B is
// stacked on A when B's base branch is A's head branch, in the same
// repository on the same forge, and neither is a fork. A branch with several
// open pull requests takes the lowest-numbered one as parent, and a loop of
// branches is treated as no stack at all. prs holds open pull requests only,
// so a base branch no open pull request owns is not flagged. It also turns a
// missing ClosesIssues, MentionsIssues or RefsIssues into an empty list, the one pass every snapshot goes
// through, so the field is never null on the wire.
func AnnotateStacks(prs []PullRequest) {
	StackHistory{}.Annotate(prs)
}

// mergedMember is a pull request that merged out of a stack, with the open
// pull requests that sat directly on it then.
type mergedMember struct {
	forge    Forge
	repo     string
	number   int
	children []int
}

// StackHistory is what the server saw merge out of stacks that still have an
// open pull request, so a stack can say how many of its members merged. A
// value: Remember and Annotate return the next one. It lives in memory only,
// so a restart forgets it.
type StackHistory struct {
	merged []mergedMember
}

// Empty is whether nothing is remembered.
func (h StackHistory) Empty() bool { return len(h.merged) == 0 }

// Remember is h plus pr, a pull request that just merged, if it was in a stack
// with open children. pr is the row as it was open, with its stack fields.
func (h StackHistory) Remember(pr PullRequest) StackHistory {
	if len(pr.StackChildren) == 0 {
		return h
	}
	// A pull request merges once: a second report of it replaces the first.
	next := slices.DeleteFunc(slices.Clone(h.merged), func(m mergedMember) bool {
		return m.forge == pr.Forge && m.repo == pr.Repo && m.number == pr.Number
	})
	next = append(next, mergedMember{pr.Forge, pr.Repo, pr.Number, slices.Clone(pr.StackChildren)})

	return StackHistory{merged: next}
}

// Annotate is AnnotateStacks with what h remembers. It returns h without the
// merged pull requests no open stack reaches any more.
func (h StackHistory) Annotate(prs []PullRequest) StackHistory {
	return h.annotate(prs)
}

func (h StackHistory) annotate(prs []PullRequest) StackHistory {
	for i := range prs {
		prs[i].Stack = nil
		prs[i].StackedOn = nil
		prs[i].StackChildren = []int{}
		prs[i].ClosesIssues = orEmptyIssues(prs[i].ClosesIssues)
		prs[i].MentionsIssues = orEmptyIssues(prs[i].MentionsIssues)
		prs[i].RefsIssues = orEmptyIssues(prs[i].RefsIssues)
	}

	parent := parents(prs)
	dropCycles(parent)

	children := make([][]int, len(prs))
	for child, p := range parent {
		if p >= 0 {
			children[p] = append(children[p], child)
		}
	}

	root, depth := rootsAndDepths(parent)

	for i := range prs {
		if p := parent[i]; p >= 0 {
			prs[i].StackedOn = &StackRef{Number: prs[p].Number, URL: prs[p].URL}
		}
		for _, c := range children[i] {
			prs[i].StackChildren = append(prs[i].StackChildren, prs[c].Number)
		}
		slices.Sort(prs[i].StackChildren)
	}

	groups := map[int][]int{}
	for i := range prs {
		if parent[i] >= 0 || len(children[i]) > 0 {
			groups[root[i]] = append(groups[root[i]], i)
		}
	}
	for _, idx := range groups {
		h.placeStack(prs, idx, depth)
	}

	return h.keep(prs)
}

// rootsAndDepths is, for each pull request, the index of the bottom of its
// stack and how many pull requests lie below it.
func rootsAndDepths(parent []int) (root, depth []int) {
	root = make([]int, len(parent))
	depth = make([]int, len(parent))
	for i := range parent {
		r := i
		for parent[r] >= 0 {
			r = parent[r]
			depth[i]++
		}
		root[i] = r
	}

	return root, depth
}

// keep is h without the merged pull requests no open pull request reaches.
// One is kept while any pull request it had open children for is still open,
// wherever its base points: a child waits on its retarget after the parent
// merges, and is then in no stack for a moment.
func (h StackHistory) keep(prs []PullRequest) StackHistory {
	type repoKey struct {
		forge Forge
		repo  string
	}
	open := map[repoKey][]int{}
	for _, pr := range prs {
		k := repoKey{pr.Forge, pr.Repo}
		open[k] = append(open[k], pr.Number)
	}
	kept := map[int]bool{}
	for k, numbers := range open {
		for n := range h.reach(k.forge, k.repo, numbers) {
			kept[n] = true
		}
	}

	next := StackHistory{}
	for n, m := range h.merged {
		if kept[n] {
			next.merged = append(next.merged, m)
		}
	}

	return next
}

// placeStack gives every pull request of one stack (idx, indexes into prs) its
// StackPosition, worked out once.
func (h StackHistory) placeStack(prs []PullRequest, idx []int, depth []int) {
	slices.SortFunc(idx, func(a, b int) int {
		if depth[a] != depth[b] {
			return depth[a] - depth[b]
		}

		return prs[a].Number - prs[b].Number
	})
	members := make([]int, len(idx))
	reliable := true
	var sum CheckCounts
	state := CISuccess
	for k, i := range idx {
		pr := prs[i]
		members[k] = pr.Number
		reliable = reliable && !pr.ChecksIncomplete && !pr.Rechecking && len(pr.PendingChecks) == 0
		sum = addCounts(sum, pr.Checks)
		ci := pr.CI
		if ci == "" {
			ci = CINone
		}
		if ciRank(ci) > ciRank(state) {
			state = ci
		}
	}

	pos := StackPosition{
		Size:    len(idx),
		ID:      string(prs[idx[0]].Forge) + ":" + prs[idx[0]].Repo + "#" + strconv.Itoa(members[0]),
		Members: members,
		State:   state,
	}
	if reliable {
		pos.Checks = &sum
	}
	used := h.reach(prs[idx[0]].Forge, prs[idx[0]].Repo, members)
	if len(used) > 0 {
		pos.Merged = len(used)
		pos.Total = pos.Size + len(used)
	}
	// Every member shares Members and Checks: read-only, never edited in place.
	for _, i := range idx {
		p := pos
		p.Position = depth[i] + 1
		prs[i].Stack = &p
	}
}

// reach is the indexes into h.merged of the pull requests that merged out of
// the stack holding members: those with a child still open, or whose child
// merged out of it in turn.
func (h StackHistory) reach(forge Forge, repo string, members []int) map[int]bool {
	in := map[int]bool{}
	for _, n := range members {
		in[n] = true
	}
	used := map[int]bool{}
	for grew := true; grew; {
		grew = false
		for k, m := range h.merged {
			if used[k] || m.forge != forge || m.repo != repo {
				continue
			}
			if slices.ContainsFunc(m.children, func(c int) bool { return in[c] }) {
				used[k] = true
				in[m.number] = true
				grew = true
			}
		}
	}

	return used
}

func addCounts(a, b CheckCounts) CheckCounts {
	return CheckCounts{
		Passed: a.Passed + b.Passed, Skipped: a.Skipped + b.Skipped, Running: a.Running + b.Running,
		Waiting: a.Waiting + b.Waiting, Failed: a.Failed + b.Failed, Unknown: a.Unknown + b.Unknown,
		Queued: a.Queued + b.Queued, Cancelled: a.Cancelled + b.Cancelled, Held: a.Held + b.Held, NotStarted: a.NotStarted + b.NotStarted,
	}
}

// ciRank orders CI states from best to worst, so the worst of a stack wins.
func ciRank(s CIStatus) int {
	switch s {
	case CISuccess:
		return 0
	case CINone:
		return 1
	case CICancelled:
		return 2
	case CIPending:
		return 3
	case CIFailure:
		return 4
	default:
		return 1
	}
}

// parents returns, for each pull request, the index of the one it is stacked
// on, or -1.
func parents(prs []PullRequest) []int {
	type repoKey struct {
		forge Forge
		repo  string
	}
	type branchKey struct {
		repo   repoKey
		branch string
	}

	// owner maps a head branch to the lowest-numbered open, non-fork pull
	// request that comes from it.
	owner := map[branchKey]int{}
	for i, pr := range prs {
		if pr.CrossRepository || pr.HeadBranch == "" {
			continue
		}
		key := branchKey{repoKey{pr.Forge, pr.Repo}, pr.HeadBranch}
		if current, ok := owner[key]; !ok || pr.Number < prs[current].Number {
			owner[key] = i
		}
	}

	parent := make([]int, len(prs))
	for i, pr := range prs {
		parent[i] = -1
		if pr.CrossRepository || pr.BaseBranch == "" {
			continue
		}
		if p, ok := owner[branchKey{repoKey{pr.Forge, pr.Repo}, pr.BaseBranch}]; ok && p != i {
			parent[i] = p
		}
	}

	return parent
}

// dropCycles unlinks every pull request whose chain of parents runs into a
// loop, or ends in one, so a loop of branches yields no stack at all.
func dropCycles(parent []int) {
	bad := map[int]bool{}
	for start := range parent {
		seen := map[int]bool{}
		walked := []int{}
		for at := start; at >= 0; at = parent[at] {
			if seen[at] {
				for _, n := range walked {
					bad[n] = true
				}

				break
			}
			seen[at] = true
			walked = append(walked, at)
		}
	}
	for i := range parent {
		if bad[i] || (parent[i] >= 0 && bad[parent[i]]) {
			parent[i] = -1
		}
	}
}
