package dashboard_test

import (
	"strconv"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
)

const notes = "## 1.2.0\n\n* **web:** a fix ([#12](https://github.com/o/r/pull/12)), closes [#34](https://github.com/o/r/issues/34)\n" +
	"* other: o/lib#7 and a link to [#99](https://example.com/o/r/issues/99)\n"

func TestReleaseReferences_ListsTheItemsTheNotesLinkOrName(t *testing.T) {
	t.Parallel()

	refs := dashboard.ReleaseReferences(dashboard.ForgeGitHub, "o/r", "https://github.com/o/r/releases/tag/v1.2.0", notes)

	got := []string{}
	for _, ref := range refs {
		got = append(got, ref.Repo+"#"+strconv.Itoa(ref.Number))
	}
	assert.ElementsMatch(t, []string{"o/r#12", "o/r#34", "o/lib#7"}, got)
}

func TestReleaseReferences_NeverNil(t *testing.T) {
	t.Parallel()

	assert.NotNil(t, dashboard.ReleaseReferences(dashboard.ForgeGitHub, "o/r", "https://github.com/o/r/releases/tag/v1", ""))
}

func shipping(tag string, day int, prerelease bool, refs ...dashboard.IssueRef) dashboard.PublishedRelease {
	r := listedRelease(dashboard.ForgeGitHub, "o/r", tag, int64(day), day, prerelease)
	r.Name = tag + " title"
	r.URL = "https://github.com/o/r/releases/tag/" + tag
	r.Refs = refs

	return r
}

func TestShippedIndex_AnItemShowsTheReleasesThatReferenceIt(t *testing.T) {
	t.Parallel()
	index := dashboard.IndexShipped([]dashboard.PublishedRelease{
		shipping("v2", 9, false, dashboard.IssueRef{Repo: "o/r", Number: 12}),
		shipping("v1", 3, false, dashboard.IssueRef{Repo: "O/R", Number: 12}, dashboard.IssueRef{Repo: "o/r", Number: 34}),
	})

	got := index.For(dashboard.ForgeGitHub, "o/r", 12)

	// Oldest first, so the first is where it shipped and the rest are backports.
	if assert.Len(t, got, 2) {
		assert.Equal(t, "v1", got[0].Tag)
		assert.Equal(t, "v1 title", got[0].Name)
		assert.Equal(t, "https://github.com/o/r/releases/tag/v1", got[0].URL)
		assert.Equal(t, publishedOn(3), got[0].PublishedAt)
		assert.Equal(t, "v2", got[1].Tag)
	}
}

func TestShippedIndex_AnItemNoReleaseNamesHasNone(t *testing.T) {
	t.Parallel()
	index := dashboard.IndexShipped([]dashboard.PublishedRelease{shipping("v1", 3, false, dashboard.IssueRef{Repo: "o/r", Number: 12})})

	assert.Empty(t, index.For(dashboard.ForgeGitHub, "o/r", 13))
	assert.NotNil(t, index.For(dashboard.ForgeGitHub, "o/r", 13))
	assert.Empty(t, index.For(dashboard.ForgeForgejo, "o/r", 12), "a number belongs to its own forge")
	assert.Empty(t, dashboard.ShippedIndex(nil).For(dashboard.ForgeGitHub, "o/r", 1))
}

func TestShippedIndex_APreReleaseIsMarkedAndAReleaseNamingAnItemTwiceListsItOnce(t *testing.T) {
	t.Parallel()
	ref := dashboard.IssueRef{Repo: "o/r", Number: 12}
	index := dashboard.IndexShipped([]dashboard.PublishedRelease{shipping("v1-rc1", 3, true, ref, ref)})

	got := index.For(dashboard.ForgeGitHub, "o/r", 12)

	if assert.Len(t, got, 1) {
		assert.True(t, got[0].Prerelease)
	}
}
