package forgejo_test

import (
	"net/http"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/forgejo"
	"github.com/stretchr/testify/assert"
)

func TestReadDelivery(t *testing.T) {
	t.Parallel()

	const repo = `"repository":{"name":"r","full_name":"o/r","default_branch":"main","owner":{"login":"o"}}`
	closed := dashboard.Delivery{
		ID: "d1", Event: "pull_request", Action: "closed", Owner: "o", Name: "r", FullName: "o/r",
		PullRequest: 7, Closed: true, Class: dashboard.EventClassPullRequest,
	}
	released := dashboard.Delivery{
		ID: "d1", Event: "release", Action: "published", Owner: "o", Name: "r", FullName: "o/r", Class: dashboard.EventClassOther,
		Change: &dashboard.RepoChange{Forge: dashboard.ForgeForgejo, Repo: "o/r", DefaultBranch: "main"},
	}
	const sha = "aaaaaaa000000000000000000000000000000000"
	status := dashboard.Delivery{
		ID: "d1", Event: "status", Owner: "o", Name: "r", FullName: "o/r",
		CheckCommit: sha, Class: dashboard.EventClassCheck,
	}
	ping := dashboard.Delivery{ID: "d1", Event: "ping", Class: dashboard.EventClassOther}
	// An installation is a GitHub App's. Forgejo has none, whatever the header says.
	installation := dashboard.Delivery{ID: "d1", Event: "installation", Action: "created", Class: dashboard.EventClassOther}

	tests := map[string]struct {
		prefix, event, body string
		want                dashboard.Delivery
	}{
		"closed pull request": {"X-Forgejo-", "pull_request", `{"action":"closed","pull_request":{"number":7},` + repo + `}`, closed},
		"Gitea headers":       {"X-Gitea-", "pull_request", `{"action":"closed","pull_request":{"number":7},` + repo + `}`, closed},
		"release":             {"X-Forgejo-", "release", `{"action":"published","release":{},` + repo + `}`, released},
		"status":              {"X-Forgejo-", "status", `{"sha":"` + sha + `",` + repo + `}`, status},
		"ping":                {"X-Forgejo-", "ping", `{"zen":"hello"}`, ping},
		"no installations":    {"X-Forgejo-", "installation", `{"action":"created","installation":{"id":42}}`, installation},
	}
	for name, tt := range tests {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			h := http.Header{}
			h.Set(tt.prefix+"Delivery", "d1")
			h.Set(tt.prefix+"Event", tt.event)

			assert.Equal(t, tt.want, forgejo.ReadDelivery(h, []byte(tt.body)))
		})
	}
}
