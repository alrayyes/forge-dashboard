package api_test

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"golang.org/x/oauth2"
)

// fakeNoticeSource follows o/r and lists the notices scripted for it.
type fakeNoticeSource struct {
	fakeSecretSource

	notices []dashboard.ForgeNotice
	err     error
	partial bool
	reads   atomic.Int32
}

func (f *fakeNoticeSource) ReadNotifications(_ context.Context, follows func(string, bool) bool) (dashboard.NoticeList, error) {
	f.reads.Add(1)
	out := []dashboard.ForgeNotice{}
	for _, n := range f.notices {
		if follows(n.Repo, n.IsPullRequest) {
			out = append(out, n)
		}
	}

	return dashboard.NoticeList{Notices: out, Partial: f.partial}, f.err
}

func notice(repo string, number int) dashboard.ForgeNotice {
	return dashboard.ForgeNotice{
		Forge: dashboard.ForgeForgejo, Repo: repo, Number: number, Title: "A title", URL: "https://git.example/o/r/issues/1",
		Kind: dashboard.NoticeMention, At: time.Date(2026, 12, 20, 9, 0, 0, 0, time.UTC), HideID: "event-7",
	}
}

func newNoticeServer(t *testing.T, src *fakeNoticeSource, granted bool) (string, *http.Cookie) {
	t.Helper()

	src.forge = dashboard.ForgeForgejo
	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeForgejo, src)
	if granted {
		store, ok := testSettingsStores.Load(srvURL)
		require.True(t, ok)
		require.NoError(t, store.(*settings.Store).SaveForgejoLink(t.Context(), settings.ForgejoLink{
			Instance: "https://git.example", Account: "alice", AccountID: 1, ClientID: "client-id",
			Notifications: true, Token: &oauth2.Token{AccessToken: "a", RefreshToken: "r"},
		}))
	}

	return srvURL, cookie
}

type noticeList struct {
	Forgejo       string                  `json:"forgejo"`
	Notifications []dashboard.ForgeNotice `json:"notifications"`
}

func getNotices(t *testing.T, srvURL string, cookie *http.Cookie) (int, noticeList) {
	t.Helper()

	status, caching, body := doMirrors(t, http.MethodGet, srvURL, "/api/v1/forge-notifications", cookie, "", "")

	var got noticeList
	if status == http.StatusOK {
		assert.Equal(t, "no-store", caching)
		require.NoError(t, json.Unmarshal([]byte(body), &got))
	}

	return status, got
}

func TestForgeNotifications_OffMakesNoForgeCall(t *testing.T) {
	t.Parallel()

	src := &fakeNoticeSource{notices: []dashboard.ForgeNotice{notice("o/r", 1)}}
	srvURL, cookie := newNoticeServer(t, src, false)

	status, got := getNotices(t, srvURL, cookie)

	require.Equal(t, http.StatusOK, status)
	assert.Equal(t, noticeList{Forgejo: "off", Notifications: []dashboard.ForgeNotice{}}, got)
	assert.Zero(t, src.reads.Load())
}

func TestForgeNotifications_ListsTheFollowedOnesAndKeepsThemForAWhile(t *testing.T) {
	t.Parallel()

	src := &fakeNoticeSource{notices: []dashboard.ForgeNotice{notice("o/r", 1), notice("o/other", 2)}}
	srvURL, cookie := newNoticeServer(t, src, true)

	_, got := getNotices(t, srvURL, cookie)
	_, again := getNotices(t, srvURL, cookie)

	assert.Equal(t, "on", got.Forgejo)
	require.Len(t, got.Notifications, 1)
	assert.Equal(t, notice("o/r", 1), got.Notifications[0])
	assert.Equal(t, got, again)
	assert.Equal(t, int32(1), src.reads.Load())
}

func TestForgeNotifications_ARefusalIsUnavailableNotAnError(t *testing.T) {
	t.Parallel()

	src := &fakeNoticeSource{err: dashboard.ErrNotificationsUnavailable}
	srvURL, cookie := newNoticeServer(t, src, true)

	status, got := getNotices(t, srvURL, cookie)
	getNotices(t, srvURL, cookie)

	require.Equal(t, http.StatusOK, status)
	assert.Equal(t, "unavailable", got.Forgejo)
	assert.Empty(t, got.Notifications)
	assert.Equal(t, int32(1), src.reads.Load())
}

func TestForgeNotifications_AFailedReadIsAnErrorAndIsNotKept(t *testing.T) {
	t.Parallel()

	src := &fakeNoticeSource{err: &dashboard.ClientError{Kind: dashboard.ForgeErrorRateLimited}}
	srvURL, cookie := newNoticeServer(t, src, true)

	status, _ := getNotices(t, srvURL, cookie)
	getNotices(t, srvURL, cookie)

	assert.Equal(t, http.StatusTooManyRequests, status)
	assert.Equal(t, int32(2), src.reads.Load())
}

func TestForgeNotifications_AHiddenOneIsMarked(t *testing.T) {
	t.Parallel()

	src := &fakeNoticeSource{notices: []dashboard.ForgeNotice{notice("o/r", 1)}}
	srvURL, cookie := newNoticeServer(t, src, true)

	body := `{"items":[{"kind":"notification","forge":"forgejo","fullName":"o/r","id":"event-7"}]}`
	status, _, _ := doMirrors(t, http.MethodPost, srvURL, "/api/v1/needs-you/hide", cookie, "", body)
	require.Equal(t, http.StatusNoContent, status)

	_, got := getNotices(t, srvURL, cookie)

	require.Len(t, got.Notifications, 1)
	assert.True(t, got.Notifications[0].Hidden)
}

func TestForgeNotifications_AnAPITokenReadsThemOverRESTAndMCP(t *testing.T) {
	t.Parallel()

	src := &fakeNoticeSource{notices: []dashboard.ForgeNotice{notice("o/r", 1)}}
	srvURL, cookie := newNoticeServer(t, src, true)
	token := createAPIToken(t, srvURL, cookie)

	req, err := http.NewRequest(http.MethodGet, srvURL+"/api/v1/forge-notifications", strings.NewReader(""))
	require.NoError(t, err)
	req.Header.Set("Authorization", "Bearer "+token)
	resp, err := testClient(t).Do(req)
	require.NoError(t, err)
	defer func() { _ = resp.Body.Close() }()
	rest, err := io.ReadAll(resp.Body)
	require.NoError(t, err)
	require.Equal(t, http.StatusOK, resp.StatusCode)

	result, err := connectMCP(t, srvURL, token).CallTool(t.Context(), &mcp.CallToolParams{Name: "list_forge_notifications"})
	require.NoError(t, err)
	require.False(t, result.IsError)
	viaMCP, err := json.Marshal(plainStructured(t, result))
	require.NoError(t, err)

	assert.JSONEq(t, string(rest), string(viaMCP))
}

// hideNotice hides the notice of o/r and returns the store.
func hideNotice(t *testing.T, srvURL string, cookie *http.Cookie) *settings.Store {
	t.Helper()

	body := `{"items":[{"kind":"notification","forge":"forgejo","fullName":"o/r","id":"event-7"}]}`
	status, _, _ := doMirrors(t, http.MethodPost, srvURL, "/api/v1/needs-you/hide", cookie, "", body)
	require.Equal(t, http.StatusNoContent, status)
	store, ok := testSettingsStores.Load(srvURL)
	require.True(t, ok)

	return store.(*settings.Store)
}

func hidden(t *testing.T, store *settings.Store) int {
	t.Helper()

	hides, err := store.HiddenNeedsYou(t.Context(), time.Now())
	require.NoError(t, err)

	return len(hides)
}

func TestForgeNotifications_AHideIsForgottenOnceTheItemIsGone(t *testing.T) {
	t.Parallel()

	srvURL, cookie := newNoticeServer(t, &fakeNoticeSource{}, true)
	store := hideNotice(t, srvURL, cookie)

	getNotices(t, srvURL, cookie)

	assert.Zero(t, hidden(t, store))
}

func TestForgeNotifications_APartialListForgetsNoHide(t *testing.T) {
	t.Parallel()

	srvURL, cookie := newNoticeServer(t, &fakeNoticeSource{partial: true}, true)
	store := hideNotice(t, srvURL, cookie)

	getNotices(t, srvURL, cookie)

	assert.Equal(t, 1, hidden(t, store))
}

func TestForgeNotifications_ARepositoryIgnoredForOneKindForgetsNoHide(t *testing.T) {
	t.Parallel()

	for _, scope := range []string{"prs", "issues"} {
		t.Run(scope, func(t *testing.T) {
			t.Parallel()

			pull := notice("o/r", 1)
			pull.IsPullRequest = scope == "prs"
			srvURL, cookie := newNoticeServer(t, &fakeNoticeSource{notices: []dashboard.ForgeNotice{pull}}, true)
			store := hideNotice(t, srvURL, cookie)
			require.NoError(t, store.IgnoreRepo(t.Context(), "forgejo", "o/r", scope == "prs", scope == "issues"))

			getNotices(t, srvURL, cookie)

			assert.Equal(t, 1, hidden(t, store))
		})
	}
}
