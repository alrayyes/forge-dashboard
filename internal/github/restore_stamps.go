package github

import (
	"encoding/json"
	"slices"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// savedStamp is the content of a dashboard.RepoStamp's token: the probe's stamp
// and the credential that took it.
type savedStamp struct {
	Credential  string `json:"credential"`
	PushedAt    string `json:"pushedAt"`
	UpdatedAt   string `json:"updatedAt"`
	OpenPRs     int    `json:"openPRs"`
	OpenIssues  int    `json:"openIssues"`
	NewestPR    string `json:"newestPR"`
	NewestIssue string `json:"newestIssue"`
	// MergeQueues are the repo's base branches known to merge through a queue.
	// A skipped repo is not read again, so this is how a restart keeps them.
	MergeQueues []string `json:"mergeQueues,omitempty"`
}

func (c *Client) encodeStamp(fullName string, e stampEntry) dashboard.RepoStamp {
	// A struct of strings, ints and string slices always encodes.
	token, _ := json.Marshal(savedStamp{
		Credential: c.CredentialLabel(),
		PushedAt:   e.stamp.pushedAt, UpdatedAt: e.stamp.updatedAt,
		OpenPRs: e.stamp.openPRs, OpenIssues: e.stamp.openIssues,
		NewestPR: e.stamp.newestPR, NewestIssue: e.stamp.newestIssue,
		MergeQueues: c.mergeQueuesOf(fullName),
	})

	return dashboard.RepoStamp{Token: string(token), ReadAt: e.readAt}
}

// repoRows is the repo row of each tracked repo, with the stamp to save beside
// its rows. Only a repo that could be skipped has one worth saving.
func (c *Client) repoRows(tracked []graphqlRepo, probes map[string]hookProbe) []dashboard.Repo {
	stamps := c.stamps.get()
	var rows []dashboard.Repo
	for _, r := range tracked {
		fullName := r.Owner.Login + "/" + r.Name
		repo := repoFrom(fullName, r, probes[fullName], c.appAuthenticated)
		if entry, ok := stamps[fullName]; ok && probes[fullName].vouchesForChecks() {
			repo.ReadStamp = c.encodeStamp(fullName, entry)
		}
		rows = append(rows, repo)
	}

	return rows
}

// RestoreStamps implements dashboard.StampRestorer. A stamp this credential did
// not take is dropped: it may see the repo differently. Call it before the
// first Fetch.
func (c *Client) RestoreStamps(stamps map[string]dashboard.RepoStamp) {
	restored := make(map[string]stampEntry, len(stamps))
	for name, s := range stamps {
		var saved savedStamp
		if err := json.Unmarshal([]byte(s.Token), &saved); err != nil || saved.Credential != c.CredentialLabel() {
			continue
		}
		for _, base := range saved.MergeQueues {
			c.mergeQueues.Store(name+"@"+base, struct{}{})
		}
		restored[name] = stampEntry{readAt: s.ReadAt, stamp: repoStamp{
			pushedAt: saved.PushedAt, updatedAt: saved.UpdatedAt,
			openPRs: saved.OpenPRs, openIssues: saved.OpenIssues,
			newestPR: saved.NewestPR, newestIssue: saved.NewestIssue,
		}}
	}
	c.stamps.restore(restored)
}

// unreadSinceRestore reports whether plan reads a repo that was restored and
// has not been read since, so has no issues to merge a partial read into.
func (c *Client) unreadSinceRestore(plan *refreshPlan) bool {
	if plan == nil {
		return false
	}

	return slices.ContainsFunc(plan.changed, func(p probedRepo) bool {
		name := p.fullName()

		return c.stamps.wasRestored(name) && c.issueState.sinceFor([]string{name}) == nil
	})
}

// RestoreStamps implements dashboard.StampRestorer for every installation. Each
// takes the stamps its own credential took.
func (m *Multi) RestoreStamps(stamps map[string]dashboard.RepoStamp) {
	for _, member := range m.members {
		if r, ok := member.Source.(dashboard.StampRestorer); ok {
			r.RestoreStamps(stamps)
		}
	}
}
