package api_test

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// postReferences asks POST /api/v1/references/states and reads the answer.
func postReferences(t *testing.T, srvURL string, cookie *http.Cookie, body string) (*http.Request, recorded) {
	t.Helper()

	req, err := http.NewRequest(http.MethodPost, srvURL+"/api/v1/references/states", strings.NewReader(body))
	require.NoError(t, err)
	req.Header.Set("Content-Type", "application/json")
	req.AddCookie(cookie)
	resp, err := testClient(t).Do(req)
	require.NoError(t, err)
	defer func() { _ = resp.Body.Close() }()
	raw, err := io.ReadAll(resp.Body)
	require.NoError(t, err)

	return req, recorded{status: resp.StatusCode, header: resp.Header, body: raw}
}

func TestContract_ReferenceStatesMatchTheSpec(t *testing.T) {
	t.Parallel()

	srvURL, cookie := closedIssuesServer(t, ledgerWithOneClose(dashboard.ForgeGitHub, dashboard.CloseCompleted))

	req, got := postReferences(t, srvURL, cookie,
		`{"items":[{"forge":"github","repo":"alrayyes/a","number":4},{"forge":"github","repo":"x/y","number":9}]}`)

	require.Equal(t, http.StatusOK, got.status, string(got.body))
	validateAgainstSpec(t, req, got)
}

// referenceItems builds a request body of n identical items.
func referenceItems(n int) string {
	var b bytes.Buffer
	b.WriteString(`{"items":[`)
	for i := range n {
		if i > 0 {
			b.WriteString(",")
		}
		b.WriteString(`{"forge":"github","repo":"o/r","number":1}`)
	}
	b.WriteString(`]}`)

	return b.String()
}

func TestContract_ReferenceStatesRefusalsMatchTheSpec(t *testing.T) {
	t.Parallel()

	srvURL, cookie := closedIssuesServer(t, nil)
	bodies := map[string]string{
		"not json":         `nope`,
		"over the limit":   referenceItems(201),
		"number zero":      `{"items":[{"forge":"github","repo":"o/r","number":0}]}`,
		"number too large": `{"items":[{"forge":"github","repo":"o/r","number":2147483648}]}`,
		"unknown forge":    `{"items":[{"forge":"gitlab","repo":"o/r","number":1}]}`,
		"empty repo":       `{"items":[{"forge":"github","repo":"","number":1}]}`,
		"repo too long":    `{"items":[{"forge":"github","repo":"` + strings.Repeat("a", 201) + `","number":1}]}`,
	}

	for name, body := range bodies {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			req, got := postReferences(t, srvURL, cookie, body)

			require.Equal(t, http.StatusBadRequest, got.status, string(got.body))
			validateAgainstSpec(t, req, got)
		})
	}
}

func TestReferenceStates_AskingForNothingAnswersNothing(t *testing.T) {
	t.Parallel()

	srvURL, cookie := closedIssuesServer(t, nil)

	_, got := postReferences(t, srvURL, cookie, `{"items":[]}`)

	require.Equal(t, http.StatusOK, got.status, string(got.body))
	assert.JSONEq(t, `{"items":[]}`, string(got.body))
}

func TestReferenceStates_TwoHundredItemsAreAnswered(t *testing.T) {
	t.Parallel()

	srvURL, cookie := closedIssuesServer(t, nil)

	_, got := postReferences(t, srvURL, cookie, referenceItems(200))

	assert.Equal(t, http.StatusOK, got.status, string(got.body))
}

// followedRepoServer follows alrayyes/a on GitHub and keeps issue 4 of it in
// the closed ledger. The source also counts what the board reads from the
// forge, so a test can see that a request read nothing.
func followedRepoServer(t *testing.T) (string, *http.Cookie, *fakeMilestoneSource) {
	t.Helper()

	src := &fakeMilestoneSource{
		forge: dashboard.ForgeGitHub,
		repos: []dashboard.Repo{{Forge: dashboard.ForgeGitHub, FullName: "alrayyes/a", URL: "https://github.com/alrayyes/a"}},
	}
	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, src,
		func(d *api.Deps) {
			d.ClosedIssues = ledgerWithOneClose(dashboard.ForgeGitHub, dashboard.CloseCompleted)
		})
	require.Eventually(t, func() bool {
		repos, _ := fetchDashboardWith(t, srvURL, cookie, "")["repos"].([]any)

		return len(repos) == 1
	}, pollBudget, 10*time.Millisecond)

	return srvURL, cookie, src
}

func referenceStateOf(t *testing.T, body []byte, i int) string {
	t.Helper()

	var reply struct {
		Items []struct {
			Number int    `json:"number"`
			State  string `json:"state"`
		} `json:"items"`
	}
	require.NoError(t, json.Unmarshal(body, &reply))
	require.Greater(t, len(reply.Items), i)

	return reply.Items[i].State + "#" + strconv.Itoa(reply.Items[i].Number)
}

func TestReferenceStates_ALedgerEntryOfAFollowedRepoIsClosed(t *testing.T) {
	t.Parallel()

	srvURL, cookie, _ := followedRepoServer(t)

	_, got := postReferences(t, srvURL, cookie, `{"items":[{"forge":"github","repo":"alrayyes/a","number":4}]}`)

	assert.Equal(t, "closed#4", referenceStateOf(t, got.body, 0))
}

func TestReferenceStates_ALedgerEntryOfAnUnfollowedRepoIsUnknown(t *testing.T) {
	t.Parallel()

	// This board follows no repository, so nothing can probe one it doesn't.
	srvURL, cookie := closedIssuesServer(t, ledgerWithOneClose(dashboard.ForgeGitHub, dashboard.CloseCompleted))

	_, got := postReferences(t, srvURL, cookie, `{"items":[{"forge":"github","repo":"alrayyes/a","number":4}]}`)

	assert.Equal(t, "unknown#4", referenceStateOf(t, got.body, 0))
}

func TestReferenceStates_AnswerInTheOrderAsked(t *testing.T) {
	t.Parallel()

	srvURL, cookie, _ := followedRepoServer(t)

	_, got := postReferences(t, srvURL, cookie,
		`{"items":[{"forge":"github","repo":"x/y","number":9},{"forge":"github","repo":"alrayyes/a","number":4}]}`)

	assert.Equal(t, "unknown#9", referenceStateOf(t, got.body, 0))
	assert.Equal(t, "closed#4", referenceStateOf(t, got.body, 1))
}

func TestReferenceStates_NoRequestReachesTheMilestoneReader(t *testing.T) {
	t.Parallel()

	srvURL, cookie, src := followedRepoServer(t)

	_, got := postReferences(t, srvURL, cookie, `{"items":[{"forge":"github","repo":"alrayyes/a","number":4}]}`)

	require.Equal(t, http.StatusOK, got.status, string(got.body))
	assert.Zero(t, src.reads)
}
