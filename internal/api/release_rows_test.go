package api_test

import (
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	settingspkg "github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// forgejoRowSource is a Forgejo whose rows take their latest release from the
// releases store.
type forgejoRowSource struct{ releaseListSource }

func (s *forgejoRowSource) Forge() dashboard.Forge { return dashboard.ForgeForgejo }

func (s *forgejoRowSource) RowsTakeStoredReleases() bool { return true }

func (s *forgejoRowSource) Fetch(context.Context) dashboard.Result {
	return dashboard.Result{
		Health:       dashboard.ForgeHealth{Forge: dashboard.ForgeForgejo, Reachable: true, RepoCount: 1},
		Repos:        []dashboard.Repo{{Forge: dashboard.ForgeForgejo, FullName: "o/r"}},
		MainBranches: []dashboard.MainBranch{{Forge: dashboard.ForgeForgejo, FullName: "o/r", Branch: "main"}},
	}
}

func (s *forgejoRowSource) ListReleases(context.Context, string, string) ([]dashboard.PublishedRelease, error) {
	s.reads.Add(1)

	return []dashboard.PublishedRelease{{
		Forge: dashboard.ForgeForgejo, Repo: "o/r", ID: 1, Tag: "v1.0.0", URL: "https://x/1",
		PublishedAt: time.Date(2026, 11, 1, 10, 0, 0, 0, time.UTC),
	}}, nil
}

func rowRelease(t *testing.T, srvURL string, cookie *http.Cookie) string {
	t.Helper()

	_, got := record(t, http.MethodGet, srvURL+"/api/v1/dashboard", cookie)
	var body struct {
		MainBranches struct {
			Branches []dashboard.MainBranch `json:"branches"`
		} `json:"mainBranches"`
	}
	require.NoError(t, json.Unmarshal(got.body, &body))
	rows := body.MainBranches.Branches
	if len(rows) != 1 || rows[0].LatestRelease == nil {
		return ""
	}

	return rows[0].LatestRelease.Tag
}

func forgejoReleaseDelivery(t *testing.T, srvURL, action, release string) {
	t.Helper()

	stored, ok := testSettingsStores.Load(srvURL)
	require.True(t, ok)
	store, ok := stored.(*settingspkg.Store)
	require.True(t, ok)
	token, secret, err := store.EnsureWebhookCredentials(t.Context())
	require.NoError(t, err)
	body := `{"action":"` + action + `","release":{` + release + `},"repository":{"name":"r","full_name":"o/r","owner":{"login":"o"}}}`
	req, err := http.NewRequest(http.MethodPost, srvURL+"/api/webhooks/forgejo/"+token, strings.NewReader(body))
	require.NoError(t, err)
	req.Header.Set("X-Forgejo-Signature", hexHMAC([]byte(body), secret))
	req.Header.Set("X-Forgejo-Event", "release")
	resp, err := testClient(t).Do(req)
	require.NoError(t, err)
	_ = resp.Body.Close()
	require.Equal(t, http.StatusNoContent, resp.StatusCode)
}

func TestForgejoRow_FollowsReleaseDeliveriesWithoutAForgeRead(t *testing.T) {
	t.Parallel()

	source := &forgejoRowSource{}
	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeForgejo, source, func(d *api.Deps) {
		d.Service.SetReleases(d.SettingsStore, time.Hour)
	})
	require.Eventually(t, func() bool { return rowRelease(t, srvURL, cookie) == "v1.0.0" }, 10*time.Second, 10*time.Millisecond)

	forgejoReleaseDelivery(t, srvURL, "published", secondRelease)
	published := rowRelease(t, srvURL, cookie)
	forgejoReleaseDelivery(t, srvURL, "updated", strings.Replace(secondRelease, "v2.0.0", "v2.0.1", 1))
	edited := rowRelease(t, srvURL, cookie)
	forgejoReleaseDelivery(t, srvURL, "deleted", secondRelease)
	removed := rowRelease(t, srvURL, cookie)

	assert.Equal(t, "v2.0.0", published)
	assert.Equal(t, "v2.0.1", edited)
	assert.Equal(t, "v1.0.0", removed)
	assert.Equal(t, int64(1), source.reads.Load())
}
