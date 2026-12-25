package dashboard

import (
	"context"
	"log/slog"
	"slices"
)

// Page is a page of the board that carries its own "keep everything up to
// date" setting.
type Page string

const (
	// PagePullRequests is the page of pull requests people opened.
	PagePullRequests Page = "pullRequests"
	// PageBots is the page of dependency bot pull requests.
	PageBots Page = "bots"
)

// PageAutoUpdate is the two page settings. While a page's setting is on it
// covers every pull request on that page, over the repository's switch and the
// pull request's own choice. It writes to neither, so turning it off leaves
// both as they were.
type PageAutoUpdate struct {
	PullRequests bool
	Bots         bool
	// Ignored is the repositories whose pull requests are ignored, keyed
	// forge/owner/repo. A page setting leaves them alone.
	Ignored map[string]bool
}

// On reports whether either page's setting is on.
func (p PageAutoUpdate) On() bool {
	return p.PullRequests || p.Bots
}

// Covers reports whether a page's setting keeps pr up to date. It never covers
// a draft, a release-please pull request, an ignored repository, or a
// Dependabot pull request that only a command could rebase on a forge that
// refuses the command.
func (p PageAutoUpdate) Covers(pr PullRequest, renovateAuthors []string, forges []ForgeHealth) bool {
	if pr.Draft || p.Ignored[string(pr.Forge)+"/"+pr.Repo] {
		return false
	}

	switch KindOf(pr, renovateAuthors) {
	case KindRelease:
		return false
	case KindDependency:
		return p.Bots && !needsRefusedCommand(pr, forges)
	default:
		return p.PullRequests
	}
}

// needsRefusedCommand is whether only a "@dependabot" comment could rebase pr
// and its forge ignores ours. A branch somebody else pushed to is updated
// directly instead (#4023).
func needsRefusedCommand(pr PullRequest, forges []ForgeHealth) bool {
	return isDependabotPR(pr) && !pr.EditedByOthers && slices.ContainsFunc(forges, func(f ForgeHealth) bool {
		return f.Forge == pr.Forge && f.DependabotCommandsBlocked != ""
	})
}

// AutoUpdate is pr's auto-update state with the page settings applied:
// PullRequestAutoUpdate's answer, unless a page's setting covers pr.
func (p PageAutoUpdate) AutoUpdate(pr PullRequest, renovateAuthors []string, forges []ForgeHealth, repoEnabled bool, own *bool) AutoUpdate {
	if p.Covers(pr, renovateAuthors, forges) {
		return AutoUpdate{Enabled: true, Source: AutoUpdateFromPage, Failure: pr.AutoUpdateFailure}
	}

	return PullRequestAutoUpdate(pr, repoEnabled, own)
}

// PageAutoUpdateLister is an AutoUpdateBranchLister that also has the page
// settings. A lister without them leaves both off.
type PageAutoUpdateLister interface {
	PageAutoUpdate(ctx context.Context) (PageAutoUpdate, error)
}

// pageSetting reads the page settings, off when they can't be read: nothing is
// written on a guess.
func (a *Aggregator) pageSetting(ctx context.Context) PageAutoUpdate {
	lister, ok := a.autoUpdate.lister.(PageAutoUpdateLister)
	if !ok {
		return PageAutoUpdate{}
	}
	page, err := lister.PageAutoUpdate(ctx)
	if err != nil {
		slog.WarnContext(ctx, "auto-update-branch: could not load page settings", "error", err)

		return PageAutoUpdate{}
	}

	return page
}

// WriteSoon runs the auto-update and auto-merge passes on the board as it
// stands, without reading a forge and without waiting for them: a setting that
// changes what they do takes effect now, not at the next refresh.
func (a *Aggregator) WriteSoon(ctx context.Context) {
	end, ok := a.work.enter()
	if !ok {
		return
	}
	// The passes outlive the request that asked for them.
	ctx = context.WithoutCancel(ctx)
	a.work.run(func() {
		defer end()
		a.runWrites(ctx, a.Get())
	})
}
