package api_test

import (
	"net/http"
	"net/http/httptest"
	"net/url"
	"sync/atomic"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// An avatar the saved Forgejo instance doesn't serve is refused, and the
// settings payload says which host so the page can explain the initial
// (#3683). The server reports the fact; the page decides how to word it.

func refuseAvatar(t *testing.T, srv string, cookie *http.Cookie, forge, raw, kind string) {
	t.Helper()
	q := url.Values{"forge": {forge}, "url": {raw}}
	if kind != "" {
		q.Set("kind", kind)
	}
	req, err := http.NewRequest(http.MethodGet, srv+"/api/v1/images?"+q.Encode(), nil)
	require.NoError(t, err)
	req.AddCookie(cookie)
	resp, err := testClient(t).Do(req)
	require.NoError(t, err)
	_ = resp.Body.Close()
}

func skippedServer(t *testing.T, opts ...func(*api.Deps)) (string, *http.Cookie) {
	t.Helper()
	forge := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { _, _ = w.Write(imagesPNG) }))
	t.Cleanup(forge.Close)

	return imagesServer(t, forge, opts...)
}

func TestSettings_SkippedAvatarHosts_IsEmptyUntilAnAvatarIsRefused(t *testing.T) {
	t.Parallel()
	srv, cookie := skippedServer(t)

	got := getSettings(t, srv, cookie)

	assert.NotNil(t, got.ForgejoSkippedAvatarHosts)
	assert.Empty(t, got.ForgejoSkippedAvatarHosts)
}

func TestSettings_SkippedAvatarHosts_NamesTheHostOfARefusedForgejoAvatar(t *testing.T) {
	t.Parallel()
	srv, cookie := skippedServer(t)

	refuseAvatar(t, srv, cookie, "forgejo", "http://Gravatar.example/avatar/abc?s=64", "avatar")

	assert.Equal(t, []string{"gravatar.example"}, getSettings(t, srv, cookie).ForgejoSkippedAvatarHosts)
	_, _, summary := getSettingsSummary(t, srv, cookie)
	assert.Equal(t, []any{"gravatar.example"}, summary["forgejoSkippedAvatarHosts"])
}

func TestSettings_SkippedAvatarHosts_IsEmptyOnceForgejoIsDisconnected(t *testing.T) {
	t.Parallel()
	srv, cookie := skippedServer(t)
	refuseAvatar(t, srv, cookie, "forgejo", "http://gravatar.example/avatar/abc", "avatar")

	require.Equal(t, http.StatusNoContent, deleteConnection(t, &httptest.Server{URL: srv}, cookie, "forgejo"))

	assert.Empty(t, getSettings(t, srv, cookie).ForgejoSkippedAvatarHosts)
	_, _, summary := getSettingsSummary(t, srv, cookie)
	assert.Equal(t, []any{}, summary["forgejoSkippedAvatarHosts"])
}

func TestSettings_SkippedAvatarHosts_ListsEachHostOnceInOrder(t *testing.T) {
	t.Parallel()
	srv, cookie := skippedServer(t)

	for _, raw := range []string{"http://b.example/1.png", "http://a.example/1.png", "http://b.example/2.png"} {
		refuseAvatar(t, srv, cookie, "forgejo", raw, "avatar")
	}

	assert.Equal(t, []string{"a.example", "b.example"}, getSettings(t, srv, cookie).ForgejoSkippedAvatarHosts)
}

// The saved instance is read over http here, so an https URL has the wrong
// scheme. On a host that isn't the instance's it is still a host the proxy
// doesn't serve, and Settings names it.
func TestSettings_SkippedAvatarHosts_NamesTheHostOfAWrongSchemeAvatarOnAnUnlistedHost(t *testing.T) {
	t.Parallel()
	srv, cookie := skippedServer(t)

	refuseAvatar(t, srv, cookie, "forgejo", "https://gravatar.example/avatar/abc?s=64", "avatar")

	assert.Equal(t, []string{"gravatar.example"}, getSettings(t, srv, cookie).ForgejoSkippedAvatarHosts)
}

// On the instance's own host a wrong scheme is a mislinked avatar, not one the
// instance doesn't serve, so nothing is recorded.
func TestSettings_SkippedAvatarHosts_IgnoresAWrongSchemeAvatarOnAListedHost(t *testing.T) {
	t.Parallel()
	forge := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { _, _ = w.Write(imagesPNG) }))
	t.Cleanup(forge.Close)
	srv, cookie := imagesServer(t, forge)
	u, err := url.Parse(forge.URL)
	require.NoError(t, err)

	refuseAvatar(t, srv, cookie, "forgejo", "https://"+u.Host+"/a.png", "avatar")

	assert.Empty(t, getSettings(t, srv, cookie).ForgejoSkippedAvatarHosts)
}

func TestSettings_SkippedAvatarHosts_IgnoresWhatIsNotAForgejoAvatar(t *testing.T) {
	t.Parallel()
	srv, cookie := skippedServer(t)

	refuseAvatar(t, srv, cookie, "forgejo", "http://embedded.example/a.png", "")
	refuseAvatar(t, srv, cookie, "github", "https://github-avatar.example/a.png", "avatar")
	refuseAvatar(t, srv, cookie, "forgejo", "http://user:pw@userinfo.example/a.png", "avatar")

	assert.Empty(t, getSettings(t, srv, cookie).ForgejoSkippedAvatarHosts)
}

func TestSettings_SkippedAvatarHosts_ClearsOnceNothingIsSkippedForAWhile(t *testing.T) {
	t.Parallel()
	var offset atomic.Int64
	srv, cookie := skippedServer(t, func(d *api.Deps) {
		d.SkippedAvatarTTL = 3 * time.Second
		d.SkippedAvatarNow = func() time.Time { return time.Now().Add(time.Duration(offset.Load())) }
	})

	refuseAvatar(t, srv, cookie, "forgejo", "http://gravatar.example/a.png", "avatar")
	require.NotEmpty(t, getSettings(t, srv, cookie).ForgejoSkippedAvatarHosts)

	offset.Store(int64(2 * time.Second))
	require.NotEmpty(t, getSettings(t, srv, cookie).ForgejoSkippedAvatarHosts, "still within the TTL")

	offset.Store(int64(4 * time.Second))

	assert.Empty(t, getSettings(t, srv, cookie).ForgejoSkippedAvatarHosts)
}

// A note aged exactly the TTL is dropped; one a nanosecond younger is kept.
// The clock is fixed, so the age is exact rather than a real-time guess.
func TestSettings_SkippedAvatarHosts_TheTTLBoundary(t *testing.T) {
	t.Parallel()
	const ttl = 3 * time.Second
	start := time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)

	for name, tc := range map[string]struct {
		age  time.Duration
		kept bool
	}{
		"aged exactly the TTL is dropped":       {age: ttl, kept: false},
		"one nanosecond younger is kept":        {age: ttl - time.Nanosecond, kept: true},
		"one nanosecond older is still dropped": {age: ttl + time.Nanosecond, kept: false},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			var offset atomic.Int64
			srv, cookie := skippedServer(t, func(d *api.Deps) {
				d.SkippedAvatarTTL = ttl
				d.SkippedAvatarNow = func() time.Time { return start.Add(time.Duration(offset.Load())) }
			})
			refuseAvatar(t, srv, cookie, "forgejo", "http://gravatar.example/a.png", "avatar")
			offset.Store(int64(tc.age))

			got := getSettings(t, srv, cookie).ForgejoSkippedAvatarHosts

			if tc.kept {
				assert.Equal(t, []string{"gravatar.example"}, got)
			} else {
				assert.Empty(t, got)
			}
		})
	}
}

// Every way of reading the settings carries the list, the PUT response the
// Settings page reads after a save included, and they agree.
func TestSettings_SkippedAvatarHosts_EveryReadOfTheSettingsAgrees(t *testing.T) {
	t.Parallel()
	srv, cookie := skippedServer(t)
	refuseAvatar(t, srv, cookie, "forgejo", "http://gravatar.example/a.png", "avatar")
	want := []any{"gravatar.example"}

	status, saved := putSettings(t, srv, `{"forgejoUrl":"`+getSettings(t, srv, cookie).ForgejoURL+`"}`, cookie)
	require.Equal(t, http.StatusOK, status)
	_, _, summary := getSettingsSummary(t, srv, cookie)

	assert.Equal(t, want, saved["forgejoSkippedAvatarHosts"], "PUT response")
	assert.Equal(t, want, summary["forgejoSkippedAvatarHosts"], "summary")
	assert.Equal(t, want, settingsContent(t, callSettingsTool(t, srv, cookie))["forgejoSkippedAvatarHosts"], "MCP get_settings")
	assert.Equal(t, []string{"gravatar.example"}, getSettings(t, srv, cookie).ForgejoSkippedAvatarHosts, "GET")
}
