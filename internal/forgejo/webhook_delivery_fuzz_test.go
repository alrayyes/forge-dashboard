package forgejo_test

import (
	"net/http"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/forgejo"
	"github.com/stretchr/testify/require"
)

// A webhook delivery's event name and body come straight off the network, so
// reading them must never panic and must hold its own promises whatever it is
// handed (#892).
// testdata/fuzz holds more seeds. Run one for longer with
// go test -fuzz=FuzzReadDelivery ./internal/forgejo.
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
		{"action_run_success", `{"action":"success","run":{"repository":{"name":"a","full_name":"x/a","owner":{"login":"x"}}},"prior_status":"running"}`},
		{"push", `[]`},
		{"check_run", `null`},
		{"", ``},
	} {
		f.Add(seed.event, []byte(seed.body))
	}

	f.Fuzz(func(t *testing.T, event string, body []byte) {
		h := http.Header{}
		h.Set("X-Forgejo-Event", event)
		d := forgejo.ReadDelivery(h, body)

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
		require.Nil(t, d.Installation, "Forgejo has no app installations")

		// Reading is deterministic.
		require.Equal(t, d, forgejo.ReadDelivery(h, body))
	})
}
