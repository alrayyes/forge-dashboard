package api_test

import (
	"context"
	"encoding/json"
	"net/http"
	"sync/atomic"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	settingspkg "github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// releaseListSource is a forge with one repository, whose releases it counts
// the reads of.
type releaseListSource struct {
	reads atomic.Int64
}

func (s *releaseListSource) Forge() dashboard.Forge { return dashboard.ForgeGitHub }

func (s *releaseListSource) Fetch(context.Context) dashboard.Result {
	return dashboard.Result{
		Health: dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true, RepoCount: 1},
		Repos:  []dashboard.Repo{{Forge: dashboard.ForgeGitHub, FullName: "o/r"}},
	}
}

func (s *releaseListSource) ReadsReleases() bool { return true }

func (s *releaseListSource) ListReleases(context.Context, string, string) ([]dashboard.PublishedRelease, error) {
	s.reads.Add(1)

	return []dashboard.PublishedRelease{{
		Forge: dashboard.ForgeGitHub, Repo: "o/r", ID: 1, Tag: "v1.0.0", Name: "First", URL: "https://x/1",
		PublishedAt: time.Date(2026, 11, 1, 10, 0, 0, 0, time.UTC), Summary: "The first one",
	}}, nil
}

type listedReleases struct {
	Releases []dashboard.PublishedRelease `json:"releases"`
	Total    int                          `json:"total"`
	All      int                          `json:"all"`
	Filling  bool                         `json:"filling"`
	Forges   []struct {
		Forge      string     `json:"forge"`
		Readable   bool       `json:"readable"`
		LastReadAt *time.Time `json:"lastReadAt"`
	} `json:"forges"`
}

func (l listedReleases) tags() []string {
	tags := []string{}
	for _, r := range l.Releases {
		tags = append(tags, r.Tag)
	}

	return tags
}

func listReleasesOver(t *testing.T, srvURL string, cookie *http.Cookie, query string) listedReleases {
	t.Helper()

	req, got := record(t, http.MethodGet, srvURL+"/api/v1/releases"+query, cookie)
	require.Equal(t, http.StatusOK, got.status, string(got.body))
	validateAgainstSpec(t, req, got)
	var list listedReleases
	require.NoError(t, json.Unmarshal(got.body, &list))

	return list
}

// releaseListWindow is how long a test polls for a condition. It only bounds a hang: the
// poll returns as soon as the condition holds, so a loaded CI runner gets room without a slower run.
const releaseListWindow = 30 * time.Second

// releaseListServer is a server whose backfill has read the one release.
func releaseListServer(t *testing.T) (string, *http.Cookie, *releaseListSource) {
	t.Helper()

	source := &releaseListSource{}
	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, source, func(d *api.Deps) {
		d.Service.SetReleases(d.SettingsStore, time.Hour)
	})
	_, got := record(t, http.MethodGet, srvURL+"/api/v1/dashboard", cookie)
	require.Equal(t, http.StatusOK, got.status, string(got.body))
	require.Eventually(t, func() bool {
		return len(listReleasesOver(t, srvURL, cookie, "").Releases) == 1
	}, releaseListWindow, 10*time.Millisecond)

	return srvURL, cookie, source
}

func releaseDelivery(t *testing.T, srvURL, action, release string) {
	t.Helper()

	stored, ok := testSettingsStores.Load(srvURL)
	require.True(t, ok)
	store, ok := stored.(*settingspkg.Store)
	require.True(t, ok)
	token, secret, err := store.EnsureWebhookCredentials(t.Context())
	require.NoError(t, err)
	deliverEvent(t, srvURL, token, secret, "release",
		`{"action":"`+action+`","release":{`+release+`},"repository":{"name":"r","full_name":"o/r","owner":{"login":"o"}}}`)
}

const secondRelease = `"id":2,"tag_name":"v2.0.0","name":"Second","html_url":"https://x/2",` +
	`"body":"## Notes\n- The second one","published_at":"2026-12-01T10:00:00Z"`

func TestReleasesList_FollowsDeliveriesWithoutAForgeRead(t *testing.T) {
	t.Parallel()

	srvURL, cookie, source := releaseListServer(t)

	releaseDelivery(t, srvURL, "published", secondRelease)
	published := listReleasesOver(t, srvURL, cookie, "")
	releaseDelivery(t, srvURL, "edited", secondRelease+`,"prerelease":true`)
	edited := listReleasesOver(t, srvURL, cookie, "?status=prerelease")
	releaseDelivery(t, srvURL, "unpublished", secondRelease)
	unpublished := listReleasesOver(t, srvURL, cookie, "")

	assert.Equal(t, []string{"v2.0.0", "v1.0.0"}, published.tags())
	assert.Equal(t, "The second one", published.Releases[0].Summary)
	assert.Equal(t, []string{"v2.0.0"}, edited.tags())
	assert.Equal(t, []string{"v1.0.0"}, unpublished.tags())
	assert.Equal(t, int64(1), source.reads.Load())
}

func TestReleasesList_ReportsEachForgeAndWhenItWasRead(t *testing.T) {
	t.Parallel()

	srvURL, cookie, _ := releaseListServer(t)

	list := listReleasesOver(t, srvURL, cookie, "")

	require.Len(t, list.Forges, 1)
	assert.True(t, list.Forges[0].Readable)
	assert.NotNil(t, list.Forges[0].LastReadAt)
	assert.False(t, list.Filling)
}

func TestReleasesList_IsFillingWhileATrackedRepositoryIsUnread(t *testing.T) {
	t.Parallel()

	// No backfill runs here, as before it starts or while it is held back.
	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, &releaseListSource{})
	_, got := record(t, http.MethodGet, srvURL+"/api/v1/dashboard", cookie)
	require.Equal(t, http.StatusOK, got.status, string(got.body))

	require.Eventually(t, func() bool {
		list := listReleasesOver(t, srvURL, cookie, "")

		return len(list.Forges) == 1 && list.Filling
	}, releaseListWindow, 10*time.Millisecond)
}

// unreachableSource is a forge that doesn't answer.
type unreachableSource struct{ releaseListSource }

func (s *unreachableSource) Fetch(context.Context) dashboard.Result {
	return dashboard.Result{Health: dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Error: "down"}}
}

func TestReleasesList_AForgeThatCannotBeReadKeepsItsListAndSaysSince(t *testing.T) {
	t.Parallel()

	readAt := time.Date(2026, 11, 2, 9, 0, 0, 0, time.UTC)
	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, &unreachableSource{}, func(d *api.Deps) {
		require.NoError(t, d.SettingsStore.StartReleaseRead(t.Context(), dashboard.ForgeGitHub, "o/r"))
		require.NoError(t, d.SettingsStore.SaveReleaseRead(t.Context(), dashboard.ForgeGitHub, "o/r",
			[]dashboard.PublishedRelease{{Forge: dashboard.ForgeGitHub, Repo: "o/r", ID: 1, Tag: "v1.0.0", PublishedAt: readAt}}, readAt))
	})
	_, got := record(t, http.MethodGet, srvURL+"/api/v1/dashboard", cookie)
	require.Equal(t, http.StatusOK, got.status, string(got.body))
	var list listedReleases
	require.Eventually(t, func() bool {
		list = listReleasesOver(t, srvURL, cookie, "")

		return len(list.Forges) == 1 && !list.Forges[0].Readable
	}, releaseListWindow, 10*time.Millisecond)

	assert.Equal(t, []string{"v1.0.0"}, list.tags())
	require.NotNil(t, list.Forges[0].LastReadAt)
	assert.Equal(t, readAt, list.Forges[0].LastReadAt.UTC())
}

func TestReleasesList_LeavesOutARepositoryIgnoredForPullRequests(t *testing.T) {
	t.Parallel()

	srvURL, cookie, _ := releaseListServer(t)
	stored, _ := testSettingsStores.Load(srvURL)
	require.NoError(t, stored.(*settingspkg.Store).IgnoreRepo(t.Context(), "github", "o/r", true, false))

	list := listReleasesOver(t, srvURL, cookie, "")

	assert.Empty(t, list.Releases)
	assert.Zero(t, list.All)
}

func TestContract_ReleasesListMatchesTheSpec(t *testing.T) {
	t.Parallel()

	srvURL, cookie, _ := releaseListServer(t)

	for name, query := range map[string]string{
		"all":       "",
		"filtered":  "?status=published&forge=github&repository=o/r&latest=true&q=v1&sort=repository&page=2&perPage=1&publishedAfter=2026-01-01T00:00:00Z&publishedBefore=2027-01-01T00:00:00Z",
		"bad sort":  "?sort=oldest",
		"bad page":  "?page=0",
		"bad date":  "?publishedAfter=yesterday",
		"bad forge": "?forge=gitlab",
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			req, got := record(t, http.MethodGet, srvURL+"/api/v1/releases"+query, cookie)

			validateAgainstSpec(t, req, got)
			if name == "all" || name == "filtered" {
				assert.Equal(t, http.StatusOK, got.status, string(got.body))
			} else {
				assert.Equal(t, http.StatusBadRequest, got.status, string(got.body))
			}
		})
	}
}

func TestMCP_ListReleases_AnswersTheSameAsTheHTTPEndpoint(t *testing.T) {
	t.Parallel()

	srvURL, cookie, _ := releaseListServer(t)
	session := connectMCP(t, srvURL, createAPIToken(t, srvURL, cookie))

	result, err := session.CallTool(t.Context(), &mcp.CallToolParams{Name: "list_releases", Arguments: map[string]any{"status": "published"}})
	require.NoError(t, err)
	require.False(t, result.IsError)

	got, err := json.Marshal(plainStructured(t, result))
	require.NoError(t, err)
	_, want := record(t, http.MethodGet, srvURL+"/api/v1/releases?status=published", cookie)
	assert.JSONEq(t, string(want.body), string(got))
}
