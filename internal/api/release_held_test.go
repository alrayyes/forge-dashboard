package api_test

import (
	"net/http"
	"net/url"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const heldReleaseRepo = "alrayyes/tempus-fugit"

type heldReleaseFixture struct {
	t      *testing.T
	url    string
	cookie *http.Cookie
	svc    *dashboard.Service
	source *fakeReleaseDetailerSource
}

func newHeldReleaseFixture(t *testing.T) *heldReleaseFixture {
	t.Helper()
	f := &heldReleaseFixture{t: t, source: &fakeReleaseDetailerSource{
		forge: dashboard.ForgeGitHub, details: sampleReleaseDetails(),
		repos: []dashboard.Repo{{Forge: dashboard.ForgeGitHub, FullName: heldReleaseRepo, HasWebhook: true}},
	}}
	f.url, f.cookie, f.svc = newTestServerWithService(t, f.source, func(_ time.Duration, fn func()) func() bool {
		return time.AfterFunc(time.Millisecond, fn).Stop
	})
	waitForRepos(t, f.svc)

	return f
}

// get asks for v1.2.3's details, kept-only when cached.
func (f *heldReleaseFixture) get(cached bool) (int, map[string]any) {
	f.t.Helper()
	q := url.Values{"forge": {"github"}, "fullName": {heldReleaseRepo}, "tag": {"v1.2.3"}}
	if cached {
		q.Set("cached", "true")
	}
	req, err := http.NewRequest(http.MethodGet, f.url+"/api/v1/releases/details?"+q.Encode(), nil)
	require.NoError(f.t, err)
	req.AddCookie(f.cookie)
	resp, err := testClient(f.t).Do(req)
	require.NoError(f.t, err)
	defer func() { _ = resp.Body.Close() }()

	return resp.StatusCode, decodeBody(f.t, resp)
}

// deliver sends a release delivery for v1.2.3, as the webhook route would.
func (f *heldReleaseFixture) deliver(r dashboard.ReleaseDelivery) {
	f.t.Helper()
	r.Tag = "v1.2.3"
	f.svc.Delivered(dashboard.RepoChange{
		Forge: dashboard.ForgeGitHub, Repo: heldReleaseRepo, Release: &r,
		Facts: []dashboard.Fact{{Kind: dashboard.FactRelease, Forge: dashboard.ForgeGitHub, Repo: heldReleaseRepo}},
	})
}

func publishedRelease(name, notes string) dashboard.ReleaseDelivery {
	return dashboard.ReleaseDelivery{
		Name: name, URL: "https://github.com/alrayyes/tempus-fugit/releases/tag/v1.2.3",
		PublishedAt: "2026-10-01T10:00:00Z", Notes: notes,
	}
}

func TestReleaseDetails_CachedAfterAReleaseDeliveryAnswersWithNoForgeRead(t *testing.T) {
	t.Parallel()
	f := newHeldReleaseFixture(t)
	f.deliver(publishedRelease("Spring cleaning", "## Fixes\n- It keeps its place."))

	status, body := f.get(true)

	require.Equal(t, http.StatusOK, status)
	assert.Equal(t, "Spring cleaning", body["name"])
	assert.Equal(t, "2026-10-01T10:00:00Z", body["publishedAt"])
	assert.Equal(t, "https://github.com/alrayyes/tempus-fugit/releases/tag/v1.2.3", body["url"])
	notes, ok := body["notes"].(map[string]any)
	require.True(t, ok)
	assert.Equal(t, "## Fixes\n- It keeps its place.", notes["text"])
	assert.Equal(t, "markdown", notes["format"])
	assert.Equal(t, true, body["current"], "a client may skip the live read")
	assert.Zero(t, f.source.reads.Load(), "the forge was not read")
}

func TestReleaseDetails_AHeldReleaseShowsItsAuthorLinkedToTheirProfile(t *testing.T) {
	t.Parallel()
	f := newHeldReleaseFixture(t)
	release := publishedRelease("Spring cleaning", "notes")
	release.Author = &dashboard.Person{Login: "demo-a", AvatarURL: "https://x/a.png"}
	f.deliver(release)

	_, body := f.get(true)

	assert.Equal(t, map[string]any{"login": "demo-a", "avatarUrl": "https://x/a.png", "url": "https://github.com/demo-a"}, body["author"])
	assert.Zero(t, f.source.reads.Load(), "showing the author reads no forge")
}

func TestReleaseDetails_CachedWithNoDeliveryIsAMissLeavingTheLiveReadToRun(t *testing.T) {
	t.Parallel()
	f := newHeldReleaseFixture(t)

	status, _ := f.get(true)
	liveStatus, _ := f.get(false)

	assert.Equal(t, http.StatusNotFound, status)
	assert.Equal(t, http.StatusOK, liveStatus)
	assert.EqualValues(t, 1, f.source.reads.Load())
}

func TestReleaseDetails_ASecondDeliveryForTheTagReplacesTheHeldRelease(t *testing.T) {
	t.Parallel()
	f := newHeldReleaseFixture(t)
	f.deliver(publishedRelease("Spring cleaning", "old notes"))
	f.deliver(publishedRelease("Spring cleaning, again", "new notes"))

	_, body := f.get(true)

	assert.Equal(t, "Spring cleaning, again", body["name"])
	notes, _ := body["notes"].(map[string]any)
	assert.Equal(t, "new notes", notes["text"])
}

func TestReleaseDetails_ADeletedReleaseIsNotServed(t *testing.T) {
	t.Parallel()
	f := newHeldReleaseFixture(t)
	f.get(false) // a live read keeps a copy too
	f.deliver(publishedRelease("Spring cleaning", "notes"))
	gone := publishedRelease("Spring cleaning", "notes")
	gone.Gone = true
	f.deliver(gone)

	status, _ := f.get(true)

	assert.Equal(t, http.StatusNotFound, status)
}

func TestReleaseDetails_APublishAfterADeletionIsServedAgain(t *testing.T) {
	t.Parallel()
	f := newHeldReleaseFixture(t)
	gone := publishedRelease("Spring cleaning", "notes")
	gone.Gone = true
	f.deliver(gone)
	f.deliver(publishedRelease("Back again", "notes"))

	status, body := f.get(true)

	require.Equal(t, http.StatusOK, status)
	assert.Equal(t, "Back again", body["name"])
}

func TestReleaseDetails_CachedAfterAPreReleaseDeliveryAnswersAndMarksIt(t *testing.T) {
	t.Parallel()
	f := newHeldReleaseFixture(t)
	pre := publishedRelease("Release candidate", "rc notes")
	pre.Prerelease = true
	f.deliver(pre)

	status, body := f.get(true)

	require.Equal(t, http.StatusOK, status)
	assert.Equal(t, "Release candidate", body["name"])
	assert.Equal(t, true, body["prerelease"])
	assert.Zero(t, f.source.reads.Load(), "the forge was not read")
}

func TestReleaseDetails_AFullReleaseIsNotMarkedAPreRelease(t *testing.T) {
	t.Parallel()
	f := newHeldReleaseFixture(t)
	f.deliver(publishedRelease("Spring cleaning", "notes"))

	_, body := f.get(true)

	assert.Equal(t, false, body["prerelease"])
}

func TestReleaseDetails_AHeldReleaseIsPerRepository(t *testing.T) {
	t.Parallel()
	f := newHeldReleaseFixture(t)
	f.svc.Delivered(dashboard.RepoChange{
		Forge: dashboard.ForgeGitHub, Repo: "alrayyes/other", Release: &dashboard.ReleaseDelivery{
			Tag: "v1.2.3", Name: "Elsewhere", PublishedAt: "2026-10-01T10:00:00Z",
		},
		Facts: []dashboard.Fact{{Kind: dashboard.FactRelease, Forge: dashboard.ForgeGitHub, Repo: "alrayyes/other"}},
	})

	status, _ := f.get(true)

	assert.Equal(t, http.StatusNotFound, status)
}
