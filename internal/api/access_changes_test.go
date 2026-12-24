package api_test

import (
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const accessRepoBody = `"repository":{"name":"portal","full_name":"demo-lab/portal","default_branch":"main","owner":{"login":"demo-lab"}}`

func newAccessServer(t *testing.T) (srvURL string, cookie *http.Cookie, deliver func(event, body string)) {
	t.Helper()
	srvURL, cookie = newTestServerWithForgeSource(t, dashboard.ForgeGitHub, &fakeSourceWithoutCloseSupport{forge: dashboard.ForgeGitHub})
	token, secret := webhookCredentials(t, srvURL, cookie)

	return srvURL, cookie, func(event, body string) {
		t.Helper()
		req, err := http.NewRequest(http.MethodPost, srvURL+"/api/webhooks/github/"+token, strings.NewReader(body))
		require.NoError(t, err)
		req.Header.Set("X-GitHub-Event", event)
		req.Header.Set("X-Hub-Signature-256", "sha256="+hexHMAC([]byte(body), secret))
		resp, err := testClient(t).Do(req)
		require.NoError(t, err)
		_ = resp.Body.Close()
		require.Equal(t, http.StatusNoContent, resp.StatusCode)
	}
}

func accessCall(t *testing.T, method, url string, cookie *http.Cookie, token string) (int, string, string) {
	t.Helper()
	req, err := http.NewRequest(method, url, nil)
	require.NoError(t, err)
	if cookie != nil {
		req.AddCookie(cookie)
	}
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	resp, err := testClient(t).Do(req)
	require.NoError(t, err)
	defer func() { _ = resp.Body.Close() }()
	body, err := io.ReadAll(resp.Body)
	require.NoError(t, err)

	return resp.StatusCode, resp.Header.Get("Cache-Control"), string(body)
}

type accessList struct {
	Changes []dashboard.AccessChange `json:"changes"`
}

func listAccess(t *testing.T, srvURL string, cookie *http.Cookie) accessList {
	t.Helper()
	status, caching, body := accessCall(t, http.MethodGet, srvURL+"/api/v1/access-changes", cookie, "")
	require.Equal(t, http.StatusOK, status)
	assert.Equal(t, "no-store", caching)
	var got accessList
	require.NoError(t, json.Unmarshal([]byte(body), &got))

	return got
}

func TestAccessChanges_ADeployKeyDeliveredIsListedWithItsTitleAndNothingOfTheKey(t *testing.T) {
	t.Parallel()
	srvURL, cookie, deliver := newAccessServer(t)

	deliver("deploy_key", `{"action":"created","key":{"id":7,"title":"build-server","read_only":false,"key":"ssh-ed25519 SECRETMATERIAL"},`+accessRepoBody+`}`)

	got := listAccess(t, srvURL, cookie)
	require.Len(t, got.Changes, 1)
	assert.Equal(t, dashboard.AccessDeployKey, got.Changes[0].Kind)
	assert.Equal(t, "build-server", got.Changes[0].Subject)
	assert.True(t, got.Changes[0].CanWrite)
	assert.False(t, got.Changes[0].At.IsZero())
	_, _, raw := accessCall(t, http.MethodGet, srvURL+"/api/v1/access-changes", cookie, "")
	assert.NotContains(t, raw, "SECRETMATERIAL")
}

func TestAccessChanges_ListedPublicThenKeyThenCollaborator(t *testing.T) {
	t.Parallel()
	srvURL, cookie, deliver := newAccessServer(t)

	deliver("member", `{"action":"added","member":{"login":"demo-friend"},`+accessRepoBody+`}`)
	deliver("deploy_key", `{"action":"created","key":{"id":7,"title":"k","read_only":true},`+accessRepoBody+`}`)
	deliver("repository", `{"action":"publicized",`+accessRepoBody+`}`)

	var kinds []dashboard.AccessChangeKind
	for _, c := range listAccess(t, srvURL, cookie).Changes {
		kinds = append(kinds, c.Kind)
	}
	assert.Equal(t, []dashboard.AccessChangeKind{dashboard.AccessPublic, dashboard.AccessDeployKey, dashboard.AccessCollaborator}, kinds)
}

func TestAccessChanges_DismissedStaysGoneAfterARedeliveryAndUndoBringsItBack(t *testing.T) {
	t.Parallel()
	srvURL, cookie, deliver := newAccessServer(t)
	body := `{"action":"added","member":{"login":"demo-friend"},` + accessRepoBody + `}`
	deliver("member", body)
	id := listAccess(t, srvURL, cookie).Changes[0].ID

	status, _, _ := accessCall(t, http.MethodPost, srvURL+"/api/v1/access-changes/"+id+"/dismiss", cookie, "")
	require.Equal(t, http.StatusNoContent, status)
	deliver("member", body)
	dismissed := listAccess(t, srvURL, cookie).Changes
	require.Len(t, dismissed, 1)
	assert.True(t, dismissed[0].Hidden)

	status, _, _ = accessCall(t, http.MethodPost, srvURL+"/api/v1/access-changes/"+id+"/restore", cookie, "")
	require.Equal(t, http.StatusNoContent, status)
	assert.Len(t, listAccess(t, srvURL, cookie).Changes, 1)
}

func TestAccessChanges_ARemovedCollaboratorLeavesTheList(t *testing.T) {
	t.Parallel()
	srvURL, cookie, deliver := newAccessServer(t)
	deliver("member", `{"action":"added","member":{"login":"demo-friend"},`+accessRepoBody+`}`)

	deliver("member", `{"action":"removed","member":{"login":"demo-friend"},`+accessRepoBody+`}`)

	assert.Empty(t, listAccess(t, srvURL, cookie).Changes)
}

func TestAccessChanges_DismissingAnUnknownOneIsNotFound(t *testing.T) {
	t.Parallel()
	srvURL, cookie, _ := newAccessServer(t)

	status, _, _ := accessCall(t, http.MethodPost, srvURL+"/api/v1/access-changes/nope/dismiss", cookie, "")

	assert.Equal(t, http.StatusNotFound, status)
}

func TestAccessChanges_RefuseAnythingButASession(t *testing.T) {
	t.Parallel()
	srvURL, cookie, deliver := newAccessServer(t)
	deliver("member", `{"action":"added","member":{"login":"demo-friend"},`+accessRepoBody+`}`)
	id := listAccess(t, srvURL, cookie).Changes[0].ID
	token := createAPIToken(t, srvURL, cookie)

	for name, tc := range map[string]struct {
		method, path, token string
		want                int
	}{
		"token list":     {http.MethodGet, "/api/v1/access-changes", token, http.StatusForbidden},
		"nobody list":    {http.MethodGet, "/api/v1/access-changes", "", http.StatusUnauthorized},
		"token dismiss":  {http.MethodPost, "/api/v1/access-changes/" + id + "/dismiss", token, http.StatusForbidden},
		"nobody dismiss": {http.MethodPost, "/api/v1/access-changes/" + id + "/dismiss", "", http.StatusUnauthorized},
		"token restore":  {http.MethodPost, "/api/v1/access-changes/" + id + "/restore", token, http.StatusForbidden},
		"nobody restore": {http.MethodPost, "/api/v1/access-changes/" + id + "/restore", "", http.StatusUnauthorized},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			status, _, body := accessCall(t, tc.method, srvURL+tc.path, nil, tc.token)

			assert.Equal(t, tc.want, status)
			assert.NotContains(t, body, "demo-friend")
		})
	}
}

func TestContract_AccessChanges(t *testing.T) {
	t.Parallel()
	srvURL, cookie, deliver := newAccessServer(t)
	deliver("deploy_key", `{"action":"created","key":{"id":7,"title":"build-server","read_only":false},`+accessRepoBody+`}`)
	id := listAccess(t, srvURL, cookie).Changes[0].ID

	req, got := record(t, http.MethodGet, srvURL+"/api/v1/access-changes", cookie)
	validateAgainstSpec(t, req, got)
	req, got = record(t, http.MethodPost, srvURL+"/api/v1/access-changes/"+id+"/dismiss", cookie)
	validateAgainstSpec(t, req, got)
	req, got = record(t, http.MethodPost, srvURL+"/api/v1/access-changes/"+id+"/restore", cookie)
	validateAgainstSpec(t, req, got)
}
