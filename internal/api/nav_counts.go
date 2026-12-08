package api

import "github.com/alrayyes/forge-dashboard/internal/dashboard"

// kindCount is one kind of pull request's numbers (#1315, #1439, #1458,
// #3241): how many there are, and how many of those have checks running, failing,
// passed or cancelled, or none at all. A pull request held for workflow
// approval is in Total only, so the six need not add up. Matches
// components.schemas.NavPullRequestCount.
type kindCount struct {
	Total   int `json:"total"`
	Running int `json:"running"`
	Failed  int `json:"failed"`
	Passed  int `json:"passed"`
	// Cancelled counts the pull requests whose only non-passing runs were
	// cancelled, so they show beside the other states (#3967).
	Cancelled int `json:"cancelled"`
	// NoChecks counts the pull requests with no checks, so they show beside
	// the other states and not only in Total (#3241).
	NoChecks int `json:"noChecks"`
	// Behind counts the green bot pull requests whose base has moved on, so
	// a stale one doesn't sit unnoticed (#4282). It sits beside Passed, not
	// in place of it, so it is the one number that is not a part of Total.
	// Only dependency pull requests are counted.
	Behind int `json:"behind"`
}

// issueCount is how many issues are open. Issues have no failing state, so it
// carries no failed field. Matches components.schemas.NavIssueCount.
type issueCount struct {
	Total int `json:"total"`
}

// countsByKind is the board's numbers by the data they count (#5256): the
// client decides where each kind is shown. Matches
// components.schemas.CountsByKind.
type countsByKind struct {
	Regular    kindCount  `json:"regular"`
	Dependency kindCount  `json:"dependency"`
	Release    kindCount  `json:"release"`
	Issues     issueCount `json:"issues"`
}

// navCounts is countsByKind under the names of the web app's pages, kept while
// an open page still reads them (#5256). The Branches badge isn't here: the
// client tallies the main branch rows the snapshot carries (#2886). Matches
// components.schemas.NavCounts.
type navCounts struct {
	PullRequests kindCount  `json:"pullRequests"`
	Issues       issueCount `json:"issues"`
	Releases     kindCount  `json:"releases"`
	Bots         kindCount  `json:"bots"`
}

// byPage names the counts as navCounts does.
func (c countsByKind) byPage() navCounts {
	return navCounts{PullRequests: c.Regular, Issues: c.Issues, Releases: c.Release, Bots: c.Dependency}
}

// buildCountsByKind counts what the board shows by default. Pull requests leave
// out ignored repos, drafts and hidden ones, and are split by kind; issues
// leave out the housekeeping ones and what the user's own settings hide
// (#1630). Show drafts and Show hidden change the list a request gets, not the
// counts, so a badge doesn't jump when a toggle flips. A pull request is
// running when its CI is pending, failed when it is failing and passed when it
// succeeded; one whose only failure is workflow runs held for approval is in
// none of the four. A pull request is cancelled when its only non-passing runs
// were cancelled (#3967), and one with no checks counts as such (#3241).
func buildCountsByKind(pullRequests []pullRequestView, openIssues int) countsByKind {
	var counts countsByKind
	for _, pr := range pullRequests {
		if pr.Draft || pr.Hidden {
			continue
		}
		count := counts.of(pr.Kind)
		count.Total++
		switch pr.CI {
		case dashboard.CIPending:
			count.Running++
		case dashboard.CIFailure:
			// Held runs read as failing but nothing failed: someone has to
			// approve them, so they count in the total only (#1933). A job
			// that really failed beside a held run still counts as failed.
			if dashboard.IsFailingCI(pr.PullRequest) {
				count.Failed++
			}
		case dashboard.CISuccess:
			count.Passed++
			if pr.countsAsBehind() {
				count.Behind++
			}
		case dashboard.CICancelled:
			count.Cancelled++
		case dashboard.CINone:
			count.NoChecks++
		}
	}
	counts.Issues.Total = openIssues

	return counts
}

// countsAsBehind is the one rule for a green dependency pull request that is
// behind its base branch with something left to merge, the reading the row's
// Out of date badge uses (#4990). It is the Bots menu pill's Behind number and
// the greenBehindBase field each pull request carries, which the behind chip
// filters on, so the page holds no copy. A draft or a hidden pull request is
// left out, as the pill leaves it out of every number.
func (pr pullRequestView) countsAsBehind() bool {
	return !pr.Draft && !pr.Hidden &&
		pr.Kind == dashboard.KindDependency &&
		pr.CI == dashboard.CISuccess &&
		pr.IsOutOfDate()
}

// of is the count a kind of pull request adds to. Anything that is neither a
// release nor a dependency update counts as regular.
func (c *countsByKind) of(kind dashboard.PullRequestKind) *kindCount {
	switch kind {
	case dashboard.KindRelease:
		return &c.Release
	case dashboard.KindDependency:
		return &c.Dependency
	default:
		return &c.Regular
	}
}

// hiddenDraftsByKind is how many drafts the board left out, by kind (#3704,
// #5256). Matches components.schemas.HiddenDraftsByKind.
type hiddenDraftsByKind struct {
	Regular    int `json:"regular"`
	Dependency int `json:"dependency"`
	Release    int `json:"release"`
}

// add counts one hidden draft of kind.
func (c *hiddenDraftsByKind) add(kind dashboard.PullRequestKind) {
	switch kind {
	case dashboard.KindRelease:
		c.Release++
	case dashboard.KindDependency:
		c.Dependency++
	default:
		c.Regular++
	}
}

func (c hiddenDraftsByKind) total() int {
	return c.Regular + c.Dependency + c.Release
}

// byPage names the counts as hiddenDraftsByPage does.
func (c hiddenDraftsByKind) byPage() hiddenDraftCounts {
	return hiddenDraftCounts{PullRequests: c.Regular, Releases: c.Release, Bots: c.Dependency}
}

// hiddenDraftCounts is hiddenDraftsByKind under the names of the web app's
// pages, kept while an open page still reads them (#5256). Matches
// components.schemas.HiddenDraftCounts.
type hiddenDraftCounts struct {
	PullRequests int `json:"pullRequests"`
	Releases     int `json:"releases"`
	Bots         int `json:"bots"`
}
