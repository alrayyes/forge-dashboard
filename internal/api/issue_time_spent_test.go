package api_test

import (
	"encoding/json"
	"net/http"
	"net/url"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/getkin/kin-openapi/openapi3"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// The time logged on an issue goes out as whole seconds, and is left out where
// there is none to show (#8766).
func TestContract_IssueDetailsTimeSpent(t *testing.T) {
	t.Parallel()

	doc, err := openapi3.NewLoader().LoadFromFile("../../api/openapi.yaml")
	require.NoError(t, err)
	require.Contains(t, doc.Components.Schemas["IssueDetails"].Value.Properties, "timeSpentSeconds")

	for _, seconds := range []int64{0, 5400} {
		details := sampleIssueDetails()
		details.TimeSpentSeconds = seconds
		source := &fakeIssueDetailerSource{forge: dashboard.ForgeForgejo, details: details}
		srvURL, sessionCookie := newTestServerWithForgeSource(t, dashboard.ForgeForgejo, source)

		q := url.Values{"forge": {"forgejo"}, "fullName": {"alrayyes/tempus-fugit"}, "number": {"7"}}
		req, got := record(t, http.MethodGet, srvURL+"/api/v1/issues/details?"+q.Encode(), sessionCookie)

		require.Equal(t, http.StatusOK, got.status, string(got.body))
		validateAgainstSpec(t, req, got)
		var body map[string]any
		require.NoError(t, json.Unmarshal(got.body, &body))
		if seconds == 0 {
			assert.NotContains(t, body, "timeSpentSeconds")
		} else {
			assert.EqualValues(t, seconds, body["timeSpentSeconds"])
		}
	}
}
