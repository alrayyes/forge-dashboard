package memstats_test

import (
	"testing"

	"github.com/stretchr/testify/assert"

	"github.com/alrayyes/forge-dashboard/internal/memstats"
)

func TestOwnersAreRankedBiggestFirst(t *testing.T) {
	var reg memstats.Registry
	reg.Add(memstats.SourceFunc(func() []memstats.Owner {
		return []memstats.Owner{{Name: "small", Entries: 3, Bytes: 10}, {Name: "big", Entries: 1, Bytes: 900}}
	}))
	reg.Add(memstats.SourceFunc(func() []memstats.Owner {
		return []memstats.Owner{{Name: "middle", Entries: 7, Bytes: 500}}
	}))

	got := reg.Owners()

	assert.Equal(t, []string{"big", "middle", "small"}, names(got))
}

func TestOwnersOfEqualSizeKeepAStableOrderByName(t *testing.T) {
	var reg memstats.Registry
	reg.Add(memstats.SourceFunc(func() []memstats.Owner {
		return []memstats.Owner{{Name: "b", Bytes: 5}, {Name: "a", Bytes: 5}}
	}))

	assert.Equal(t, []string{"a", "b"}, names(reg.Owners()))
}

func TestAnEmptyRegistryHasNoOwnersAndIsNotNil(t *testing.T) {
	var reg memstats.Registry

	got := reg.Owners()

	assert.NotNil(t, got)
	assert.Empty(t, got)
}

func TestANilRegistryAcceptsAddAndReadsEmpty(t *testing.T) {
	var reg *memstats.Registry
	reg.Add(memstats.SourceFunc(func() []memstats.Owner { return []memstats.Owner{{Name: "x"}} }))

	assert.Empty(t, reg.Owners())
}

func TestTotalAddsEveryOwnersBytes(t *testing.T) {
	assert.EqualValues(t, 15, memstats.Total([]memstats.Owner{{Bytes: 10}, {Bytes: 5}}))
}

func names(owners []memstats.Owner) []string {
	out := make([]string, 0, len(owners))
	for _, o := range owners {
		out = append(out, o.Name)
	}

	return out
}
