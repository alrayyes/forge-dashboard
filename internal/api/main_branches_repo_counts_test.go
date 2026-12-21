package api_test

import (
	"net/http"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	settingspkg "github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// A Main branches row says what its repository's row says about visibility,
// stars and forks, so the page needs no second lookup. A count of zero stays
// off the wire: there is nothing to draw.
func TestMainBranches_CarryTheRepositorysVisibilityAndCounts(t *testing.T) {
	t.Parallel()

	const token = "sekrit-token" // #nosec G101 -- a fake test fixture, not a real credential
	src := &fakeConfiguredSource{
		health: dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true, RepoCount: 2},
		repos: []dashboard.Repo{
			{Forge: dashboard.ForgeGitHub, FullName: "acme/a", Visibility: dashboard.VisibilityPublic, Stars: 1200, Forks: 86},
			{Forge: dashboard.ForgeGitHub, FullName: "acme/b", Visibility: dashboard.VisibilityPrivate},
		},
		branches: []dashboard.MainBranch{
			branchRow("acme/a", dashboard.MainBranchPassed),
			branchRow("acme/b", dashboard.MainBranchPassed),
		},
	}
	srv := newTestServerWithSources(t, func(c settingspkg.Credentials) []dashboard.Source {
		if c.ForgejoURL != "https://"+token+".test" {
			return nil
		}

		return []dashboard.Source{src}
	})
	cookie, _, _ := registerViaRealCeremony(t, srv)
	resp := doJSON(t, http.MethodPut, srv.URL+"/api/v1/settings", `{"forgejoUrl":"https://`+token+`.test"}`, cookie)
	_ = resp.Body.Close()
	require.Equal(t, http.StatusOK, resp.StatusCode)

	rows := func(body map[string]any) map[string][3]any {
		got := map[string][3]any{}
		section, _ := body["mainBranchPage"].(map[string]any)
		list, _ := section["branches"].([]any)
		for _, row := range list {
			r := row.(map[string]any)
			got[r["fullName"].(string)] = [3]any{r["visibility"], r["stars"], r["forks"]}
		}

		return got
	}
	require.Eventually(t, func() bool {
		return len(rows(fetchDashboard(t, srv.URL, cookie))) == 2
	}, pollBudget, 10*time.Millisecond)

	assert.Equal(t, map[string][3]any{
		"acme/a": {"public", float64(1200), float64(86)},
		"acme/b": {"private", nil, nil},
	}, rows(fetchDashboard(t, srv.URL, cookie)))
}
