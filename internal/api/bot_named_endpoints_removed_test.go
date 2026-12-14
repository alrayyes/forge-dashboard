package api_test

import (
	"net/http"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/getkin/kin-openapi/openapi3"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// The bot-named pull request operations were replaced by bot-rebase and
// bot-rebase/cancel (#6865). A client has one way to rebase a bot's pull
// request, and nothing in the spec or the router names a bot.
var removedBotNamedPaths = []string{
	"/api/v1/pull-requests/dependabot-action",
	"/api/v1/pull-requests/renovate-rebase",
	"/api/v1/pull-requests/renovate-rebase/cancel",
}

func TestBotNamedEndpoints_AreNotInTheSpec(t *testing.T) {
	t.Parallel()

	doc, err := openapi3.NewLoader().LoadFromFile("../../api/openapi.yaml")
	require.NoError(t, err)

	for _, path := range removedBotNamedPaths {
		t.Run(path, func(t *testing.T) {
			t.Parallel()

			assert.Nil(t, doc.Paths.Value(path))
		})
	}
}

func TestBotNamedEndpoints_AreNotServed(t *testing.T) {
	t.Parallel()

	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, &refusalSource{forge: dashboard.ForgeGitHub})

	for _, path := range removedBotNamedPaths {
		t.Run(path, func(t *testing.T) {
			t.Parallel()

			_, got := postActionRecorded(t, srvURL, cookie, actionEndpoint{name: path, path: path}, "github")

			assert.Equal(t, http.StatusNotFound, got.status)
		})
	}
}
