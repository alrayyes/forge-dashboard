package dashboard

import (
	"cmp"
	"slices"
	"strings"
	"time"
	"unicode"
)

// The values of MilestoneQuery's Due and Sort, and its page sizes.
const (
	MilestoneDueOverdue      = "overdue"
	MilestoneDueSoon         = "soon"
	MilestoneDueNone         = "none"
	MilestoneSortDue         = "due"
	MilestoneSortProgress    = "progress"
	MilestoneSortUpdated     = "updated"
	MilestoneSortRepo        = "repo"
	DefaultMilestonesPerPage = 25
	MaxMilestonesPerPage     = 100
)

// MilestoneQuery narrows, orders and pages a list of milestones. A zero field
// doesn't narrow. It matches what the Milestones page does with the whole list.
type MilestoneQuery struct {
	Forge Forge
	Repo  string
	State MilestoneState
	// Due is one of the MilestoneDue values. Overdue and soon are judged
	// against Today, the reader's calendar date (2006-01-02).
	Due    string
	Today  string
	Search string
	// Sort is one of the MilestoneSort values; empty keeps the order given.
	Sort    string
	Page    int
	PerPage int
}

// MilestoneStateCounts is what each State choice would leave.
type MilestoneStateCounts struct {
	Open   int `json:"open"`
	Closed int `json:"closed"`
	All    int `json:"all"`
}

// MilestoneDueCounts is what each Due choice would leave.
type MilestoneDueCounts struct {
	Any     int `json:"any"`
	Overdue int `json:"overdue"`
	Soon    int `json:"soon"`
	None    int `json:"none"`
}

// MilestoneCounts holds, for State, Due and Forge, how many milestones each
// choice would leave under all the other filters. Forge has "all" and each
// forge that has a milestone on the list.
type MilestoneCounts struct {
	State MilestoneStateCounts `json:"state"`
	Due   MilestoneDueCounts   `json:"due"`
	Forge map[string]int       `json:"forge"`
}

// MilestonePage is one page of the milestones a query matches.
type MilestonePage struct {
	Milestones []RepoMilestone
	Total      int
	All        int
	Page       int
	PerPage    int
	Counts     MilestoneCounts
}

// The Due choice "Next 14 days" reaches this far past today.
const milestoneSoonDays = 14

// milestoneMatcher is a query made ready to try many milestones.
type milestoneMatcher struct {
	q            MilestoneQuery
	needle, last string
}

func newMilestoneMatcher(q MilestoneQuery) milestoneMatcher {
	m := milestoneMatcher{q: q, needle: lowerAsBrowser(strings.TrimSpace(q.Search))}
	if today, err := time.Parse(time.DateOnly, q.Today); err == nil {
		m.last = today.AddDate(0, 0, milestoneSoonDays).Format(time.DateOnly)
	}

	return m
}

// lowerAsBrowser lower-cases as JavaScript does, where a dotted capital I
// becomes an i and a combining dot.
func lowerAsBrowser(s string) string {
	return strings.ToLower(strings.ReplaceAll(s, "İ", "i̇"))
}

// always says whether the milestone passes the filters that have no counts of
// their own: the repository and the search.
func (mm milestoneMatcher) always(m RepoMilestone) bool {
	if mm.q.Repo != "" && mm.q.Repo != m.Repo {
		return false
	}

	return mm.needle == "" || slices.ContainsFunc([]string{m.Title, m.Repo, m.Description}, func(s string) bool {
		return strings.Contains(lowerAsBrowser(s), mm.needle)
	})
}

func (mm milestoneMatcher) state(m RepoMilestone) bool {
	return mm.q.State == "" || mm.q.State == m.State
}

func (mm milestoneMatcher) forge(m RepoMilestone) bool {
	return mm.q.Forge == "" || mm.q.Forge == m.Forge
}

func (mm milestoneMatcher) due(m RepoMilestone, choice string) bool {
	open := m.State == MilestoneOpen && m.DueOn != ""
	switch choice {
	case MilestoneDueNone:
		return m.DueOn == ""
	case MilestoneDueOverdue:
		return open && m.DueOn < mm.q.Today
	case MilestoneDueSoon:
		return open && m.DueOn >= mm.q.Today && m.DueOn <= mm.last
	}

	return true
}

// SelectMilestones filters and orders a list, leaving the one given untouched.
func SelectMilestones(all []RepoMilestone, q MilestoneQuery) []RepoMilestone {
	mm := newMilestoneMatcher(q)
	matched := []RepoMilestone{}
	for _, m := range all {
		if mm.state(m) && mm.forge(m) && mm.due(m, q.Due) && mm.always(m) {
			matched = append(matched, m)
		}
	}
	sortMilestones(matched, q.Sort)

	return matched
}

// QueryMilestones filters, orders, pages and counts. A page past the last is
// the last one, as on the Milestones page.
func QueryMilestones(all []RepoMilestone, q MilestoneQuery) MilestonePage {
	matched := SelectMilestones(all, q)
	perPage := q.PerPage
	if perPage < 1 {
		perPage = DefaultMilestonesPerPage
	}
	perPage = min(perPage, MaxMilestonesPerPage)
	pages := max(1, (len(matched)+perPage-1)/perPage)
	page := min(max(q.Page, 1), pages)
	start := (page - 1) * perPage

	return MilestonePage{
		Milestones: matched[start:min(start+perPage, len(matched))],
		Total:      len(matched),
		All:        len(all),
		Page:       page,
		PerPage:    perPage,
		Counts:     countMilestones(all, q),
	}
}

func countMilestones(all []RepoMilestone, q MilestoneQuery) MilestoneCounts {
	mm := newMilestoneMatcher(q)
	counts := MilestoneCounts{Forge: map[string]int{"all": 0}}
	for _, m := range all {
		counts.Forge[string(m.Forge)] += 0
		if mm.always(m) {
			counts.add(mm, m)
		}
	}

	return counts
}

// add counts one milestone into each choice it would be listed under.
func (c *MilestoneCounts) add(mm milestoneMatcher, m RepoMilestone) {
	state, forge, due := mm.state(m), mm.forge(m), mm.due(m, mm.q.Due)
	if forge && due {
		c.State.All++
		if m.State == MilestoneOpen {
			c.State.Open++
		} else {
			c.State.Closed++
		}
	}
	if state && forge {
		c.Due.Any++
		for choice, n := range map[string]*int{
			MilestoneDueOverdue: &c.Due.Overdue, MilestoneDueSoon: &c.Due.Soon, MilestoneDueNone: &c.Due.None,
		} {
			if mm.due(m, choice) {
				*n++
			}
		}
	}
	if state && due {
		c.Forge["all"]++
		c.Forge[string(m.Forge)]++
	}
}

func sortMilestones(list []RepoMilestone, by string) {
	byRepo := func(a, b RepoMilestone) int {
		return cmp.Or(compareRepoNames(a.Repo, b.Repo), cmp.Compare(a.Number, b.Number))
	}
	var order func(a, b RepoMilestone) int
	switch by {
	case MilestoneSortDue:
		// Those with no due date come last.
		order = func(a, b RepoMilestone) int {
			return cmp.Or(compareBool(a.DueOn == "", b.DueOn == ""), cmp.Compare(a.DueOn, b.DueOn), byRepo(a, b))
		}
	case MilestoneSortProgress:
		order = func(a, b RepoMilestone) int {
			return cmp.Or(cmp.Compare(closedShare(b), closedShare(a)), byRepo(a, b))
		}
	case MilestoneSortUpdated:
		order = func(a, b RepoMilestone) int { return cmp.Or(b.UpdatedAt.Compare(a.UpdatedAt), byRepo(a, b)) }
	case MilestoneSortRepo:
		order = byRepo
	default:
		return
	}
	slices.SortStableFunc(list, order)
}

// compareBool orders false before true.
func compareBool(a, b bool) int {
	switch {
	case a == b:
		return 0
	case a:
		return 1
	}

	return -1
}

func closedShare(m RepoMilestone) float64 {
	total := m.OpenCount + m.ClosedCount
	if total == 0 {
		return 0
	}

	return float64(m.ClosedCount) / float64(total)
}

// compareRepoNames orders "owner/repo" names as the browser's localeCompare
// does for the characters a forge allows in them: "_", "-", ".", "/", digits,
// then letters whatever their case, with lower case first between names that
// differ only in that.
func compareRepoNames(a, b string) int {
	return cmp.Or(slices.CompareFunc([]rune(a), []rune(b), func(x, y rune) int {
		return cmp.Compare(repoNameWeight(x), repoNameWeight(y))
	}), slices.CompareFunc([]rune(a), []rune(b), func(x, y rune) int {
		return compareBool(unicode.IsUpper(x), unicode.IsUpper(y))
	}))
}

func repoNameWeight(r rune) rune {
	switch r {
	case '_':
		return 0
	case '-':
		return 1
	case '.':
		return 2
	case '/':
		return 3
	}

	// Past the punctuation above, with digits still before letters.
	return unicode.ToLower(r) + 4
}
