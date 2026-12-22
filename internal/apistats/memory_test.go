package apistats_test

import (
	"testing"

	"github.com/stretchr/testify/assert"

	"github.com/alrayyes/forge-dashboard/internal/apistats"
)

func TestCounters_MemoryOwnersCountsItsBuckets(t *testing.T) {
	t.Parallel()

	c := apistats.New()
	c.Add(apistats.Key{Forge: "github", Repo: "o/a"}, apistats.Count{REST: 1})
	c.Add(apistats.Key{Forge: "github", Repo: "o/b"}, apistats.Count{REST: 1})
	c.Add(apistats.Key{Forge: "github", Repo: "o/b"}, apistats.Count{REST: 1})

	owners := c.MemoryOwners()

	if assert.Len(t, owners, 1) {
		assert.Equal(t, "forge_api_counters", owners[0].Name)
		assert.Equal(t, 2, owners[0].Entries)
		assert.Positive(t, owners[0].Bytes)
		assert.True(t, owners[0].Approximate)
	}
}

func TestCounters_MemoryOwnersOfNilIsEmpty(t *testing.T) {
	t.Parallel()

	var c *apistats.Counters

	assert.Empty(t, c.MemoryOwners())
}
