package api_test

import (
	"bufio"
	"context"
	"io"
	"net/http"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"golang.org/x/oauth2"
)

// closingNoticeSource is a fakeNoticeSource whose items can be merged and
// closed. A read waits for hold, when set.
type closingNoticeSource struct {
	fakeNoticeSource

	reading chan struct{}
	hold    chan struct{}
}

func (s *closingNoticeSource) ReadNotifications(ctx context.Context, follows func(string, bool) bool) (dashboard.NoticeList, error) {
	list, err := s.fakeNoticeSource.ReadNotifications(ctx, follows)
	if s.hold != nil {
		s.reading <- struct{}{}
		<-s.hold
	}

	return list, err
}

func (s *closingNoticeSource) MergePullRequest(context.Context, string, string, int, string) error {
	return nil
}

func (s *closingNoticeSource) ClosePullRequest(context.Context, string, string, int) error {
	return nil
}

func (s *closingNoticeSource) CloseIssue(context.Context, string, string, int, dashboard.IssueCloseReason) error {
	return nil
}

func assignedNotice(number int, pull bool) dashboard.ForgeNotice {
	n := notice("o/r", number)
	n.Kind, n.Kinds = dashboard.NoticeAssigned, []dashboard.NoticeKind{dashboard.NoticeAssigned}
	n.IsPullRequest = pull
	n.HideID = "assigned-" + strconv.Itoa(number)

	return n
}

func newClosingNoticeServer(t *testing.T, src *closingNoticeSource) (string, *http.Cookie) {
	t.Helper()

	src.forge = dashboard.ForgeForgejo
	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeForgejo, src)
	store, ok := testSettingsStores.Load(srvURL)
	require.True(t, ok)
	require.NoError(t, store.(*settings.Store).SaveForgejoLink(t.Context(), settings.ForgejoLink{
		Instance: "https://git.example", Account: "alice", AccountID: 1, ClientID: "client-id",
		Notifications: true, Token: &oauth2.Token{AccessToken: "a", RefreshToken: "r"},
	}))

	return srvURL, cookie
}

func listedNumbers(t *testing.T, srvURL string, cookie *http.Cookie) []int {
	t.Helper()

	status, got := getNotices(t, srvURL, cookie)
	require.Equal(t, http.StatusOK, status)
	numbers := []int{}
	for _, n := range got.Notifications {
		numbers = append(numbers, n.Number)
	}

	return numbers
}

func closeFromHere(t *testing.T, srvURL string, cookie *http.Cookie, path string) {
	t.Helper()

	status, _, body := doMirrors(t, http.MethodPost, srvURL, path, cookie, "", `{"forge":"forgejo","fullName":"o/r","number":1}`)
	require.Less(t, status, http.StatusMultipleChoices, body)
}

func forgejoClosedDelivery(t *testing.T, srvURL, event, subject string) {
	t.Helper()

	token, secret := storedWebhookCredentials(t, srvURL)
	body := `{"action":"closed","number":1,"` + subject + `":{"number":1,"merged":true},"repository":{"name":"r","full_name":"o/r","owner":{"login":"o"}}}`
	req, err := http.NewRequest(http.MethodPost, srvURL+"/api/webhooks/forgejo/"+token, strings.NewReader(body))
	require.NoError(t, err)
	req.Header.Set("X-Forgejo-Signature", hexHMAC([]byte(body), secret))
	req.Header.Set("X-Forgejo-Event", event)
	resp, err := testClient(t).Do(req)
	require.NoError(t, err)
	defer func() { _ = resp.Body.Close() }()
	require.Less(t, resp.StatusCode, http.StatusMultipleChoices)
}

func TestForgeNotifications_AMergedOrClosedItemLeavesTheKeptList(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct {
		pull  bool
		close func(t *testing.T, srvURL string, cookie *http.Cookie)
	}{
		"merged here": {pull: true, close: func(t *testing.T, u string, c *http.Cookie) {
			t.Helper()
			closeFromHere(t, u, c, "/api/v1/pull-requests/merge")
		}},
		"closed here": {pull: true, close: func(t *testing.T, u string, c *http.Cookie) {
			t.Helper()
			closeFromHere(t, u, c, "/api/v1/pull-requests/close")
		}},
		"issue closed here": {close: func(t *testing.T, u string, c *http.Cookie) {
			t.Helper()
			closeFromHere(t, u, c, "/api/v1/issues/close")
		}},
		"merged over MCP": {pull: true, close: func(t *testing.T, u string, c *http.Cookie) {
			t.Helper()
			result, err := connectMCP(t, u, createAPIToken(t, u, c)).CallTool(t.Context(), &mcp.CallToolParams{
				Name: "merge_pull_request", Arguments: map[string]any{"forge": "forgejo", "fullName": "o/r", "number": 1},
			})
			require.NoError(t, err)
			require.False(t, result.IsError, result.Content)
		}},
		"merged on the forge": {pull: true, close: func(t *testing.T, u string, _ *http.Cookie) {
			t.Helper()
			forgejoClosedDelivery(t, u, "pull_request", "pull_request")
		}},
		"issue closed on the forge": {close: func(t *testing.T, u string, _ *http.Cookie) {
			t.Helper()
			forgejoClosedDelivery(t, u, "issues", "issue")
		}},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			src := &closingNoticeSource{
				notices: []dashboard.ForgeNotice{assignedNotice(1, tc.pull), assignedNotice(2, tc.pull)},
			}
			srvURL, cookie := newClosingNoticeServer(t, src)
			require.Equal(t, []int{1, 2}, listedNumbers(t, srvURL, cookie))

			tc.close(t, srvURL, cookie)

			assert.Equal(t, []int{2}, listedNumbers(t, srvURL, cookie))
			assert.Equal(t, int32(1), src.reads.Load(), "dropping it asks the forge nothing")
		})
	}
}

func TestForgeNotifications_AMentionStaysListedAfterAMerge(t *testing.T) {
	t.Parallel()

	both := assignedNotice(1, true)
	both.Kinds = []dashboard.NoticeKind{dashboard.NoticeAssigned, dashboard.NoticeMention}
	src := &closingNoticeSource{notices: []dashboard.ForgeNotice{both}}
	srvURL, cookie := newClosingNoticeServer(t, src)
	require.Equal(t, []int{1}, listedNumbers(t, srvURL, cookie))

	closeFromHere(t, srvURL, cookie, "/api/v1/pull-requests/merge")

	_, got := getNotices(t, srvURL, cookie)
	require.Len(t, got.Notifications, 1)
	assert.Equal(t, dashboard.NoticeMention, got.Notifications[0].Kind)
	assert.Equal(t, []dashboard.NoticeKind{dashboard.NoticeMention}, got.Notifications[0].Kinds)
}

// A read that was already out when the item closed still names it.
func TestForgeNotifications_AReadUnderWayWhenAnItemClosesLeavesItOut(t *testing.T) {
	t.Parallel()

	src := &closingNoticeSource{
		notices: []dashboard.ForgeNotice{assignedNotice(1, true)},
		reading: make(chan struct{}, 1),
		hold:    make(chan struct{}),
	}
	srvURL, cookie := newClosingNoticeServer(t, src)
	req, err := http.NewRequestWithContext(t.Context(), http.MethodGet, srvURL+"/api/v1/forge-notifications", nil)
	require.NoError(t, err)
	req.AddCookie(cookie)
	client := testClient(t)
	first := make(chan string, 1)
	go func() {
		resp, err := client.Do(req)
		if err != nil {
			first <- err.Error()

			return
		}
		defer func() { _ = resp.Body.Close() }()
		body, _ := io.ReadAll(resp.Body)
		first <- string(body)
	}()
	<-src.reading

	forgejoClosedDelivery(t, srvURL, "pull_request", "pull_request")
	close(src.hold)

	assert.JSONEq(t, `{"forgejo":"on","notifications":[]}`, <-first)
	assert.Empty(t, listedNumbers(t, srvURL, cookie))
}

func TestForgeNotifications_AMergeLowersTheCountAndTellsTheStream(t *testing.T) {
	t.Parallel()

	src := &closingNoticeSource{
		notices: []dashboard.ForgeNotice{assignedNotice(1, true), assignedNotice(2, true)},
	}
	srvURL, cookie := newClosingNoticeServer(t, src)
	total := func() int {
		got, ok := needsYouOf(fetchDashboard(t, srvURL, cookie))
		if !ok {
			return -1
		}

		return got.Total
	}
	require.Eventually(t, func() bool { return total() == 2 }, pollBudget, 20*time.Millisecond)

	ctx, cancel := context.WithTimeout(t.Context(), 10*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, srvURL+"/api/v1/dashboard/stream", nil)
	require.NoError(t, err)
	req.AddCookie(cookie)
	resp, err := testClient(t).Do(req)
	require.NoError(t, err)
	defer func() { _ = resp.Body.Close() }()
	lines := bufio.NewScanner(resp.Body)
	lines.Buffer(nil, 1<<20)
	require.True(t, lines.Scan(), "the first snapshot")

	closeFromHere(t, srvURL, cookie, "/api/v1/pull-requests/merge")

	assert.Equal(t, 1, total())
	for lines.Scan() {
		if lines.Text() == "event: needsYou" {
			return
		}
	}
	t.Fatalf("no needsYou event: %v", lines.Err())
}
