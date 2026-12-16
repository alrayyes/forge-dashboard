package api_test

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"testing"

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

func TestContract_ReferenceStatesRefusalsMatchTheSpec(t *testing.T) {
	t.Parallel()

	srvURL, cookie := closedIssuesServer(t, nil)
	var tooMany bytes.Buffer
	tooMany.WriteString(`{"items":[`)
	for i := 1; i <= 201; i++ {
		if i > 1 {
			tooMany.WriteString(",")
		}
		tooMany.WriteString(`{"forge":"github","repo":"o/r","number":1}`)
	}
	tooMany.WriteString(`]}`)

	for name, body := range map[string]string{"not json": `nope`, "over the limit": tooMany.String()} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			req, got := postReferences(t, srvURL, cookie, body)

			require.Equal(t, http.StatusBadRequest, got.status, string(got.body))
			validateAgainstSpec(t, req, got)
		})
	}
}

func TestReferenceStates_AnswerInTheOrderAskedAndNeverReadAForge(t *testing.T) {
	t.Parallel()

	srvURL, cookie := closedIssuesServer(t, ledgerWithOneClose(dashboard.ForgeGitHub, dashboard.CloseCompleted))

	// The test board follows no repository, so even a ledger entry is unknown:
	// nothing here can be used to probe a repository the app doesn't follow.
	_, got := postReferences(t, srvURL, cookie,
		`{"items":[{"forge":"github","repo":"x/y","number":9},{"forge":"github","repo":"alrayyes/a","number":4}]}`)

	require.Equal(t, http.StatusOK, got.status, string(got.body))
	var reply struct {
		Items []struct {
			Repo   string
			Number int
			State  string
		}
	}
	require.NoError(t, json.Unmarshal(got.body, &reply))
	require.Len(t, reply.Items, 2)
	assert.Equal(t, 9, reply.Items[0].Number)
	assert.Equal(t, "unknown", reply.Items[0].State)
	assert.Equal(t, 4, reply.Items[1].Number)
}
