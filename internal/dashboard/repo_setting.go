package dashboard

import (
	"context"
	"log/slog"
	"strings"
)

// AutomationSetting names one of the two per-repo controls that have a default.
type AutomationSetting string

// The values are the API's, components.schemas.RepoDefaultRequest.
const (
	AutomationAutoUpdate AutomationSetting = "autoUpdateBranch"
	AutomationRebaseBots AutomationSetting = "rebaseBots"
)

// RepoSetting is one control as it stands: its default, and what sets a repo
// apart from it. Everything that asks whether a repo has the control on asks
// Enabled. Repos are keyed "forge/owner/repo". The zero value is off
// everywhere, which is also what a failed read answers.
type RepoSetting struct {
	Default bool
	// Own is the repos that keep a choice of their own.
	Own map[string]bool
	// Ignored is the repos whose pull requests are ignored: the default never
	// turns one on.
	Ignored map[string]struct{}
	// Locked is the forges where the control can't be turned on, so a follower
	// there stays off.
	Locked map[Forge]bool
	// Foreign is the forges whose stored choices belong to another instance
	// than the one asking, so nothing on them is on.
	Foreign map[Forge]bool
}

// OwnOn is the setting with the default off and these repos turned on.
func OwnOn(repos map[string]struct{}) RepoSetting {
	own := make(map[string]bool, len(repos))
	for key := range repos {
		own[key] = true
	}

	return RepoSetting{Own: own}
}

func forgeOfKey(key string) Forge {
	forge, _, _ := strings.Cut(key, "/")

	return Forge(forge)
}

// Enabled is the value in force for a repo: its own choice, else the default.
func (s RepoSetting) Enabled(key string) bool {
	forge := forgeOfKey(key)
	if s.Foreign[forge] {
		return false
	}
	if own, ok := s.Own[key]; ok {
		return own
	}
	if _, ignored := s.Ignored[key]; ignored || s.Locked[forge] {
		return false
	}

	return s.Default
}

// HasOwn reports whether the repo keeps a choice of its own.
func (s RepoSetting) HasOwn(key string) bool {
	_, ok := s.Own[key]

	return ok && !s.Foreign[forgeOfKey(key)]
}

// LockedBy is the setting on forges with this health: Rebase bots is locked
// where Dependabot's commands are refused.
func (s RepoSetting) LockedBy(forges []ForgeHealth) RepoSetting {
	s.Locked = RebaseBotsLocks(forges)

	return s
}

// RebaseBotsLocks is the forges where Rebase bots can't be turned on.
func RebaseBotsLocks(forges []ForgeHealth) map[Forge]bool {
	locked := map[Forge]bool{}
	for _, f := range forges {
		if f.DependabotCommandsBlocked != "" {
			locked[f.Forge] = true
		}
	}

	return locked
}

// among is the repos that have the control on: those that chose it, and those
// of prs that follow a default which is on.
func (s RepoSetting) among(prs []PullRequest) map[string]struct{} {
	on := map[string]struct{}{}
	for key := range s.Own {
		if s.Enabled(key) {
			on[key] = struct{}{}
		}
	}
	for _, pr := range prs {
		if key := string(pr.Forge) + "/" + pr.Repo; s.Enabled(key) {
			on[key] = struct{}{}
		}
	}

	return on
}

// SettledRead is what a complete read of every forge says about the tracked
// repos, which is what an upgraded install needs to work out its defaults.
type SettledRead struct {
	Tracked []string
	Forges  []Forge
	// Locked is the forges where Rebase bots is locked.
	Locked map[Forge]bool
}

// RepoDefaultsSettler is implemented by a lister that may still owe an
// upgraded install its defaults.
type RepoDefaultsSettler interface {
	SettleRepoDefaults(ctx context.Context, read SettledRead) error
}

// settledRead is snap as a SettledRead, or false while any forge or repo in it
// is not read completely: a repo not yet read must not be switched.
func settledRead(snap Snapshot) (SettledRead, bool) {
	read := SettledRead{Locked: RebaseBotsLocks(snap.Forges)}
	for _, f := range snap.Forges {
		if f.Starting || f.StaleSince != nil || len(f.FailedInstallations) > 0 ||
			ClaimOf(ClaimState, f, true).State != ClaimConfirmed {
			return SettledRead{}, false
		}
		read.Forges = append(read.Forges, f.Forge)
	}
	for _, r := range snap.Repos {
		if !r.ReadSinceFailure() {
			return SettledRead{}, false
		}
		read.Tracked = append(read.Tracked, string(r.Forge)+"/"+r.FullName)
	}

	return read, len(read.Tracked) > 0
}

// settleRepoDefaults gives an upgraded install its defaults once snap allows.
func (a *Aggregator) settleRepoDefaults(ctx context.Context, snap Snapshot) {
	settler, ok := a.autoUpdate.lister.(RepoDefaultsSettler)
	if !ok {
		return
	}
	read, ok := settledRead(snap)
	if !ok {
		return
	}
	if err := settler.SettleRepoDefaults(ctx, read); err != nil {
		slog.Warn("could not work out the repository defaults", "error", err)
	}
}
