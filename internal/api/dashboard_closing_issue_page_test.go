package api_test

import (
	"strconv"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// A pull request lists the issues it will close, each with the address on
// this dashboard that opens the Issues page with that issue's pop-up open.
func TestDashboard_ClosingIssuesCarryTheAddressThatOpensThem(t *testing.T) {
	t.Parallel()

	srvURL, cookie := linkedServer(t)
	body := fetchDashboardWith(t, srvURL, cookie, "?includeDrafts=true")

	pageURLs := map[string]string{}
	for _, raw := range body["pullRequests"].([]any) {
		pr := raw.(map[string]any)
		closes, ok := pr["closesIssues"].([]any)
		require.True(t, ok, "closesIssues is a list")
		for _, c := range closes {
			entry := c.(map[string]any)
			pageURLs[pr["forge"].(string)+":"+pr["repo"].(string)+"#"+strconv.Itoa(int(pr["number"].(float64)))] = entry["pageUrl"].(string)
		}
	}

	assert.Equal(t, "/issues.html?issue=github/alrayyes/a/1", pageURLs["github:alrayyes/a#20"])
	assert.Equal(t, "/issues.html?issue=forgejo/ryan/hush/3", pageURLs["forgejo:Ryan/Hush#7"],
		"the issue's repo as the closing keyword wrote it, on the pull request's own forge")
}

// A reference whose state wasn't read goes out as unknown: the field is always
// there, and unknown is never folded into open or closed.
func TestDashboard_ClosingIssueWithoutAReadStateIsUnknown(t *testing.T) {
	t.Parallel()

	srvURL, cookie := linkedServer(t)
	body := fetchDashboardWith(t, srvURL, cookie, "?includeDrafts=true")

	states := map[string]bool{}
	for _, raw := range body["pullRequests"].([]any) {
		for _, c := range raw.(map[string]any)["closesIssues"].([]any) {
			state, ok := c.(map[string]any)["state"].(string)
			require.True(t, ok, "every closing issue carries a state")
			states[state] = true
		}
	}

	assert.Equal(t, map[string]bool{"unknown": true}, states)
}

// Referenced and mentioned issues carry a state too, unknown when nothing read
// it, so a client never has to guess what a missing one means.
func TestDashboard_ReferencedAndMentionedIssuesWithoutAReadStateAreUnknown(t *testing.T) {
	t.Parallel()

	srvURL, cookie := linkedServer(t)
	body := fetchDashboardWith(t, srvURL, cookie, "?includeDrafts=true")

	for _, list := range []string{"refsIssues", "mentionsIssues"} {
		t.Run(list, func(t *testing.T) {
			t.Parallel()

			seen := 0
			for _, raw := range body["pullRequests"].([]any) {
				for _, e := range raw.(map[string]any)[list].([]any) {
					seen++
					state, ok := e.(map[string]any)["state"].(string)
					require.True(t, ok, "every entry carries a state")
					assert.Equal(t, "unknown", state)
				}
			}
			assert.NotZero(t, seen, "the fixture has an entry to check")
		})
	}
}
