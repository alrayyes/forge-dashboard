package api_test

import (
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"
)

// What the merge-stack endpoints answer is what the spec describes, for the
// job that starts, the job read back and the refusals.
func TestContract_MergeStackJobs(t *testing.T) {
	t.Parallel()

	const stack = `{"forge":"github","fullName":"alrayyes/a","members":[5,6,7]}`
	post := func(t *testing.T, armed bool) (*http.Request, recorded) {
		t.Helper()
		srv, cookie := stackBoard(t, armed)

		return postBody(t, srv.URL, cookie, stack)
	}

	t.Run("a request that is not a stack", func(t *testing.T) {
		t.Parallel()
		srv, cookie := stackBoard(t, false)
		req, got := postBody(t, srv.URL, cookie, `{"forge":"github","fullName":"alrayyes/a","members":[5]}`)
		require.Equal(t, http.StatusBadRequest, got.status, string(got.body))
		validateAgainstSpec(t, req, got)
	})
	t.Run("a member that is not on the board", func(t *testing.T) {
		t.Parallel()
		srv, cookie := stackBoard(t, false)
		req, got := postBody(t, srv.URL, cookie, `{"forge":"github","fullName":"alrayyes/a","members":[5,6,8]}`)
		require.Equal(t, http.StatusNotFound, got.status, string(got.body))
		validateAgainstSpec(t, req, got)
	})
	t.Run("a stack that already has a live job", func(t *testing.T) {
		t.Parallel()
		srv, cookie := stackBoard(t, false)
		_, first := postBody(t, srv.URL, cookie, stack)
		require.Equal(t, http.StatusAccepted, first.status, string(first.body))
		req, got := postBody(t, srv.URL, cookie, stack)
		require.Equal(t, http.StatusConflict, got.status, string(got.body))
		validateAgainstSpec(t, req, got)
	})

	t.Run("starting a job", func(t *testing.T) {
		t.Parallel()
		req, got := post(t, false)
		require.Equal(t, http.StatusAccepted, got.status, string(got.body))
		validateAgainstSpec(t, req, got)
	})
	t.Run("an armed child is refused", func(t *testing.T) {
		t.Parallel()
		req, got := post(t, true)
		require.Equal(t, http.StatusConflict, got.status, string(got.body))
		validateAgainstSpec(t, req, got)
	})
	t.Run("reading the job back", func(t *testing.T) {
		t.Parallel()
		srv, cookie := stackBoard(t, false)
		_, started := startStack(t, srv, cookie, "[5,6,7]")
		id, _ := started["id"].(string)
		req, got := record(t, http.MethodGet, srv.URL+"/api/v1/merge-stack-jobs/"+id, cookie)
		require.Equal(t, http.StatusOK, got.status, string(got.body))
		validateAgainstSpec(t, req, got)
		require.True(t, json.Valid(got.body))
	})
}

// postBody posts body to the merge-stack endpoint of the server at base.
func postBody(t *testing.T, base string, cookie *http.Cookie, body string) (*http.Request, recorded) {
	t.Helper()
	req, err := http.NewRequest(http.MethodPost, base+"/api/v1/merge-stack-jobs", strings.NewReader(body))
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
