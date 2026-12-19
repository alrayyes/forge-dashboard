package api

import (
	"testing"

	"github.com/stretchr/testify/assert"
)

func TestViewFileOf_ReadsOnlyARepositoryFilePageOfTheNamedHost(t *testing.T) {
	t.Parallel()
	const prefix = "https://github.com/"
	const sha = "0123456789abcdef0123456789abcdef01234567"
	good := map[string]rawFile{
		prefix + "o/r/blob/" + sha + "/docs/a.webp?raw=true": {owner: "o", name: "r", ref: sha, path: "docs/a.webp"},
		prefix + "o/r/raw/" + sha + "/a.png":                 {owner: "o", name: "r", ref: sha, path: "a.png"},
		prefix + "o/r/blob/main/a.png":                       {owner: "o", name: "r", ref: "main", path: "a.png"},
	}
	for link, want := range good {
		got, ok := viewFileOf(prefix, "", link)
		assert.True(t, ok, link)
		assert.Equal(t, want, got, link)
	}

	for _, link := range []string{
		"https://example.com/o/r/blob/" + sha + "/a.png",
		"https://github.com.evil.test/o/r/blob/" + sha + "/a.png",
		"https://user@github.com/o/r/blob/" + sha + "/a.png",
		prefix + "o/r/blob/" + sha,
		prefix + "o/r/blob/" + sha + "/",
		prefix + "o/r/tree/" + sha + "/a.png",
		prefix + "o/r/issues/7",
		prefix + "o/r/blob/" + sha + "/../a.png",
		prefix + "o/r/blob/" + sha + "/%2e%2e/a.png",
		prefix + "o/r/blob/" + sha + "/a%2Fb.png",
		prefix + "o/r/blob/" + sha + "/a\\b.png",
		prefix + "o/r/blob/a..b/a.png",
		prefix + "o/r/blob/a%3Fb/a.png",
		prefix + "../r/blob/" + sha + "/a.png",
		prefix + "o/r%2Fx/blob/" + sha + "/a.png",
	} {
		_, ok := viewFileOf(prefix, "", link)
		assert.False(t, ok, link)
	}
}
