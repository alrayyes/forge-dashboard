package forgejo

import (
	"strings"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// webhookPackage is the part of a package delivery the dashboard keeps
// (modules/structs/package.go). Nothing else of the delivery has a field, so
// the decoder drops it. A package names the repository that holds it, and the
// delivery has no repository key of its own.
type webhookPackage struct {
	Type       string                    `json:"type"`
	Name       string                    `json:"name"`
	Version    string                    `json:"version"`
	HTMLURL    string                    `json:"html_url"`
	CreatedAt  string                    `json:"created_at"`
	Repository *webhookPackageRepository `json:"repository"`
}

// webhookPackageRepository is the repository a package names.
type webhookPackageRepository struct {
	FullName      string `json:"full_name"`
	DefaultBranch string `json:"default_branch"`
}

// addPackage records a package version that was created or deleted, and
// reports whether the delivery was a package one. A container image counts by
// its tag, since a digest names no release. A link that is not a web address is
// dropped. The delivery is untrusted: every field is checked before it is kept.
func (p *webhookBody) addPackage(c *dashboard.RepoChange) bool {
	pkg := p.Package
	if pkg == nil {
		return false
	}
	if p.Action != "created" && p.Action != "deleted" {
		return true
	}
	kind := strings.ToLower(pkg.Type)
	if kind == "" || pkg.Name == "" || pkg.Version == "" || (kind == "container" && strings.HasPrefix(pkg.Version, "sha256:")) {
		return true
	}
	at, err := time.Parse(time.RFC3339, pkg.CreatedAt)
	if err != nil {
		at = time.Time{}
	}
	c.Package = &dashboard.PublishedPackage{
		Forge: dashboard.ForgeForgejo, Repo: c.Repo, Type: kind, Name: pkg.Name,
		Version: pkg.Version, URL: webURL(pkg.HTMLURL), At: at,
	}
	c.PackageGone = p.Action == "deleted"
	c.Facts = append(c.Facts, dashboard.Fact{Kind: dashboard.FactPackage, Forge: c.Forge, Repo: c.Repo})

	return true
}

// webURL returns s when it is an http or https address, else nothing.
func webURL(s string) string {
	if strings.HasPrefix(s, "https://") || strings.HasPrefix(s, "http://") {
		return s
	}

	return ""
}
