package api_test

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	settingspkg "github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const (
	closedIssuesPath        = "/api/v1/issues/closed"
	compactClosedIssuesPath = "/api/v1/issues/closed/compact"
	compactClosedPullsPath  = "/api/v1/pull-requests/closed/compact"
)

type compactClosed struct {
	Repos []struct {
		Forge dashboard.Forge `json:"forge"`
		Repo  string          `json:"repo"`
	} `json:"repos"`
	Authors []struct {
		Forge     dashboard.Forge `json:"forge"`
		Login     string          `json:"login"`
		AvatarURL string          `json:"avatarUrl"`
	} `json:"authors"`
	Labels []dashboard.Label `json:"labels"`
	Items  struct {
		Repo        []int                   `json:"repo"`
		Author      []int                   `json:"author"`
		Labels      [][]int                 `json:"labels"`
		CreatedAt   []int64                 `json:"createdAt"`
		ClosedAt    []int64                 `json:"closedAt"`
		CloseReason []dashboard.CloseReason `json:"closeReason"`
		MergedAt    []*int64                `json:"mergedAt"`
		Number      []int                   `json:"number"`
		Title       []string                `json:"title"`
	} `json:"items"`
}

// closedRow is what a card and its filters know about one closed item.
type closedRow struct {
	Forge           dashboard.Forge
	Repo            string
	Number          int
	Title           string
	Author          string
	AuthorAvatarURL string
	Labels          []dashboard.Label
	CreatedAt       int64
	ClosedAt        int64
	CloseReason     dashboard.CloseReason
	MergedAt        int64
}

func decodeCompact(t *testing.T, body []byte) []closedRow {
	t.Helper()

	var c compactClosed
	require.NoError(t, json.Unmarshal(body, &c))
	rows := []closedRow{}
	for i := range c.Items.Repo {
		repo, author := c.Repos[c.Items.Repo[i]], c.Authors[c.Items.Author[i]]
		assert.Equal(t, repo.Forge, author.Forge)
		row := closedRow{
			Forge: repo.Forge, Repo: repo.Repo, Number: c.Items.Number[i], Title: c.Items.Title[i],
			Author: author.Login, AuthorAvatarURL: author.AvatarURL, Labels: []dashboard.Label{},
			CreatedAt: c.Items.CreatedAt[i], ClosedAt: c.Items.ClosedAt[i],
		}
		for _, l := range c.Items.Labels[i] {
			row.Labels = append(row.Labels, c.Labels[l])
		}
		if c.Items.CloseReason != nil {
			row.CloseReason = c.Items.CloseReason[i]
		}
		if c.Items.MergedAt != nil && c.Items.MergedAt[i] != nil {
			row.MergedAt = *c.Items.MergedAt[i]
		}
		rows = append(rows, row)
	}

	return rows
}

func fullRows(t *testing.T, body []byte) []closedRow {
	t.Helper()

	var reply struct {
		Items []struct {
			dashboard.ClosedIssue
			MergedAt *time.Time `json:"mergedAt"`
		} `json:"items"`
	}
	require.NoError(t, json.Unmarshal(body, &reply))
	rows := []closedRow{}
	for _, i := range reply.Items {
		row := closedRow{
			Forge: i.Forge, Repo: i.Repo, Number: i.Number, Title: i.Title,
			Author: i.Author, AuthorAvatarURL: i.AuthorAvatarURL, Labels: i.Labels,
			CreatedAt: i.CreatedAt.Unix(), ClosedAt: i.ClosedAt.Unix(), CloseReason: i.CloseReason,
		}
		if i.MergedAt != nil {
			row.MergedAt = i.MergedAt.Unix()
		}
		rows = append(rows, row)
	}

	return rows
}

// closedBoth is a server holding a few closed issues and pull requests that
// share repositories, authors and labels.
func closedBoth(t *testing.T) (string, *http.Cookie) {
	t.Helper()

	now := time.Now().UTC()
	bug := dashboard.Label{Name: "bug", Color: "d73a4a"}
	var issues dashboard.ClosedIssues
	var pulls dashboard.ClosedPullRequests
	for n, repo := range []string{"alrayyes/a", "alrayyes/b", "alrayyes/a", "alrayyes/ignored"} {
		closed := now.Add(-time.Duration(n+1) * time.Hour)
		title := fmt.Sprintf("Item %d", n)
		if n == 1 {
			title = "Dependency Dashboard"
		}
		var labels []dashboard.Label
		if n%2 == 0 {
			labels = []dashboard.Label{bug, {Name: "docs", Color: "0075ca"}}
		}
		issues.Record(dashboard.ClosedIssue{
			Forge: dashboard.ForgeForgejo, Repo: repo, Number: n + 1, Title: title, URL: "https://git.example/i",
			Author: "ryan", AuthorAvatarURL: "https://git.example/a", Labels: labels,
			CreatedAt: closed.Add(-time.Hour), ClosedAt: closed, CloseReason: dashboard.CloseUnknown,
		})
		pull := ledgeredPull(repo, n+10)
		pull.ClosedAt, pull.Labels = closed, labels
		if n%2 == 0 {
			pull.MergedAt = &closed
		}
		pulls.Record(pull)
	}
	srv, cookie := newTestServerWithForgeSource(t, dashboard.ForgeForgejo, &fakeMilestoneSource{forge: dashboard.ForgeForgejo},
		func(d *api.Deps) { d.ClosedIssues, d.ClosedPullRequests = &issues, &pulls })
	stored, ok := testSettingsStores.Load(srv)
	require.True(t, ok)
	require.NoError(t, stored.(*settingspkg.Store).IgnoreRepo(t.Context(), "forgejo", "alrayyes/ignored", true, true))
	status, _ := putSettings(t, srv, `{"forgejoUrl":"https://git.example","hideDependencyDashboard":true}`, cookie)
	require.Equal(t, http.StatusOK, status)

	return srv, cookie
}

func TestContract_CompactClosedRepliesMatchTheSpec(t *testing.T) {
	t.Parallel()

	srv, cookie := closedBoth(t)
	for _, path := range []string{compactClosedIssuesPath, compactClosedPullsPath} {
		for _, query := range []string{"", "?titles=true", "?titles=nope"} {
			req, got := record(t, http.MethodGet, srv+path+query, cookie)
			validateAgainstSpec(t, req, got)
		}
	}
}

func TestCompactClosed_HoldsTheSameRowsAsTheFullList(t *testing.T) {
	t.Parallel()

	srv, cookie := closedBoth(t)
	for full, compact := range map[string]string{closedIssuesPath: compactClosedIssuesPath, closedPullsPath: compactClosedPullsPath} {
		_, want := record(t, http.MethodGet, srv+full, cookie)
		_, got := record(t, http.MethodGet, srv+compact+"?titles=true", cookie)

		require.Equal(t, http.StatusOK, got.status, string(got.body))
		assert.NotEmpty(t, fullRows(t, want.body))
		assert.Equal(t, fullRows(t, want.body), decodeCompact(t, got.body), compact)
		assert.NotContains(t, string(got.body), `"url"`)
	}
}

func TestCompactClosed_ListsEachRepoAuthorAndLabelOnce(t *testing.T) {
	t.Parallel()

	srv, cookie := closedBoth(t)
	_, got := record(t, http.MethodGet, srv+compactClosedPullsPath, cookie)

	var c compactClosed
	require.NoError(t, json.Unmarshal(got.body, &c))
	assert.Len(t, c.Repos, 2)
	assert.Len(t, c.Authors, 1)
	assert.Len(t, c.Labels, 2)
	assert.NotContains(t, string(got.body), `"number"`)
	assert.NotContains(t, string(got.body), `"title"`)
}

func TestCompactClosed_AnAuthorWithTwoAvatarsIsListedOnce(t *testing.T) {
	t.Parallel()

	var l dashboard.ClosedPullRequests
	newest, older := ledgeredPull("alrayyes/a", 1), ledgeredPull("alrayyes/a", 2)
	newest.AuthorAvatarURL = ""
	older.ClosedAt = newest.ClosedAt.Add(-time.Hour)
	l.Record(newest, older)
	srv, cookie := closedPullsServer(t, &l)

	_, got := record(t, http.MethodGet, srv+compactClosedPullsPath, cookie)

	var c compactClosed
	require.NoError(t, json.Unmarshal(got.body, &c))
	require.Len(t, c.Authors, 1)
	assert.Equal(t, older.AuthorAvatarURL, c.Authors[0].AvatarURL)
	assert.Equal(t, []int{0, 0}, c.Items.Author)
}

func TestCompactClosed_ATitlesThatIsNotABooleanIsRefused(t *testing.T) {
	t.Parallel()

	srv, cookie := closedPullsServer(t, nil)

	_, got := record(t, http.MethodGet, srv+compactClosedPullsPath+"?titles=nope", cookie)

	assert.Equal(t, http.StatusBadRequest, got.status, string(got.body))
}

func TestCompactClosed_NothingKeptAnswersEmptyColumns(t *testing.T) {
	t.Parallel()

	srv, cookie := closedPullsServer(t, nil)
	for _, path := range []string{compactClosedIssuesPath, compactClosedPullsPath} {
		req, got := record(t, http.MethodGet, srv+path+"?titles=true", cookie)

		validateAgainstSpec(t, req, got)
		for _, want := range []string{`"repos":[]`, `"authors":[]`, `"labels":[]`, `"createdAt":[]`, `"number":[]`, `"title":[]`} {
			assert.Contains(t, string(got.body), want, path)
		}
	}
}

func TestCompactClosed_AnUnchangedReplyIsNotSentAgain(t *testing.T) {
	t.Parallel()

	srv, cookie := closedBoth(t)
	etags := map[string]string{}
	for _, path := range []string{
		compactClosedIssuesPath, compactClosedIssuesPath + "?titles=true",
		compactClosedPullsPath, compactClosedPullsPath + "?titles=true",
	} {
		_, first := record(t, http.MethodGet, srv+path, cookie)
		etag := first.header.Get("ETag")
		require.NotEmpty(t, etag, path)
		assert.Equal(t, "private, no-cache", first.header.Get("Cache-Control"), path)
		etags[etag] = path

		req, err := http.NewRequest(http.MethodGet, srv+path, nil)
		require.NoError(t, err)
		req.AddCookie(cookie)
		req.Header.Set("If-None-Match", etag)
		resp, err := testClient(t).Do(req)
		require.NoError(t, err)
		body, err := io.ReadAll(resp.Body)
		require.NoError(t, err)
		require.NoError(t, resp.Body.Close())

		assert.Equal(t, http.StatusNotModified, resp.StatusCode, path)
		assert.Empty(t, body, path)
	}
	assert.Len(t, etags, 4, "each variant has its own ETag")
}

// The sizes come from a made-up board far larger than a small one: 77
// repositories, 6,000 closed issues and 22,000 closed pull requests (#8702).
func TestCompactClosed_IsAQuarterOfTheFullReplyOrLess(t *testing.T) {
	t.Parallel()

	now := time.Now().UTC()
	labels := []dashboard.Label{{Name: "kind/bug", Color: "d73a4a"}, {Name: "kind/feature", Color: "a2eeef"}, {Name: "topic/web", Color: "0075ca"}}
	repo := func(n int) string { return fmt.Sprintf("example-owner/repository-%02d", n%77) }
	var issues dashboard.ClosedIssues
	var pulls dashboard.ClosedPullRequests
	for n := range 22_000 {
		closed := now.Add(-time.Duration(n) * time.Minute)
		title := fmt.Sprintf("fix(web): keep the picked filter when the page reloads, case %d", n)
		author := fmt.Sprintf("contributor-%d", n%20)
		avatar := fmt.Sprintf("https://avatars.githubusercontent.com/u/%d?v=4", 1000000+n%20)
		url := fmt.Sprintf("https://github.com/%s/pull/%d", repo(n), n)
		pulls.Record(dashboard.ClosedPullRequest{
			Forge: dashboard.ForgeGitHub, Repo: repo(n), Number: n + 1, Title: title, URL: url,
			Author: author, AuthorAvatarURL: avatar, Labels: labels[:n%3],
			CreatedAt: closed.Add(-time.Hour), ClosedAt: closed, MergedAt: &closed,
		})
		if n < 6_000 {
			issues.Record(dashboard.ClosedIssue{
				Forge: dashboard.ForgeGitHub, Repo: repo(n), Number: n + 1, Title: title, URL: url,
				Author: author, AuthorAvatarURL: avatar, Labels: labels[:n%3],
				CreatedAt: closed.Add(-time.Hour), ClosedAt: closed, CloseReason: dashboard.CloseCompleted,
			})
		}
	}
	srv, cookie := newTestServerWithForgeSource(t, dashboard.ForgeForgejo, &fakeMilestoneSource{forge: dashboard.ForgeForgejo},
		func(d *api.Deps) { d.ClosedIssues, d.ClosedPullRequests = &issues, &pulls })

	size := func(path string) int {
		_, got := record(t, http.MethodGet, srv+path, cookie)
		require.Equal(t, http.StatusOK, got.status)

		return len(got.body)
	}
	full := size(closedIssuesPath) + size(closedPullsPath)
	plain := size(compactClosedIssuesPath) + size(compactClosedPullsPath)
	titled := size(compactClosedIssuesPath+"?titles=true") + size(compactClosedPullsPath+"?titles=true")

	t.Logf("full %d, compact %d (%.1f%%), with titles %d (%.1f%%)",
		full, plain, 100*float64(plain)/float64(full), titled, 100*float64(titled)/float64(full))
	assert.LessOrEqual(t, plain*4, full)
}
