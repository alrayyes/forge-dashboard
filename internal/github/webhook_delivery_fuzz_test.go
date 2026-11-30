package github_test

import (
	"net/http"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/require"
)

// A webhook delivery's event name and body come straight off the network, so
// reading them must never panic and must hold its own promises whatever it is
// handed (#892).
// testdata/fuzz holds more seeds. Run one for longer with
// go test -fuzz=FuzzReadDelivery ./internal/github.
func FuzzReadDelivery(f *testing.F) {
	for _, seed := range []struct{ event, body string }{
		{"push", `{"repository":{"name":"a","full_name":"alrayyes/a","owner":{"login":"alrayyes"}}}`},
		{"ping", `{"zen":"Keep it logically awesome.","hook_id":1}`},
		{"push", `{"repository":null}`},
		{"push", `{"repository":{"owner":{"login":""},"name":"","full_name":""}}`},
		{"push", `{"repository":{"name":"a","full_name":"x/a","owner":{"login":"x"}}} trailing`},
		{"pull_request", `{"action":"closed","pull_request":{"number":7}}`},
		{"check_run", `{"check_run":{"head_sha":"aaaaaaa000000000000000000000000000000000"}}`},
		{"status", `{"sha":"aaaaaaa000000000000000000000000000000000"}`},
		{"installation", `{"action":"created","installation":{"id":42}}`},
		{"installation_repositories", `{"action":"added","installation":{"id":42}}`},
		{"push", `[]`},
		{"check_run", `null`},
		{"", ``},
	} {
		f.Add(seed.event, []byte(seed.body))
	}

	f.Fuzz(func(t *testing.T, event string, body []byte) {
		h := http.Header{}
		h.Set("X-GitHub-Event", event)
		d := github.ReadDelivery(h, body)

		if d.FullName == "" {
			require.Empty(t, d.Owner+d.Name, "a refused payload names no repository")
		} else {
			require.NotEmpty(t, d.Owner)
			require.NotEmpty(t, d.Name)
		}
		if d.PullRequest == 0 {
			require.False(t, d.Closed || d.Reopened, "only a pull request closes or reopens")
		}
		require.Equal(t, d.CheckCommit != "", d.Class == dashboard.EventClassCheck, "a check delivery names its commit")

		// Reading is deterministic.
		require.Equal(t, d, github.ReadDelivery(h, body))
	})
}
