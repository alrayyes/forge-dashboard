package api_test

import (
	"context"
	"errors"
	"io"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/getkin/kin-openapi/openapi3"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// cancelRefusalSource is refusalSource that can also turn auto-merge off, the
// shape GitHub's client has.
type cancelRefusalSource struct{ *refusalSource }

func (f cancelRefusalSource) DisableAutoMerge(_ context.Context, _, _ string, _ int) error {
	return f.err
}

// Every refusal a forge can send comes back as a status the spec lists for the
// operation, with a body its schema accepts. The kinds are the ones
// clientErrorStatus maps: no handler writes a 422, because a forge's 422 is
// classified as a conflict and answered 409.
func TestContract_PullRequestActionRefusalsAreDocumented(t *testing.T) {
	t.Parallel()

	endpoints := []actionEndpoint{
		endpointFor("close"),
		endpointFor("update-branch"),
		endpointFor("auto-merge"),
		{"auto-merge-cancel", "/api/v1/pull-requests/auto-merge/cancel", nil},
		endpointFor("dependabot-action"),
		endpointFor("renovate-rebase"),
	}
	refusals := map[string]error{
		"permission":  mergeRefusal(dashboard.ForgeErrorUnauthorized, "github: PUT x: Resource not accessible"),
		"not-found":   mergeRefusal(dashboard.ForgeErrorNotFound, "github: PUT x: Not Found"),
		"conflict":    mergeRefusal(dashboard.ForgeErrorConflict, "github: PUT x: merge conflict"),
		"unclassed":   mergeRefusal(dashboard.ForgeErrorUnknown, "github: PUT x: 422 Validation Failed"),
		"rate-limit":  &dashboard.ClientError{Kind: dashboard.ForgeErrorRateLimited, Err: errors.New("github: PUT x: rate limit exceeded")},
		"unreachable": mergeRefusal(dashboard.ForgeErrorUnreachable, "github: PUT x: timeout"),
	}

	for _, ep := range endpoints {
		for name, refusal := range refusals {
			t.Run(ep.name+"/"+name, func(t *testing.T) {
				t.Parallel()

				base := &refusalSource{forge: dashboard.ForgeGitHub, err: refusal}
				srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, cancelRefusalSource{base})

				req, got := postRecorded(t, srvURL, cookie, ep)

				validateAgainstSpec(t, req, got)
			})
		}
	}
}

func postRecorded(t *testing.T, srvURL string, cookie *http.Cookie, ep actionEndpoint) (*http.Request, recorded) {
	t.Helper()

	extra := ""
	if action, ok := ep.body["action"].(string); ok {
		extra = `,"action":"` + action + `"`
	}
	req, err := http.NewRequest(http.MethodPost, srvURL+ep.path, strings.NewReader(`{"forge":"github","fullName":"alrayyes/a","number":1`+extra+`}`))
	require.NoError(t, err)
	req.AddCookie(cookie)
	req.Header.Set("Content-Type", "application/json")
	resp, err := testClient(t).Do(req)
	require.NoError(t, err)
	defer func() { _ = resp.Body.Close() }()
	body, err := io.ReadAll(resp.Body)
	require.NoError(t, err)

	return req, recorded{status: resp.StatusCode, header: resp.Header, body: body}
}

// The error statuses each pull request action's handlers can write, and where.
// A status the spec lacks fails here, and so does one no handler writes.
//
//   - 400: decodeActionBody, validateActionTarget, forgeSource and
//     capabilityOf (pull_request_action.go).
//   - 401: the session middleware.
//   - 403, 404, 429, 502: writeActionRefusal through clientErrorStatus
//     (action_error.go, repo_name.go).
//   - 409: refuseIfNotAllowed, or writeActionRefusal on a conflict or a
//     merged or closed pull request.
//   - 500: lookupForgeSource when the settings can't be read, or a settings
//     write failing.
func TestContract_PullRequestActionStatusesMatchTheHandlers(t *testing.T) {
	t.Parallel()

	refusing := []string{"400", "401", "403", "404", "409", "429", "500", "502"}
	local := []string{"400", "401", "500"}
	cases := map[string][]string{
		"/api/v1/pull-requests/merge":                  refusing,
		"/api/v1/pull-requests/auto-merge":             refusing,
		"/api/v1/pull-requests/auto-merge/cancel":      refusing,
		"/api/v1/pull-requests/close":                  refusing,
		"/api/v1/pull-requests/reopen":                 refusing,
		"/api/v1/pull-requests/rerun-checks":           refusing,
		"/api/v1/pull-requests/update-branch":          refusing,
		"/api/v1/pull-requests/dependabot-action":      refusing,
		"/api/v1/pull-requests/renovate-rebase":        refusing,
		"/api/v1/pull-requests/renovate-rebase/cancel": refusing,
		"/api/v1/pull-requests/hide":                   local,
		"/api/v1/pull-requests/unhide":                 local,
		"/api/v1/pull-requests/auto-update":            {"400", "401", "404", "500"},
		"/api/v1/repos/auto-update-branch/enable":      local,
		"/api/v1/repos/auto-update-branch/disable":     local,
		"/api/v1/repos/rebase-bots/enable":             local,
		"/api/v1/repos/rebase-bots/disable":            local,
	}

	doc, err := openapi3.NewLoader().LoadFromFile("../../api/openapi.yaml")
	require.NoError(t, err)

	for path, want := range cases {
		t.Run(path, func(t *testing.T) {
			t.Parallel()

			var got []string
			for status := range doc.Paths.Find(path).Post.Responses.Map() {
				if code, _ := strconv.Atoi(status); code >= 400 {
					got = append(got, status)
				}
			}
			slices.Sort(got)

			assert.Equal(t, want, got)
		})
	}
}
