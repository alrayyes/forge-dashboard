package api_test

import (
	"context"
	"net/http"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	settingspkg "github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// partlyReadSource is a forge whose full read failed with one repository read
// since and one not.
type partlyReadSource struct {
	oneRepoSource
	kind dashboard.ForgeErrorKind
}

func (s *partlyReadSource) Fetch(context.Context) dashboard.Result {
	since := time.Now().Add(-time.Hour)

	return dashboard.Result{
		Health: dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, ErrorKind: s.kind, StaleSince: &since, RepoCount: 2},
		Repos: []dashboard.Repo{
			{Forge: dashboard.ForgeGitHub, FullName: "o/read"},
			{Forge: dashboard.ForgeGitHub, FullName: "o/old", StaleSince: &since},
		},
		PullRequests: []dashboard.PullRequest{
			{Forge: dashboard.ForgeGitHub, Repo: "o/read", Number: 1},
			{Forge: dashboard.ForgeGitHub, Repo: "o/old", Number: 2},
		},
	}
}

func TestDashboard_ARepoReadSinceAnUnknownFailureIsNotLocked(t *testing.T) {
	t.Parallel()

	for kind, locked := range map[dashboard.ForgeErrorKind]map[string]bool{
		dashboard.ForgeErrorUnknown:     {"o/read": false, "o/old": true},
		dashboard.ForgeErrorUnreachable: {"o/read": true, "o/old": true},
	} {
		t.Run(string(kind), func(t *testing.T) {
			t.Parallel()

			srv, _, _, _ := newTestServerWithSettingsStore(t, func(c settingspkg.Credentials) []dashboard.Source {
				if c.ForgejoURL != "https://"+firstRefreshToken+".test" {
					return nil
				}

				return []dashboard.Source{&partlyReadSource{kind: kind}}
			}, false, 5*time.Second)
			cookie, _, _ := registerViaRealCeremony(t, srv)
			put := doJSON(t, http.MethodPut, srv.URL+"/api/v1/settings", `{"forgejoUrl":"https://`+firstRefreshToken+`.test"}`, cookie)
			_ = put.Body.Close()
			require.Equal(t, http.StatusOK, put.StatusCode)

			body := fetchDashboardWith(t, srv.URL, cookie, "")

			prs, _ := body["pullRequests"].([]any)
			require.Len(t, prs, 2)
			for _, p := range prs {
				pr, _ := p.(map[string]any)
				repo, _ := pr["repo"].(string)
				actions, _ := pr["allowedActions"].([]any)
				require.NotEmpty(t, actions)
				for _, a := range actions {
					blocked, _ := a.(map[string]any)["blocked"].(map[string]any)
					assert.Equal(t, locked[repo], blocked["code"] == "forge_unreachable", "%s: %v", repo, a)
				}
			}
		})
	}
}
