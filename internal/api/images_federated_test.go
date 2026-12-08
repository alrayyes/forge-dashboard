package api_test

import (
	"net/http"
	"net/http/httptest"
	"net/url"
	"sync"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/alrayyes/forge-dashboard/internal/imageproxy"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// authRecorder is an image host that remembers the Authorization it was sent.
func authRecorder(t *testing.T) (*httptest.Server, func() []string) {
	t.Helper()
	var mu sync.Mutex
	var seen []string
	s := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		seen = append(seen, r.Header.Get("Authorization"))
		mu.Unlock()
		_, _ = w.Write(imagesPNG)
	}))
	t.Cleanup(s.Close)

	return s, func() []string {
		mu.Lock()
		defer mu.Unlock()

		return append([]string{}, seen...)
	}
}

// federatedAt stands a local server in for the federated avatar hosts.
func federatedAt(s *httptest.Server) func(*api.Deps) {
	hosts := []string{s.Listener.Addr().String()}

	return func(d *api.Deps) {
		d.FederatedAvatars = &api.FederatedAvatars{
			Hosts: hosts,
			Proxy: imageproxy.New(imageproxy.Config{Hosts: hosts, Scheme: "http", AllowLocal: true}),
		}
	}
}

func imageStatus(t *testing.T, srv string, cookie *http.Cookie, raw, kind string) int {
	t.Helper()
	q := url.Values{"forge": {"forgejo"}, "url": {raw}}
	if kind != "" {
		q.Set("kind", kind)
	}
	req, err := http.NewRequest(http.MethodGet, srv+"/api/v1/images?"+q.Encode(), nil)
	require.NoError(t, err)
	req.AddCookie(cookie)
	resp, err := testClient(t).Do(req)
	require.NoError(t, err)
	_ = resp.Body.Close()

	return resp.StatusCode
}

func TestImages_FetchesAFederatedAvatarWithoutTheToken(t *testing.T) {
	t.Parallel()
	forge := httptest.NewServer(http.NotFoundHandler())
	t.Cleanup(forge.Close)
	federated, seen := authRecorder(t)
	srv, cookie := imagesServer(t, forge, federatedAt(federated))

	assert.Equal(t, http.StatusForbidden, imageStatus(t, srv, cookie, federated.URL+"/avatar/a", ""), "not for an embedded image")
	assert.Empty(t, seen())
	assert.Equal(t, http.StatusOK, imageStatus(t, srv, cookie, federated.URL+"/avatar/a", "avatar"))
	assert.Equal(t, []string{""}, seen(), "one request, with no token")
}

// A saved instance that is itself on the federated list stays on the forge's
// own proxy, token and all.
func TestImages_ASavedInstanceOnTheFederatedListKeepsItsOwnProxy(t *testing.T) {
	t.Parallel()
	forge, seen := authRecorder(t)
	srv, cookie := imagesServer(t, forge, federatedAt(forge))

	assert.Equal(t, http.StatusOK, imageStatus(t, srv, cookie, forge.URL+"/avatars/a", "avatar"))
	assert.Equal(t, []string{"token " + imagesToken}, seen())
}

// redirectingForge is a saved instance whose avatar links answer 303, as a
// Forgejo does for an avatar it leaves to Gravatar or Libravatar (#6299).
func redirectingForge(t *testing.T, to string) *httptest.Server {
	t.Helper()
	s := httptest.NewServer(http.RedirectHandler(to, http.StatusSeeOther))
	t.Cleanup(s.Close)

	return s
}

func TestImages_FollowsAnAvatarRedirectToAFederatedHostWithoutTheToken(t *testing.T) {
	t.Parallel()
	federated, seen := authRecorder(t)
	forge := redirectingForge(t, federated.URL+"/avatar/a")
	srv, cookie := imagesServer(t, forge, federatedAt(federated))

	assert.Equal(t, http.StatusForbidden, imageStatus(t, srv, cookie, forge.URL+"/avatar/a", ""), "not for an embedded image")
	assert.Empty(t, seen())
	assert.Equal(t, http.StatusOK, imageStatus(t, srv, cookie, forge.URL+"/avatar/a", "avatar"))
	assert.Equal(t, []string{""}, seen(), "one request, with no token")
}

func TestImages_RefusesAnAvatarRedirectTheFederatedProxyWouldNotFetch(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		cfg  imageproxy.Config
		host func(listed string) string
	}{
		"another host":      {imageproxy.Config{Scheme: "http", AllowLocal: true}, func(string) string { return "elsewhere.invalid" }},
		"plain http":        {imageproxy.Config{Scheme: "https", AllowLocal: true}, func(listed string) string { return listed }},
		"a private address": {imageproxy.Config{Scheme: "http"}, func(listed string) string { return listed }},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			federated, seen := authRecorder(t)
			listed := federated.Listener.Addr().String()
			forge := redirectingForge(t, "http://"+tc.host(listed)+"/avatar/a")
			cfg := tc.cfg
			cfg.Hosts = []string{listed}
			srv, cookie := imagesServer(t, forge, func(d *api.Deps) {
				d.FederatedAvatars = &api.FederatedAvatars{Hosts: cfg.Hosts, Proxy: imageproxy.New(cfg)}
			})

			assert.Equal(t, http.StatusForbidden, imageStatus(t, srv, cookie, forge.URL+"/avatar/a", "avatar"))
			assert.Empty(t, seen())
		})
	}
}

// Switched off, neither a federated address nor a redirect to one reaches the
// federated hosts (#5058).
func TestImages_FederatedAvatarsOffMakesNoRequestToThoseHosts(t *testing.T) {
	t.Parallel()
	federated, seen := authRecorder(t)
	forge := redirectingForge(t, federated.URL+"/avatar/a")
	srv, cookie := imagesServer(t, forge, federatedAt(federated), federatedOff)

	assert.Equal(t, http.StatusForbidden, imageStatus(t, srv, cookie, federated.URL+"/avatar/a", "avatar"), "the address itself")
	assert.Equal(t, http.StatusForbidden, imageStatus(t, srv, cookie, forge.URL+"/avatar/a", "avatar"), "a redirect to it")
	assert.Empty(t, seen())
}

func TestImages_FederatedAvatarsOffStillLoadsASavedInstanceOnThatList(t *testing.T) {
	t.Parallel()
	forge, seen := authRecorder(t)
	srv, cookie := imagesServer(t, forge, federatedAt(forge), federatedOff)

	assert.Equal(t, http.StatusOK, imageStatus(t, srv, cookie, forge.URL+"/avatars/a", "avatar"))
	assert.Equal(t, []string{"token " + imagesToken}, seen())
}

// Once handed off, a further redirect is the federated proxy's to judge: it
// follows one on its own list and refuses one off it, with no token on either
// (#6299).
func TestImages_AfterTheHandOffTheFederatedProxyJudgesTheNextRedirect(t *testing.T) {
	t.Parallel()
	listed, listedSeen := authRecorder(t)
	unlisted, unlistedSeen := authRecorder(t)
	for name, tc := range map[string]struct {
		next   string
		status int
	}{
		"to another listed host": {listed.URL, http.StatusOK},
		"off the list":           {unlisted.URL, http.StatusForbidden},
	} {
		t.Run(name, func(t *testing.T) {
			first := redirectingForge(t, tc.next+"/avatar/b")
			forge := redirectingForge(t, first.URL+"/avatar/a")
			hosts := []string{first.Listener.Addr().String(), listed.Listener.Addr().String()}
			srv, cookie := imagesServer(t, forge, func(d *api.Deps) {
				d.FederatedAvatars = &api.FederatedAvatars{
					Hosts: hosts,
					Proxy: imageproxy.New(imageproxy.Config{Hosts: hosts, Scheme: "http", AllowLocal: true}),
				}
			})

			assert.Equal(t, tc.status, imageStatus(t, srv, cookie, forge.URL+"/avatar/a", "avatar"))
		})
	}
	assert.Equal(t, []string{""}, listedSeen(), "followed once, with no token")
	assert.Empty(t, unlistedSeen())
}

func federatedOff(d *api.Deps) { d.FederatedAvatarsOff = true }
