package dashboard_test

import (
	"strconv"
	"strings"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
)

func TestDeliveryFallBack(t *testing.T) {
	fact := dashboard.Fact{Kind: dashboard.FactRelease}
	tests := []struct {
		name   string
		change *dashboard.RepoChange
		want   *dashboard.RepoChange
	}{
		{"nothing read stays to be fetched", nil, nil},
		{"a change that would skip is dropped", &dashboard.RepoChange{Repo: "a/b"}, nil},
		{
			"a change with facts fetches anyway",
			&dashboard.RepoChange{Facts: []dashboard.Fact{fact}},
			&dashboard.RepoChange{Facts: []dashboard.Fact{fact}, Unfiltered: true},
		},
		{"a change to the repository list stays", &dashboard.RepoChange{Relisted: true}, &dashboard.RepoChange{Relisted: true}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			d := dashboard.Delivery{Action: "new", Change: tt.change}

			d.FallBack("release")

			assert.Equal(t, tt.want, d.Change)
			assert.Equal(t, &dashboard.UnknownEvent{Event: "release", Action: "new"}, d.Unknown)
		})
	}
}

func TestServiceCountsUnknownEvents(t *testing.T) {
	s := dashboard.NewService(0)
	e := &dashboard.UnknownEvent{Event: "release", Action: "new"}

	s.CountUnknownEvent(dashboard.ForgeGitHub, e)
	s.CountUnknownEvent(dashboard.ForgeGitHub, e)
	s.CountUnknownEvent(dashboard.ForgeGitHub, nil)

	assert.Equal(t, 2, s.UnknownEventCount(dashboard.ForgeGitHub, "release", "new"))
	assert.Zero(t, s.UnknownEventCount(dashboard.ForgeForgejo, "release", "new"))
}

// A frequent one stays visible: it is logged again each time its count reaches
// the next power of ten. Not parallel: it takes the default logger.
func TestServiceLogsAFrequentUnknownEventAtEachPowerOfTen(t *testing.T) {
	logs := captureLogs(t)
	s := dashboard.NewService(0)

	for range 1001 {
		s.CountUnknownEvent(dashboard.ForgeGitHub, &dashboard.UnknownEvent{Event: "release", Action: "new"})
	}

	var counts []string
	for line := range strings.SplitSeq(strings.TrimSpace(logs.String()), "\n") {
		_, count, _ := strings.Cut(line, " count=")
		counts = append(counts, count)
	}
	assert.Equal(t, []string{"1", "10", "100", "1000"}, counts)
}

// Not parallel: it takes the default logger.
func TestServiceBoundsTheUnknownEventLog(t *testing.T) {
	logs := captureLogs(t)
	s := dashboard.NewService(0)

	for range 3 {
		s.CountUnknownEvent(dashboard.ForgeGitHub, &dashboard.UnknownEvent{Event: "release", Action: "new"})
	}
	for i := range 200 {
		s.CountUnknownEvent(dashboard.ForgeGitHub, &dashboard.UnknownEvent{Event: "e" + strconv.Itoa(i)})
	}
	s.CountUnknownEvent(dashboard.ForgeForgejo, &dashboard.UnknownEvent{Event: "late"})

	assert.Equal(t, 1, strings.Count(logs.String(), "event=release action=new"))
	// The 101 others of one forge: the 1st, 10th and 100th.
	assert.Equal(t, 3, strings.Count(logs.String(), "forge=github event=other"))
	assert.Equal(t, 1, strings.Count(logs.String(), "forge=forgejo event=other"))
	// One for each of the 100 told apart, three for GitHub's others, one for Forgejo's.
	assert.Equal(t, 104, strings.Count(logs.String(), "webhook event not declared"))
}

// The event name is a header, which nothing signs, so the count is bounded in
// both the length of a name and the number of them.
func TestServiceBoundsUnknownEvents(t *testing.T) {
	s := dashboard.NewService(0)
	long := strings.Repeat("x", 500)

	s.CountUnknownEvent(dashboard.ForgeGitHub, &dashboard.UnknownEvent{Event: long})
	for i := range 200 {
		s.CountUnknownEvent(dashboard.ForgeGitHub, &dashboard.UnknownEvent{Event: "e" + strconv.Itoa(i)})
	}

	assert.Equal(t, 1, s.UnknownEventCount(dashboard.ForgeGitHub, long[:64], ""))
	assert.Zero(t, s.UnknownEventCount(dashboard.ForgeGitHub, "e199", ""))
	assert.Equal(t, 101, s.UnknownEventCount(dashboard.ForgeGitHub, "other", ""))
}

func TestServiceCutsAnUnknownEventNameBetweenCharacters(t *testing.T) {
	s := dashboard.NewService(0)
	// The two bytes of the last character straddle the 64th.
	short := strings.Repeat("x", 63)

	s.CountUnknownEvent(dashboard.ForgeGitHub, &dashboard.UnknownEvent{Event: short + "é"})

	assert.Equal(t, 1, s.UnknownEventCount(dashboard.ForgeGitHub, short, ""))
}
