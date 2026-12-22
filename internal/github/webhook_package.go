package github

import (
	"strings"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// webhookPackage is the part of a package delivery the dashboard keeps. Nothing
// else of the delivery has a field, so the decoder drops it.
type webhookPackage struct {
	Name           string `json:"name"`
	PackageType    string `json:"package_type"`
	HTMLURL        string `json:"html_url"`
	UpdatedAt      string `json:"updated_at"`
	PackageVersion *struct {
		Version           string `json:"version"`
		HTMLURL           string `json:"html_url"`
		CreatedAt         string `json:"created_at"`
		ContainerMetadata *struct {
			Tag struct {
				Name string `json:"name"`
			} `json:"tag"`
		} `json:"container_metadata"`
	} `json:"package_version"`
}

// addPackage records a package version that was published, updated or deleted,
// and reports whether the delivery was a package one. A deleted one is marked
// gone, so the store drops that version. A container image counts
// by its tag, since a digest names no release, and one with no tag is not
// kept. A link that is not a web address is dropped.
func (p *webhookBody) addPackage(c *dashboard.RepoChange) bool {
	pkg := p.Package
	if pkg == nil {
		return false
	}
	if p.Action != "published" && p.Action != "updated" && p.Action != "deleted" {
		return true
	}
	kind := strings.ToLower(pkg.PackageType)
	if kind == "docker" {
		kind = "container"
	}
	if kind == "" || pkg.Name == "" || pkg.PackageVersion == nil {
		return true
	}
	version := pkg.PackageVersion.Version
	if kind == "container" {
		version = ""
		if m := pkg.PackageVersion.ContainerMetadata; m != nil {
			version = m.Tag.Name
		}
	}
	if version == "" {
		return true
	}
	link := pkg.PackageVersion.HTMLURL
	if link == "" {
		link = pkg.HTMLURL
	}
	at := accessTime(pkg.PackageVersion.CreatedAt)
	if at.IsZero() {
		at = accessTime(pkg.UpdatedAt)
	}
	c.Package = &dashboard.PublishedPackage{
		Forge: dashboard.ForgeGitHub, Repo: c.Repo, Type: kind, Name: pkg.Name,
		Version: version, URL: webURL(link), At: at,
	}
	c.PackageGone = p.Action == "deleted"
	addFact(c, dashboard.FactPackage, "", "")

	return true
}

// webURL returns s when it is an http or https address, else nothing.
func webURL(s string) string {
	if strings.HasPrefix(s, "https://") || strings.HasPrefix(s, "http://") {
		return s
	}

	return ""
}
