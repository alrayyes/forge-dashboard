package dashboard_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
)

func TestIsBotAuthor(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct {
		login string
		says  bool
		want  bool
	}{
		"the forge says so":          {login: "helper", says: true, want: true},
		"a REST app login":           {login: "github-actions[bot]", want: true},
		"Dependabot's bare slug":     {login: "dependabot", want: true},
		"Renovate's bare slug":       {login: "renovate", want: true},
		"Renovate's account":         {login: "RenovateBot", want: true},
		"Forgejo's own actions user": {login: "forgejo-actions", want: true},
		"a named Renovate account":   {login: "Deps-Account", want: true},
		"a person":                   {login: "someone", want: false},
		"no author":                  {login: "", want: false},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			assert.Equal(t, tc.want, dashboard.IsBotAuthor(tc.login, tc.says, []string{"deps-account"}))
		})
	}
}
