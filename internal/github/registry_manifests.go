package github

import (
	"context"
	"encoding/json"
	"fmt"
	"regexp"
	"strings"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// A deployment's environment address is optional, so a release published
// without one is named from the repository's own manifest at the release's tag.
// The answer is kept for the life of the process: a tag is read again only when
// it moves.

// manifest is the file that names a registry's package, keyed below by the word
// a package event uses.
type manifest struct {
	file string
	// name reads the package's name from the file, "" when it declares none.
	name func(text string) string
	// valid is the registry's own rule for a name, so nothing else of the file
	// reaches an address.
	valid *regexp.Regexp
	page  func(name, tag string) string
}

var manifests = map[string]manifest{
	// https://packaging.python.org/en/latest/specifications/name-normalization/
	"pypi": {file: "pyproject.toml", name: pyprojectName, valid: regexp.MustCompile(`(?i)^[a-z0-9]([a-z0-9._-]*[a-z0-9])?$`), page: pypiPage},
	// https://getcomposer.org/doc/04-schema.md#name
	"composer": {file: "composer.json", name: composerName, valid: regexp.MustCompile(`^[a-z0-9]([_.-]?[a-z0-9]+)*/[a-z0-9](([_.]|-{1,2})?[a-z0-9]+)*$`), page: func(name, _ string) string {
		return "https://packagist.org/packages/" + name
	}},
}

// releaseVersion is a tag that is also a version PyPI has a page for.
var releaseVersion = regexp.MustCompile(`^v?(\d+(\.\d+)*((a|b|rc)\d+)?(\.post\d+)?(\.dev\d+)?)$`)

func pypiPage(name, tag string) string {
	page := "https://pypi.org/project/" + name + "/"
	if m := releaseVersion.FindStringSubmatch(tag); m != nil {
		page += m[1] + "/"
	}

	return page
}

func composerName(text string) string {
	var file struct {
		Name string `json:"name"`
	}
	if err := json.Unmarshal([]byte(text), &file); err != nil {
		// A file that isn't JSON declares no name.
		return ""
	}

	return file.Name
}

var tomlName = regexp.MustCompile(`^(project\s*\.\s*)?name\s*=\s*(?:"([^"]*)"|'([^']*)')\s*(?:#.*)?$`)

// pyprojectName reads project.name, the one string this needs from the file,
// rather than pulling in a TOML parser for it.
func pyprojectName(text string) string {
	table := ""
	for _, line := range tomlLines(text) {
		if strings.HasPrefix(line, "[") {
			head, _, _ := strings.Cut(line, "#")
			table = strings.Trim(head, "[] \t")

			continue
		}
		m := tomlName.FindStringSubmatch(line)
		// "name" in [project], or "project.name" before any table.
		if m != nil && ((table == "project" && m[1] == "") || (table == "" && m[1] != "")) {
			return m[2] + m[3]
		}
	}

	return ""
}

// tomlLines is a TOML file's lines, trimmed, without those inside a multi-line
// string.
func tomlLines(text string) []string {
	var out []string
	quote := ""
	for line := range strings.SplitSeq(text, "\n") {
		line = strings.TrimSpace(line)
		if quote != "" {
			if strings.Count(line, quote)%2 == 1 {
				quote = ""
			}

			continue
		}
		out = append(out, line)
		for _, q := range []string{`"""`, "'''"} {
			if strings.Count(line, q)%2 == 1 {
				quote = q

				break
			}
		}
	}

	return out
}

// manifestKey is one file of a repository at one release.
type manifestKey struct {
	repo, tag, commit, file string
}

// unnamedRelease is a release to a registry that has no address yet.
type unnamedRelease struct {
	key     manifestKey
	owner   string
	name    string
	release *dashboard.PublishedPackage
}

// nameRegistryReleases gives each release with no address the name and page its
// manifest says, asking the forge only for a file not read before. Releases is
// each repository's published list, changed in place, and commits its tags'
// commits. A failed read leaves a release unlinked until the next one.
func (c *Client) nameRegistryReleases(ctx context.Context, repos []graphqlRepo, releases map[string][]dashboard.PublishedPackage, commits map[string]map[string]string) {
	var unread []unnamedRelease
	for _, r := range repos {
		full := r.Owner.Login + "/" + r.Name
		for i := range releases[full] {
			p := &releases[full][i]
			if p.URL != "" {
				continue
			}
			key := manifestKey{repo: full, tag: p.Version, commit: commits[full][p.Version], file: manifests[p.Type].file}
			if !c.applyManifestName(key, p) {
				unread = append(unread, unnamedRelease{key: key, owner: r.Owner.Login, name: r.Name, release: p})
			}
		}
	}

	for len(unread) > 0 {
		batch := unread[:min(appRepoBatchSize, len(unread))]
		unread = unread[len(batch):]
		c.readManifestBatch(ctx, batch)
	}
}

// applyManifestName fills in a release from a kept read, and reports whether
// there was one.
func (c *Client) applyManifestName(key manifestKey, p *dashboard.PublishedPackage) bool {
	held, ok := c.manifestNames.Load(key)
	if !ok {
		return false
	}
	if name, _ := held.(string); name != "" {
		p.Name, p.URL = name, manifests[p.Type].page(name, p.Version)
	}

	return true
}

func (c *Client) readManifestBatch(ctx context.Context, batch []unnamedRelease) {
	var head, body strings.Builder
	vars := map[string]any{}
	aliases := make([]string, len(batch))
	for i, u := range batch {
		aliases[i] = fmt.Sprintf("m%d", i)
		fmt.Fprintf(&head, "$owner%[1]d: String!, $name%[1]d: String!, $expr%[1]d: String!, ", i)
		fmt.Fprintf(&body, "  m%[1]d: repository(owner: $owner%[1]d, name: $name%[1]d) {\n    object(expression: $expr%[1]d) { ... on Blob { text } }\n  }\n", i)
		vars[fmt.Sprintf("owner%d", i)] = u.owner
		vars[fmt.Sprintf("name%d", i)] = u.name
		vars[fmt.Sprintf("expr%d", i)] = "refs/tags/" + u.key.tag + ":" + u.key.file
	}
	query := "query(" + head.String() + ") {\n  rateLimit {\n    cost\n  }\n" + body.String() + "}"

	var resp map[string]*struct {
		Object *struct {
			Text string `json:"text"`
		} `json:"object"`
	}
	failed, err := c.graphqlDoPartial(withOnlyPermanentPartial(ctx), query, vars, aliases, &resp)
	if err != nil {
		// graphqlDoPartial has recorded it; the next read asks again.
		return
	}

	for i, u := range batch {
		repository := resp[aliases[i]]
		if _, bad := failed[aliases[i]]; bad || repository == nil {
			continue
		}
		m := manifests[u.release.Type]
		name := ""
		if repository.Object != nil {
			name = m.name(repository.Object.Text)
		}
		if !m.valid.MatchString(name) {
			name = ""
		}
		c.manifestNames.Store(u.key, name)
		c.applyManifestName(u.key, u.release)
	}
}
