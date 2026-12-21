package dashboard

import "time"

// PublishedPackage is one version of a package a repository published, as a
// webhook delivery stated it. It is webhook only: no read of a forge lists
// packages, so one published before the webhook was set up shows after the
// repository's next release. Matches components.schemas.PublishedPackage.
type PublishedPackage struct {
	Forge Forge  `json:"forge"`
	Repo  string `json:"fullName"`
	// Type is the registry's own word, lower case: npm, container, maven.
	Type string `json:"type"`
	Name string `json:"name"`
	// Version is the one that was published. For a container image it is the
	// tag, never the digest.
	Version string `json:"version"`
	// URL is the package's page on the forge, only ever an http(s) address,
	// empty when the delivery gave none.
	URL string    `json:"url,omitempty"`
	At  time.Time `json:"at"`
}
