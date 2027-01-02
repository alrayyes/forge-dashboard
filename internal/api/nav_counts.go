package api

import "github.com/alrayyes/forge-dashboard/internal/dashboard"

// kindCount is one kind of pull request's numbers (#1315, #1439, #1458,
// #3241): how many there are, and how many of those have checks running, failing,
// passed or cancelled, or none at all. A pull request held for workflow
// approval is a part of its own, so the parts add up to Total. BehindBase and
// InConflict are not parts: they are facts about the same pull requests. Matches
// components.schemas.NavPullRequestCount.
type kindCount struct {
	Total   int `json:"total"`
	Running int `json:"running"`
	// Queued counts the pending pull requests whose unfinished checks all wait
	// for a runner, which the pages file apart from the running ones (#7306).
	Queued int `json:"queued"`
	// QueuedStarted counts the queued ones with a check already finished
	// (#9047), so the client can say the pipeline is part way. A fact beside
	// the parts, left out at zero.
	QueuedStarted int `json:"queuedStarted,omitempty"`
	Failed        int `json:"failed"`
	// FailedRunning counts the failed pull requests with a check still running
	// or waiting (#8599), so the client can say the failure isn't finished. A
	// fact beside the parts, left out at zero.
	FailedRunning int `json:"failedRunning,omitempty"`
	Passed        int `json:"passed"`
	// Cancelled counts the pull requests whose only non-passing runs were
	// cancelled, so they show beside the other states (#3967).
	Cancelled int `json:"cancelled"`
	// NoChecks counts the pull requests with no checks, so they show beside
	// the other states and not only in Total (#3241).
	NoChecks int `json:"noChecks"`
	// AwaitingApproval counts the pull requests whose only failure is workflow
	// runs held until someone approves them: nothing failed, so they are
	// not Failed, but they are a part of the total of their own (#4656).
	AwaitingApproval int `json:"awaitingApproval"`
	// BehindBase counts the pull requests that are behind their base branch
	// with something left to merge, no conflict and CI that isn't failing
	// (#4656), the rule holdsBehind names. It is a fact beside the parts above, not one
	// of them: a pull request in it is also in the part its CI puts it in.
	BehindBase int `json:"behindBase"`
	// InConflict counts the pull requests in conflict with their base, whatever
	// their CI (#4656). A fact beside the parts, like BehindBase.
	InConflict int `json:"inConflict"`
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
	// NeedsYou is how much needs the account, left out until every list has
	// been read once.
	NeedsYou   *needsYouCount `json:"needsYou,omitempty"`
	Regular    kindCount      `json:"regular"`
	Dependency kindCount      `json:"dependency"`
	Release    kindCount      `json:"release"`
	Issues     issueCount     `json:"issues"`
	// LeakedSecrets is how many open leaked secrets the followed repositories
	// have (#8321), a fact beside the pull request counts that the client draws
	// as the key on its Branches link. Zero where the forge has no secret
	// scanning. It is only a number: the alerts are served to a session alone.
	LeakedSecrets int `json:"leakedSecrets"`
	// Milestones is how many milestones are open, left out while there is no
	// number to give (#8441).
	Milestones *issueCount `json:"milestones,omitempty"`
	// milestoneList is what the milestones list says, for the stream to
	// compare. It is on no response.
	milestoneList string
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
// (#1630). Show drafts and the hidden list change what a request gets, not the
// counts, so a badge doesn't jump when a toggle flips. A pull request is
// running when its CI is pending, or queued when nothing of it runs yet,
// failed when it is failing and passed when it succeeded; one whose only
// failure is workflow runs held for approval is awaiting approval (#4656). A
// pull request is cancelled when its only non-passing runs were cancelled
// (#3967), and one with no checks counts as such (#3241).
func buildCountsByKind(pullRequests []pullRequestView, openIssues int) countsByKind {
	var counts countsByKind
	for _, pr := range pullRequests {
		if pr.Draft || pr.Hidden {
			continue
		}
		count := counts.of(pr.Kind)
		count.Total++
		if pr.holdsBehind() {
			count.BehindBase++
		}
		if pr.holdsConflict() {
			count.InConflict++
		}
		count.addState(pr)
	}
	counts.Issues.Total = openIssues

	return counts
}

// addState puts a pull request in the one part of the total its CI names.
func (count *kindCount) addState(pr pullRequestView) {
	switch pr.CI {
	case dashboard.CIPending:
		if dashboard.IsQueuedOnly(pr.PullRequest) {
			count.Queued++
			if pr.Checks.HasFinished() {
				count.QueuedStarted++
			}
		} else {
			count.Running++
		}
	case dashboard.CIFailure:
		// Held runs read as failing but nothing failed: someone has to
		// approve them, so they are a part of their own (#1933, #4656). A
		// job that really failed beside a held run still counts as failed.
		if dashboard.IsFailingCI(pr.PullRequest) {
			count.Failed++
			if pr.Checks.Going() {
				count.FailedRunning++
			}
		} else {
			count.AwaitingApproval++
		}
	case dashboard.CISuccess:
		count.Passed++
	case dashboard.CICancelled:
		count.Cancelled++
	case dashboard.CINone:
		count.NoChecks++
	}
}

// countsAsBehind is the behind chip's rule (#4990): a green dependency pull
// request that is behind its base branch with something left to merge, the
// reading the row's Out of date badge uses. It is the greenBehindBase field each
// pull request carries, which the chip filters on, so the page holds no copy.
// A draft or a hidden pull request is left out.
func (pr pullRequestView) countsAsBehind() bool {
	return !pr.Draft && !pr.Hidden &&
		pr.Kind == dashboard.KindDependency &&
		pr.CI == dashboard.CISuccess &&
		pr.IsOutOfDate()
}

// holdsBehind is the nav counts' behind rule (#4656): the Out of date rule on
// a pull request the pills count, with CI that isn't failing, since a failing
// one needs a fix before an update helps. One in conflict with its base isn't
// behind either: the conflict is what needs fixing (#9407). It is the navBehind field each pull
// request carries and what every page's behindBase number adds up, so the live
// counts hold no copy. A pull request held for approval hasn't failed.
func (pr pullRequestView) holdsBehind() bool {
	return !pr.Draft && !pr.Hidden &&
		pr.IsOutOfDate() &&
		!pr.holdsConflict() &&
		!dashboard.IsFailingCI(pr.PullRequest)
}

// holdsConflict is the nav counts' conflict rule (#4656): a pull request the
// pills count that the forge says conflicts with its base, at any CI state.
// It is the navConflict field each pull request carries.
func (pr pullRequestView) holdsConflict() bool {
	return !pr.Draft && !pr.Hidden && pr.MergeStatus == dashboard.MergeConflicting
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
