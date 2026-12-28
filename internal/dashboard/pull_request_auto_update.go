package dashboard

import (
	"slices"
	"strconv"
	"strings"
)

// AutoUpdateSource says where a pull request's automatic-update choice comes
// from. Matches components.schemas.AutoUpdate.source.
type AutoUpdateSource string

// The places a pull request's choice can come from.
const (
	// AutoUpdateFromRepo means the pull request has no choice of its own and
	// follows its repo's setting.
	AutoUpdateFromRepo AutoUpdateSource = "repo"
	// AutoUpdateFromPage means the setting for the page the pull request is
	// on turns it on, over the repository and the pull request's own choice.
	AutoUpdateFromPage AutoUpdateSource = "page"
	// AutoUpdateFromPullRequest means the user set it for this pull request.
	AutoUpdateFromPullRequest AutoUpdateSource = "pullRequest"
	// AutoUpdateFromAutoMerge means nothing else turned updates on, but
	// auto-merge is waiting for the branch to be current.
	AutoUpdateFromAutoMerge AutoUpdateSource = "autoMerge"
)

// The reasons a switch for automatic updates would do nothing. Matches
// components.schemas.AutoUpdateUnavailable.code.
const (
	AutoUpdateDraft = "draft"
	// AutoUpdateReleasePlease is no longer sent (#5433). The schema keeps the
	// value so an older client still validates.
	AutoUpdateReleasePlease = "release_please"
)

// AutoUpdateUnavailable is why the dashboard never updates this pull request on
// its own, whatever the user picks.
type AutoUpdateUnavailable struct {
	Code   string `json:"code"`
	Reason string `json:"reason"`
}

// AutoUpdate is what a pull request says about the dashboard bringing its
// branch up to date on its own. Matches components.schemas.AutoUpdate.
type AutoUpdate struct {
	// Enabled is what the background pass does: false whenever Unavailable is
	// set.
	Enabled bool             `json:"enabled"`
	Source  AutoUpdateSource `json:"source"`
	// Unavailable is set when the pass skips this pull request however it is
	// switched, so a client shows the reason instead of a switch that does
	// nothing.
	Unavailable *AutoUpdateUnavailable `json:"unavailable"`
	// Failure is why the last update didn't go through, while one is still
	// going to be tried.
	Failure *AutoUpdateFailure `json:"failure,omitempty"`
}

// PullRequestAutoUpdate works out pr's automatic-update state: its own choice
// if it has one, else its repo's setting, and nothing at all for the pull
// requests the background pass never touches: a draft, whose branch is still
// being worked on. A release-please pull request rewrites its own branch with
// every release, so it ignores its repo's setting and is updated only when its
// own switch says so (#5433). Auto-merge waiting on a behind branch turns
// updates on by itself, unless the pull request was switched off. The pass uses
// it too, so what a client shows is what runs.
func PullRequestAutoUpdate(pr PullRequest, repoEnabled bool, own *bool) AutoUpdate {
	if isReleasePleasePR(pr) {
		repoEnabled = false
	}
	state := AutoUpdate{Enabled: repoEnabled, Source: AutoUpdateFromRepo}
	// A choice equal to the repo's setting pins nothing: the repo may have been
	// switched to match after the choice was made, and the pull request must
	// follow it again.
	if own != nil && *own != repoEnabled {
		state.Enabled = *own
		state.Source = AutoUpdateFromPullRequest
	}
	if !state.Enabled && autoMergeNeedsUpdate(pr) {
		if own != nil && !*own {
			state.Source = AutoUpdateFromPullRequest
		} else {
			state = AutoUpdate{Enabled: true, Source: AutoUpdateFromAutoMerge}
		}
	}

	if pr.Draft {
		state.Enabled = false
		state.Unavailable = &AutoUpdateUnavailable{Code: AutoUpdateDraft, Reason: "A draft pull request is never updated automatically: its branch is still being worked on."}
	}
	if state.Enabled {
		state.Failure = pr.AutoUpdateFailure
	}

	return state
}

// autoMergeNeedsUpdate is whether auto-merge can't go on until pr's branch is
// updated, and updating it could help. A release pull request follows its own
// switch only (#5433).
func autoMergeNeedsUpdate(pr PullRequest) bool {
	return autoMergeOn(pr) && heldForBranchUpdate(pr) && pr.MergeStatus != MergeConflicting && !isReleasePleasePR(pr)
}

func autoMergeOn(pr PullRequest) bool {
	return pr.AutoMergeEnabled != nil && *pr.AutoMergeEnabled
}

// forgesReadInFull are the forges whose missing pull requests can be taken as
// gone.
func forgesReadInFull(snap Snapshot) map[Forge]bool {
	full := make(map[Forge]bool, len(snap.Forges))
	for _, f := range snap.Forges {
		full[f.Forge] = ClaimOf(ClaimState, f, true).State == ClaimConfirmed && !snap.PartlyRead(f.Forge)
	}

	return full
}

// staleAutoUpdateChoices are the keys of choices the pass can forget: those of a
// pull request that is gone, and those that now equal their repo's setting.
// Nothing is gone while its forge is unreachable, since an outage returns no
// pull requests and that isn't a close. A repo that is no longer tracked has no
// pull requests in the snapshot either, so its choices go with them.
//
// botRebased names the open bot pull requests a rebase-bots repo covers. The
// repo setting is effectively on for them, so a choice of false differs from it
// and is kept. releases names the open release pull requests, for which it is
// effectively off, so a choice of true is kept. A choice of false is also kept
// while auto-merge is or may be on, which would otherwise turn updates back on.
func staleAutoUpdateChoices(snap Snapshot, enabledRepos map[string]struct{}, overrides map[string]bool, botRebased, releases map[string]struct{}) []string {
	open, armed := openAndArmedKeys(snap.PullRequests)
	reachable := forgesReadInFull(snap)

	// A repo whose fetch failed is still listed, marked stale. Its missing
	// pull requests say nothing about whether they are gone, and on the first
	// refresh after a restart there is no earlier snapshot to carry them over
	// from.
	failed := make(map[string]struct{})
	for _, r := range snap.Repos {
		if ClaimOfRow(ClaimState, r.StaleSince).State == ClaimCarriedOver {
			failed[string(r.Forge)+"/"+r.FullName] = struct{}{}
		}
	}

	var stale []string
	for key, own := range overrides {
		forge, repo, ok := splitAutoUpdateKey(key)
		if !ok {
			continue
		}
		_, repoEnabled := enabledRepos[string(forge)+"/"+repo]
		// A release pull request ignores the repo's setting (#5433).
		if inSet(releases, key) {
			repoEnabled = false
		}
		_, isOpen := open[key]
		_, repoFailed := failed[string(forge)+"/"+repo]
		switch {
		case !isOpen && reachable[forge] && !repoFailed:
			stale = append(stale, key)
		case isOpen && own == repoEnabled && !inSet(botRebased, key) && (own || !inSet(armed, key)):
			stale = append(stale, key)
		}
	}
	slices.Sort(stale)

	return stale
}

// AutoMergeMayBeOn is true when pr's auto-merge is on, or isn't known on a
// forge where that happens: a Forgejo merge scheduled on the forge shows only
// once the pull request's timeline has been read.
func AutoMergeMayBeOn(pr PullRequest) bool {
	return autoMergeOn(pr) || pr.AutoMergeEnabled == nil && AppMergesArmed(pr.Forge)
}

// openAndArmedKeys names the open pull requests in prs, and the ones among them
// whose auto-merge is or may be on.
func openAndArmedKeys(prs []PullRequest) (open, armed map[string]struct{}) {
	open = make(map[string]struct{}, len(prs))
	armed = make(map[string]struct{})
	for _, pr := range prs {
		key := autoUpdateKey(pr.Forge, pr.Repo, pr.Number)
		open[key] = struct{}{}
		if AutoMergeMayBeOn(pr) {
			armed[key] = struct{}{}
		}
	}

	return open, armed
}

// autoUpdateKey is how a pull request is named in the choices the lister
// returns: forge/owner/repo#number, settings.AutoMergeKey's form.
func autoUpdateKey(forge Forge, repo string, number int) string {
	return string(forge) + "/" + repo + "#" + strconv.Itoa(number)
}

// splitAutoUpdateKey is autoUpdateKey the other way round, as far as the
// pass needs: the forge and the "owner/repo".
func splitAutoUpdateKey(key string) (Forge, string, bool) {
	forge, rest, ok := strings.Cut(key, "/")
	if !ok {
		return "", "", false
	}
	repo, _, ok := strings.CutLast(rest, "#")

	return Forge(forge), repo, ok
}

// autoUpdateWanted is whether the background pass should bring pr up to date:
// PullRequestAutoUpdate's answer, from the repos the user enabled and the pull
// requests they chose for.
func autoUpdateWanted(pr PullRequest, enabledRepos map[string]struct{}, overrides map[string]bool) bool {
	_, repoEnabled := enabledRepos[string(pr.Forge)+"/"+pr.Repo]
	var own *bool
	if v, ok := overrides[string(pr.Forge)+"/"+pr.Repo+"#"+strconv.Itoa(pr.Number)]; ok {
		own = &v
	}

	return PullRequestAutoUpdate(pr, repoEnabled, own).Enabled
}

func inSet(set map[string]struct{}, key string) bool {
	_, ok := set[key]

	return ok
}

// isBotPR is whether pr is one the bot's own rebase command covers.
func isBotPR(pr PullRequest, renovateAuthors []string) bool {
	return isDependabotPR(pr) || isRenovatePR(pr, renovateAuthors)
}

// autoUpdateWantedWithBots is autoUpdateWanted, except that a Dependabot or
// Renovate pull request in a repo set to rebase bots counts as enabled there.
// The pull request's own choice still wins, and draft and release-please pull
// requests stay out, because PullRequestAutoUpdate decides both.
func autoUpdateWantedWithBots(pr PullRequest, enabledRepos, rebaseBots map[string]struct{}, overrides map[string]bool, renovateAuthors []string) bool {
	repo := string(pr.Forge) + "/" + pr.Repo
	if inSet(rebaseBots, repo) && isBotPR(pr, renovateAuthors) {
		enabledRepos = map[string]struct{}{repo: {}}
	}

	return autoUpdateWanted(pr, enabledRepos, overrides)
}

// releaseKeys names the release-please pull requests in snap.
func releaseKeys(snap Snapshot) map[string]struct{} {
	keys := make(map[string]struct{})
	for _, pr := range snap.PullRequests {
		if isReleasePleasePR(pr) {
			keys[autoUpdateKey(pr.Forge, pr.Repo, pr.Number)] = struct{}{}
		}
	}

	return keys
}

// botRebaseKeys names the pull requests in snap that a rebase-bots repo covers.
func botRebaseKeys(snap Snapshot, rebaseBots map[string]struct{}, renovateAuthors []string) map[string]struct{} {
	keys := make(map[string]struct{})
	for _, pr := range snap.PullRequests {
		if inSet(rebaseBots, string(pr.Forge)+"/"+pr.Repo) && isBotPR(pr, renovateAuthors) {
			keys[autoUpdateKey(pr.Forge, pr.Repo, pr.Number)] = struct{}{}
		}
	}

	return keys
}
