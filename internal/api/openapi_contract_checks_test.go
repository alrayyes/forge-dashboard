package api_test

import (
	"encoding/json"
	"net/http"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/getkin/kin-openapi/openapi3"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// Every pull request says how many of its checks passed, are running, are
// waiting and failed, always as four integers, so a client can draw them
// without a second request.
func TestContract_PullRequestsCarryCheckCounts(t *testing.T) {
	t.Parallel()

	t.Run("the spec requires checks and its counts", func(t *testing.T) {
		t.Parallel()

		doc, err := openapi3.NewLoader().LoadFromFile("../../api/openapi.yaml")
		require.NoError(t, err)
		pr := doc.Components.Schemas["PullRequest"].Value
		require.Contains(t, pr.Required, "checks")
		checks := pr.Properties["checks"].Value

		assert.ElementsMatch(t, []string{"passed", "running", "waiting", "failed", "skipped", "unknown"}, checks.Required)
		for _, name := range []string{"passed", "running", "waiting", "failed", "skipped", "unknown"} {
			assert.True(t, checks.Properties[name].Value.Type.Is("integer"), name)
		}
	})
	t.Run("every pull request in the response has the four counts", func(t *testing.T) {
		t.Parallel()

		srv, cookie := populatedBoard(t)
		req, got := record(t, http.MethodGet, srv.URL+"/api/v1/dashboard?includeDrafts=true", cookie)
		require.Equal(t, http.StatusOK, got.status, string(got.body))
		validateAgainstSpec(t, req, got)

		var body struct {
			PullRequests []map[string]any `json:"pullRequests"`
		}
		require.NoError(t, json.Unmarshal(got.body, &body))
		require.NotEmpty(t, body.PullRequests)
		for _, p := range body.PullRequests {
			checks, ok := p["checks"].(map[string]any)
			require.True(t, ok, "pull request %v has no checks object", p["number"])
			for _, name := range []string{"passed", "running", "waiting", "failed", "skipped", "unknown"} {
				assert.IsType(t, float64(0), checks[name], "pull request %v, %s", p["number"], name)
			}
		}
	})
}

// Every default branch says the same four counts a pull request does, always
// present, so the Branches page draws its pills without a second request.
func TestContract_MainBranchesCarryCheckCounts(t *testing.T) {
	t.Parallel()

	t.Run("the spec requires checks, of the same schema as a pull request", func(t *testing.T) {
		t.Parallel()

		doc, err := openapi3.NewLoader().LoadFromFile("../../api/openapi.yaml")
		require.NoError(t, err)
		branch := doc.Components.Schemas["MainBranch"].Value
		require.Contains(t, branch.Required, "checks")
		assert.Equal(t, "#/components/schemas/CheckCounts", branch.Properties["checks"].Ref)
	})
	t.Run("every branch in the response has the four counts", func(t *testing.T) {
		t.Parallel()

		srv, cookie := populatedBoard(t)
		req, got := record(t, http.MethodGet, srv.URL+"/api/v1/main-branches", cookie)
		require.Equal(t, http.StatusOK, got.status, string(got.body))
		validateAgainstSpec(t, req, got)

		var body struct {
			Branches []map[string]any `json:"branches"`
		}
		require.NoError(t, json.Unmarshal(got.body, &body))
		require.NotEmpty(t, body.Branches)
		for _, b := range body.Branches {
			checks, ok := b["checks"].(map[string]any)
			require.True(t, ok, "branch %v has no checks object", b["fullName"])
			for _, name := range []string{"passed", "running", "waiting", "failed", "skipped", "unknown"} {
				assert.IsType(t, float64(0), checks[name], "branch %v, %s", b["fullName"], name)
			}
		}
	})
}

// Every default branch names its latest published release or says null, always
// present, so the Branches page links it without a lookup of its own.
func TestContract_MainBranchesCarryLatestRelease(t *testing.T) {
	t.Parallel()

	t.Run("the spec requires a nullable latestRelease with a tag and a url", func(t *testing.T) {
		t.Parallel()

		doc, err := openapi3.NewLoader().LoadFromFile("../../api/openapi.yaml")
		require.NoError(t, err)
		row := doc.Components.Schemas["MainBranch"].Value
		require.Contains(t, row.Required, "latestRelease")
		release := doc.Components.Schemas["MainBranchRelease"].Value

		assert.ElementsMatch(t, []string{"tag", "url"}, release.Required)
	})
	t.Run("every row in the response has the key", func(t *testing.T) {
		t.Parallel()

		srv, cookie := populatedBoard(t)
		req, got := record(t, http.MethodGet, srv.URL+"/api/v1/main-branches", cookie)
		require.Equal(t, http.StatusOK, got.status, string(got.body))
		validateAgainstSpec(t, req, got)

		var body struct {
			Branches []map[string]any `json:"branches"`
		}
		require.NoError(t, json.Unmarshal(got.body, &body))
		require.NotEmpty(t, body.Branches)
		var named int
		for _, b := range body.Branches {
			release, ok := b["latestRelease"]
			require.True(t, ok, "%v has no latestRelease key", b["fullName"])
			if release != nil {
				named++
			}
		}
		assert.Equal(t, 1, named, "one fixture row names a release, the rest say null")
	})
}

// A row says what its branch holds beyond the latest release, or leaves the key
// out.
func TestContract_MainBranchUnreleased(t *testing.T) {
	t.Parallel()

	doc, err := openapi3.NewLoader().LoadFromFile("../../api/openapi.yaml")
	require.NoError(t, err)
	row := doc.Components.Schemas["MainBranch"].Value

	t.Run("the property is optional", func(t *testing.T) {
		t.Parallel()

		require.Contains(t, row.Properties, "unreleased")
		assert.NotContains(t, row.Required, "unreleased")
	})

	t.Run("the server's own encoding satisfies the schema", func(t *testing.T) {
		t.Parallel()

		oldest := time.Date(2026, 10, 1, 9, 0, 0, 0, time.UTC)
		for _, value := range []dashboard.MainBranchUnreleased{
			{Commits: 5, OldestCommittedAt: &oldest},
			{Commits: 312},
		} {
			raw, err := json.Marshal(value)
			require.NoError(t, err)
			var decoded any
			require.NoError(t, json.Unmarshal(raw, &decoded))

			require.NoError(t, doc.Components.Schemas["MainBranchUnreleased"].Value.VisitJSON(decoded))
		}
	})
}

// A row says where it is deployed, or leaves the key out.
func TestContract_MainBranchDeployments(t *testing.T) {
	t.Parallel()

	doc, err := openapi3.NewLoader().LoadFromFile("../../api/openapi.yaml")
	require.NoError(t, err)
	row := doc.Components.Schemas["MainBranch"].Value

	t.Run("the property is optional", func(t *testing.T) {
		t.Parallel()

		require.Contains(t, row.Properties, "deployments")
		assert.NotContains(t, row.Required, "deployments")
	})

	t.Run("the server's own encoding satisfies the schema", func(t *testing.T) {
		t.Parallel()

		at := time.Date(2026, 12, 21, 9, 0, 0, 0, time.UTC)
		for _, value := range []dashboard.MainBranchDeployment{
			{Environment: "production", State: dashboard.DeploymentSucceeded, Tag: "v1.0.0", SHA: "d98f3c2", At: &at, URL: "https://example.com/run/1", Behind: 5},
			{Environment: "staging", State: dashboard.DeploymentFailed, SHA: "d98f3c2", Live: &dashboard.MainBranchDeploymentLive{Tag: "v0.9.0", SHA: "1234567"}, Behind: 2, LiveOID: "never sent"},
		} {
			raw, err := json.Marshal(value)
			require.NoError(t, err)
			var decoded any
			require.NoError(t, json.Unmarshal(raw, &decoded))

			require.NoError(t, doc.Components.Schemas["MainBranchDeployment"].Value.VisitJSON(decoded))
			assert.NotContains(t, string(raw), "never sent")
		}
	})

	t.Run("behind is documented, optional and never zero", func(t *testing.T) {
		t.Parallel()

		schema := doc.Components.Schemas["MainBranchDeployment"].Value
		require.Contains(t, schema.Properties, "behind")
		assert.NotContains(t, schema.Required, "behind")
		require.NotNil(t, schema.Properties["behind"].Value.Min)
		assert.InDelta(t, 1, *schema.Properties["behind"].Value.Min, 0)

		raw, err := json.Marshal(dashboard.MainBranchDeployment{Environment: "production", State: dashboard.DeploymentSucceeded, SHA: "d98f3c2"})
		require.NoError(t, err)
		assert.NotContains(t, string(raw), "behind", "zero means on the head or unknown, and is left out")
	})
}

// Every pull request says whether a run waits for approval, as one of three
// words, so a client never works it out from the forge's name.
func TestContract_PullRequestsCarryRunAwaitingApproval(t *testing.T) {
	t.Parallel()

	t.Run("the spec requires it as yes, no or unknown", func(t *testing.T) {
		t.Parallel()

		doc, err := openapi3.NewLoader().LoadFromFile("../../api/openapi.yaml")
		require.NoError(t, err)
		pr := doc.Components.Schemas["PullRequest"].Value
		require.Contains(t, pr.Required, "runAwaitingApproval")
		var words []string
		for _, w := range doc.Components.Schemas["ApprovalWait"].Value.Enum {
			words = append(words, w.(string))
		}
		assert.ElementsMatch(t, []string{"waiting", "not_waiting", "unknown"}, words)
	})
	t.Run("every pull request in the response has it", func(t *testing.T) {
		t.Parallel()

		srv, cookie := populatedBoard(t)
		req, got := record(t, http.MethodGet, srv.URL+"/api/v1/dashboard?includeDrafts=true", cookie)
		require.Equal(t, http.StatusOK, got.status, string(got.body))
		validateAgainstSpec(t, req, got)

		var body struct {
			PullRequests []map[string]any `json:"pullRequests"`
		}
		require.NoError(t, json.Unmarshal(got.body, &body))
		require.NotEmpty(t, body.PullRequests)
		for _, p := range body.PullRequests {
			assert.Contains(t, []any{"waiting", "not_waiting", "unknown"}, p["runAwaitingApproval"], "pull request %v", p["number"])
		}
	})
}
