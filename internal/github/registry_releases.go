package github

import (
	"net/url"
	"slices"
	"strings"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// GitHub Packages has no PyPI or Composer registry, so publishing to pypi.org or
// Packagist sends no package event. A successful deployment of a release to an
// environment named after the registry is taken as the publish (#8442).

// releaseNode is one release, as much of it as a deployment is matched against.
type releaseNode struct {
	TagName   string `json:"tagName"`
	IsDraft   bool   `json:"isDraft"`
	TagCommit *struct {
		OID string `json:"oid"`
	} `json:"tagCommit"`
}

// tagCommits is the commit each release's tag names.
func tagCommits(releases []releaseNode) map[string]string {
	out := make(map[string]string, len(releases))
	for _, r := range releases {
		if r.TagCommit != nil {
			out[r.TagName] = r.TagCommit.OID
		}
	}

	return out
}

// registry is one a deployment environment can name.
type registry struct {
	// packageType is the word a package event uses, so the two make one pill.
	packageType string
	host        string
	// name reads the package's name from a path on host, "" for another page.
	name func(path []string) string
}

var registries = map[string]registry{
	"pypi": {packageType: "pypi", host: "pypi.org", name: func(path []string) string {
		if len(path) >= 2 && (path[0] == "p" || path[0] == "project") {
			return path[1]
		}

		return ""
	}},
	"packagist": {packageType: "composer", host: "packagist.org", name: func(path []string) string {
		if len(path) >= 3 && path[0] == "packages" {
			return path[1] + "/" + path[2]
		}

		return ""
	}},
}

// page reads the package's name and address from a deployment's environment
// address, both empty unless it is a package page on the registry itself.
func (r registry) page(address string) (name, link string) {
	u, err := url.Parse(address)
	if err != nil || u.Scheme != "https" || !strings.EqualFold(u.Host, r.host) || u.User != nil {
		return "", ""
	}
	if name = r.name(strings.Split(strings.Trim(u.Path, "/"), "/")); name == "" {
		return "", ""
	}
	u.RawQuery, u.Fragment = "", ""

	return name, u.String()
}

// releaseTags lists the releases a deployment is of: the one whose tag was
// deployed, or else every one whose tag names the deployed commit.
func releaseTags(n deploymentNode, releases []releaseNode) []string {
	published := slices.DeleteFunc(slices.Clone(releases), func(r releaseNode) bool { return r.IsDraft })
	if n.Ref != nil && n.Ref.Prefix == "refs/tags/" {
		if slices.ContainsFunc(published, func(r releaseNode) bool { return r.TagName == n.Ref.Name }) {
			return []string{n.Ref.Name}
		}

		return nil
	}
	if n.Commit == nil || n.Commit.OID == "" {
		return nil
	}
	var tags []string
	for _, r := range published {
		if r.TagCommit != nil && r.TagCommit.OID == n.Commit.OID {
			tags = append(tags, r.TagName)
		}
	}

	return tags
}

// registryReleasesFrom lists what the successful deployments to a registry's
// environment published, one per registry and release, newest first as nodes are.
func registryReleasesFrom(fullName string, nodes []deploymentNode, releases []releaseNode) []dashboard.PublishedPackage {
	var out []dashboard.PublishedPackage
	seen := map[string]bool{}
	for _, n := range nodes {
		to, known := registries[strings.ToLower(n.Environment)]
		if state, ok := deploymentOutcome(n.State); !known || !ok || state != dashboard.DeploymentSucceeded {
			continue
		}
		done := deploymentFrom(n, dashboard.DeploymentSucceeded)
		var name, link string
		if n.LatestStatus != nil {
			name, link = to.page(n.LatestStatus.EnvironmentURL)
		}
		for _, tag := range releaseTags(n, releases) {
			key := to.packageType + " " + tag
			if seen[key] {
				continue
			}
			seen[key] = true
			out = append(out, dashboard.PublishedPackage{
				Forge: dashboard.ForgeGitHub, Repo: fullName, Type: to.packageType,
				Name: name, Version: tag, URL: link, At: *done.At,
			})
		}
	}

	return out
}
