package dashboard

import "context"

// ReleaseDetails is what the release dialog shows for a published release or
// pre-release: its title and notes. Matches components.schemas.ReleaseDetails.
type ReleaseDetails struct {
	DetailsFreshness
	Tag string `json:"tag"`
	// Name is the release's title; the forge may leave it empty, and then the
	// tag is the title.
	Name string `json:"name"`
	URL  string `json:"url"`
	// PublishedAt is RFC 3339. It is always set: a release with no
	// publish date is answered as not found instead.
	PublishedAt string `json:"publishedAt"`
	// Prerelease marks a pre-release, which the dialog labels as one.
	Prerelease bool `json:"prerelease"`
	// Author is who published it, null when the forge names nobody. Its URL is
	// filled by the API from the release's own address.
	Author *Person     `json:"author"`
	Notes  DetailsBody `json:"notes"`
}

// ReleaseDetailer is implemented by a Source that can read one of its own
// published releases by tag, on demand and never part of a refresh, for the
// same reason as PullRequestDetailer.
type ReleaseDetailer interface {
	GetReleaseDetails(ctx context.Context, owner, name, tag string) (ReleaseDetails, error)
}
