package main

import (
	"sync/atomic"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/oauth"
	"github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
)

func TestGithubCacheSet_KeepsTheCachesForTheSameAppAndDropsThemForAnother(t *testing.T) {
	t.Parallel()
	set := &githubCacheSet{linked: oauth.NewGitHub(t.Context(), "c", "s", "https://x/cb", nil)}

	a := set.forApp(1)

	assert.Same(t, a, set.forApp(1), "the same App keeps what it learned")
	b := set.forApp(2)
	assert.NotSame(t, a, b)
	assert.NotSame(t, a.bodies, b.bodies)
	assert.NotSame(t, a.advisories, b.advisories)
	assert.NotSame(t, a.heads, b.heads)
	assert.NotSame(t, a.statuses, b.statuses)
	assert.NotSame(t, a.visible, b.visible)
	assert.NotSame(t, b, set.forApp(1), "going back to the first App starts over too")
}

// A changed App ID reaches the caches through the builder the board uses: the
// next build starts them over, and a build for the same App keeps them.
func TestBuildSources_ResetsTheGitHubCachesWhenTheAppIDChanges(t *testing.T) {
	t.Parallel()
	set := &githubCacheSet{linked: oauth.NewGitHub(t.Context(), "c", "s", "https://x/cb", savedSettings(t))}
	var id atomic.Int64
	id.Store(1)
	build := buildSourcesWith(set, nil, nil, func() (int64, []byte) { return id.Load(), []byte("key") }, nil, nil, nil)

	build(settings.Credentials{})
	first := set.caches
	build(settings.Credentials{})
	assert.Same(t, first, set.caches, "the same App keeps what it learned")

	id.Store(2)
	build(settings.Credentials{})

	assert.NotSame(t, first, set.caches, "another App starts over")
	assert.Equal(t, int64(2), set.caches.appID)
}
