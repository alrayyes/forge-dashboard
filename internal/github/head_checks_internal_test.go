package github

import (
	"strconv"
	"testing"

	"github.com/stretchr/testify/assert"
)

func TestHeadChecksCache_IsEmptiedWhenFull(t *testing.T) {
	t.Parallel()
	cache := NewHeadChecksCache()
	for i := range headChecksMax {
		cache.put(strconv.Itoa(i), headCounts{}, headAnswer{})
	}
	assert.Len(t, cache.entries, headChecksMax)

	cache.put("one more", headCounts{}, headAnswer{replaced: 1})

	assert.Len(t, cache.entries, 1)
	answer, ok := cache.get("one more", headCounts{})
	assert.True(t, ok)
	assert.Equal(t, 1, answer.replaced)
}
