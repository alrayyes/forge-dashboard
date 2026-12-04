package main

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/oauth"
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
