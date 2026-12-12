package github_test

import (
	"net/http"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
)

// A milestone delivery names no issue, yet a milestone's kept header and counts
// may no longer hold.
func TestReadDelivery_SaysWhenItemsMayHaveChangedWithoutNamingOne(t *testing.T) {
	t.Parallel()

	const repo = `"repository":{"full_name":"o/r"}`
	for name, tc := range map[string]struct {
		event, body string
		want        bool
	}{
		"a milestone edit": {"milestone", `{"action":"edited","milestone":{"number":3},` + repo + `}`, true},
		"a status":         {"status", `{"sha":"aaaaaaa",` + repo + `}`, false},
		"a check run":      {"check_run", `{"action":"completed","check_run":{"head_sha":"aaaaaaa"},` + repo + `}`, false},
		"a named issue":    {"issues", `{"action":"opened","issue":{"number":1},` + repo + `}`, false},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			d := github.ReadDelivery(http.Header{"X-Github-Event": {tc.event}}, []byte(tc.body))

			assert.Equal(t, tc.want, d.UnnamedItems)
		})
	}
}
