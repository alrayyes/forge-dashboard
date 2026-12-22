package api_test

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync"
	"sync/atomic"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	githubpkg "github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/alrayyes/forge-dashboard/internal/imageproxy"
	settingspkg "github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// fileSource is a GitHub source whose repository file read is the real
// client's, pointed at a local API server.
type fileSource struct {
	dashboard.Source
	client *githubpkg.Client
}

func (*fileSource) Forge() dashboard.Forge { return dashboard.ForgeGitHub }

func (*fileSource) Fetch(context.Context) dashboard.Result {
	return dashboard.Result{Health: dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true}}
}

func (f *fileSource) ReadRepoImage(ctx context.Context, owner, name, ref, path string, limit int) ([]byte, error) {
	return f.client.ReadRepoImage(ctx, owner, name, ref, path, limit) //nolint:wrapcheck // a test double
}

type rawCall struct {
	uri    string
	auth   string
	cookie string
}

// privateRaw is a GitHub account with two local servers: the raw-file host,
// which refuses everything unless public is set, and the API host, which
// serves the file through the contents route.
type privateRaw struct {
	srv    string
	cookie *http.Cookie
	// base is the raw-file host's address; links are built on it.
	base string

	// denied makes the API host refuse every read, as a revoked token would.
	denied atomic.Bool

	mu       sync.Mutex
	rawCalls []rawCall
	apiCalls []rawCall
}

func (p *privateRaw) api() []rawCall {
	p.mu.Lock()
	defer p.mu.Unlock()

	return append([]rawCall(nil), p.apiCalls...)
}

func newPrivateRaw(t *testing.T, public bool, apiBody []byte, apiStatus int, opts ...func(*api.Deps)) *privateRaw {
	t.Helper()

	return newPrivateRawAnswering(t, public, 0, apiBody, apiStatus, opts...)
}

// newPrivateRawAnswering is newPrivateRaw with the raw host answering every
// request with rawStatus when it is not zero.
func newPrivateRawAnswering(t *testing.T, public bool, rawStatus int, apiBody []byte, apiStatus int, opts ...func(*api.Deps)) *privateRaw {
	t.Helper()
	p := &privateRaw{}
	note := func(r *http.Request) rawCall {
		return rawCall{uri: r.URL.RequestURI(), auth: r.Header.Get("Authorization"), cookie: r.Header.Get("Cookie")}
	}
	raw := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		p.mu.Lock()
		p.rawCalls = append(p.rawCalls, note(r))
		p.mu.Unlock()
		if rawStatus != 0 {
			w.WriteHeader(rawStatus)

			return
		}
		if !public {
			w.WriteHeader(http.StatusNotFound)

			return
		}
		_, _ = w.Write(imagesPNG)
	}))
	t.Cleanup(raw.Close)
	p.base = raw.URL

	apiSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		p.mu.Lock()
		p.apiCalls = append(p.apiCalls, note(r))
		p.mu.Unlock()
		if p.denied.Load() {
			w.WriteHeader(http.StatusNotFound)

			return
		}
		if apiStatus != 0 {
			w.WriteHeader(apiStatus)

			return
		}
		_, _ = w.Write(apiBody)
	}))
	t.Cleanup(apiSrv.Close)

	u, err := url.Parse(raw.URL)
	require.NoError(t, err)
	proxy := imageproxy.New(imageproxy.Config{Hosts: []string{u.Host}, Scheme: "http", AllowLocal: true})
	source := &fileSource{client: githubpkg.NewClient(githubToken, apiSrv.URL)}
	testSrv, _, _, _ := newTestServerWithSettingsStore(t,
		func(settingspkg.Credentials) []dashboard.Source { return []dashboard.Source{source} }, false, 0,
		func(d *api.Deps) {
			d.ImageProxies = map[string]*imageproxy.Proxy{"github": proxy}
			d.ImageOrigins = map[string]string{"github": raw.URL}
			for _, opt := range opts {
				opt(d)
			}
		})
	p.srv = testSrv.URL
	p.cookie, _, _ = registerViaRealCeremony(t, testSrv)

	return p
}

func (p *privateRaw) get(t *testing.T, link string) *http.Response {
	t.Helper()
	q := url.Values{"forge": {"github"}, "url": {link}, "fullName": {"octo/other"}, "number": {"7"}}
	req, err := http.NewRequest(http.MethodGet, p.srv+"/api/v1/images?"+q.Encode(), nil)
	require.NoError(t, err)
	req.AddCookie(p.cookie)
	resp, err := testClient(t).Do(req)
	require.NoError(t, err)

	return resp
}

const rawSHA = "0123456789abcdef0123456789abcdef01234567"

func (p *privateRaw) link(path string) string {
	return p.base + "/octo/repo/" + rawSHA + "/" + path + "?token=SESSIONSECRET"
}

func TestImages_ShowsAPrivateRawLinkThroughTheContentsAPIWithTheInstallationToken(t *testing.T) {
	t.Parallel()
	p := newPrivateRaw(t, false, imagesPNG, 0)

	resp := p.get(t, p.link("docs/a%20b.png"))
	defer func() { _ = resp.Body.Close() }()
	got, err := io.ReadAll(resp.Body)
	require.NoError(t, err)

	require.Equal(t, http.StatusOK, resp.StatusCode)
	assert.Equal(t, imagesPNG, got)
	calls := p.api()
	require.Len(t, calls, 1)
	assert.Equal(t, "/repos/octo/repo/contents/docs/a%20b.png?ref="+rawSHA, calls[0].uri,
		"the link's own query, session token included, never reaches the API")
	assert.Equal(t, "Bearer "+githubToken, calls[0].auth)
	assert.Empty(t, calls[0].cookie)
}

func TestImages_APublicRawLinkLoadsWithoutAskingTheAPI(t *testing.T) {
	t.Parallel()
	p := newPrivateRaw(t, true, imagesPNG, 0)

	resp := p.get(t, p.link("docs/a.png"))
	_ = resp.Body.Close()

	assert.Equal(t, http.StatusOK, resp.StatusCode)
	assert.Empty(t, p.api())
}

// Only a refusal (404 or 403) says the link needs the account's token. A
// failing raw host says nothing about access, so it must not cost an API read.
func TestImages_AFailingRawHostDoesNotFallBackToTheContentsAPI(t *testing.T) {
	t.Parallel()

	for _, status := range []int{http.StatusInternalServerError, http.StatusBadGateway, http.StatusServiceUnavailable} {
		t.Run(http.StatusText(status), func(t *testing.T) {
			t.Parallel()
			p := newPrivateRawAnswering(t, false, status, imagesPNG, 0)

			resp := p.get(t, p.link("docs/a.png"))
			_ = resp.Body.Close()

			assert.Empty(t, p.api())
		})
	}
}

func TestImages_APrivateRawLinkTheInstallationCannotReadIsNotFound(t *testing.T) {
	t.Parallel()
	p := newPrivateRaw(t, false, nil, http.StatusNotFound)

	resp := p.get(t, p.link("docs/a.png"))
	_ = resp.Body.Close()

	assert.Equal(t, http.StatusNotFound, resp.StatusCode)
}

func TestImages_APrivateRawLinkThatIsNotAnImageIsRefused(t *testing.T) {
	t.Parallel()
	p := newPrivateRaw(t, false, []byte("<svg xmlns='http://www.w3.org/2000/svg'><script>1</script></svg>"), 0)

	resp := p.get(t, p.link("docs/a.svg"))
	_ = resp.Body.Close()

	assert.Equal(t, http.StatusUnsupportedMediaType, resp.StatusCode)
}

func TestImages_ARawLinkThatCouldEscapeItsRepositoryNeverReachesTheAPI(t *testing.T) {
	t.Parallel()
	p := newPrivateRaw(t, false, imagesPNG, 0)
	bad := map[string]string{
		"dot-dot":            p.base + "/octo/repo/" + rawSHA + "/docs/../x.png",
		"encoded dot-dot":    p.base + "/octo/repo/" + rawSHA + "/docs/%2e%2e/x.png",
		"encoded slash":      p.base + "/octo/repo/" + rawSHA + "/docs%2Fx.png",
		"backslash":          p.base + "/octo/repo/" + rawSHA + "/docs%5Cx.png",
		"double escape":      p.base + "/octo/repo/" + rawSHA + "/docs/%252e%252e/x.png",
		"empty segment":      p.base + "/octo/repo/" + rawSHA + "/docs//x.png",
		"ref with dot-dot":   p.base + "/octo/repo/a..b/x.png",
		"ref that is a dots": p.base + "/octo/repo/../x.png",
		"ref with a query":   p.base + "/octo/repo/main%3Fx/x.png",
		"no file":            p.base + "/octo/repo/" + rawSHA,
		"owner with escape":  p.base + "/oc%2Fto/repo/" + rawSHA + "/x.png",
		"a userinfo host":    strings.Replace(p.base, "http://", "http://user@", 1) + "/octo/repo/" + rawSHA + "/x.png",
	}
	for name, link := range bad {
		resp := p.get(t, link)
		_ = resp.Body.Close()

		assert.NotEqual(t, http.StatusOK, resp.StatusCode, name)
	}

	assert.Empty(t, p.api())
}
