package github

import (
	"strconv"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// addAccess records a deploy key, a collaborator or a repository made public
// as a change to who can reach the repository, and reports whether the
// delivery was one. A key or collaborator taken away, and a repository made
// private, name the change they undo instead.
func (p *webhookBody) addAccess(c *dashboard.RepoChange) bool {
	switch {
	case p.Key != nil:
		ref := strconv.FormatInt(p.Key.ID, 10)
		id := dashboard.AccessChangeID(dashboard.ForgeGitHub, c.Repo, dashboard.AccessDeployKey, ref)
		switch p.Action {
		case "created":
			c.Access = &dashboard.AccessChange{
				ID: id, Forge: dashboard.ForgeGitHub, Repo: c.Repo, Kind: dashboard.AccessDeployKey,
				Subject: p.Key.Title, CanWrite: !p.Key.ReadOnly, At: accessTime(p.Key.CreatedAt),
				URL: "https://github.com/" + c.Repo + "/settings/keys",
			}
		case "deleted":
			c.AccessGone = id
		}
	case p.Member != nil:
		id := dashboard.AccessChangeID(dashboard.ForgeGitHub, c.Repo, dashboard.AccessCollaborator, p.Member.Login)
		switch p.Action {
		case "added":
			c.Access = &dashboard.AccessChange{
				ID: id, Forge: dashboard.ForgeGitHub, Repo: c.Repo, Kind: dashboard.AccessCollaborator,
				Subject: p.Member.Login, URL: "https://github.com/" + c.Repo + "/settings/access",
			}
		case "removed":
			c.AccessGone = id
		}
	default:
		return false
	}
	if c.Access != nil || c.AccessGone != "" {
		addFact(c, dashboard.FactAccessChange, "", "")
	}

	return true
}

// addPublicity records a repository made public, or made private again. It
// adds no fact: the visibility fact of the same delivery already says the
// repository changed.
func (p *webhookBody) addPublicity(c *dashboard.RepoChange, public bool) {
	id := dashboard.AccessChangeID(dashboard.ForgeGitHub, c.Repo, dashboard.AccessPublic, "")
	if !public {
		c.AccessGone = id

		return
	}
	c.Access = &dashboard.AccessChange{
		ID: id, Forge: dashboard.ForgeGitHub, Repo: c.Repo, Kind: dashboard.AccessPublic,
		At: accessTime(p.Repository.UpdatedAt), URL: "https://github.com/" + c.Repo + "/settings",
	}
}

// accessTime reads an RFC 3339 time, and is zero when s isn't one: reading a
// delivery stays deterministic, and the one storing the change stamps it.
func accessTime(s string) time.Time {
	if t, err := time.Parse(time.RFC3339, s); err == nil {
		return t.UTC()
	}

	return time.Time{}
}
