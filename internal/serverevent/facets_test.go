package serverevent_test

import (
	"context"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/serverevent"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func facetStore(t *testing.T) *serverevent.Store {
	t.Helper()

	s := newStore(t, defaults(), func() time.Time { return t0 })
	for _, e := range []struct {
		age       time.Duration
		sev       serverevent.Severity
		subject   string
		repo, who string
	}{
		{10 * time.Minute, serverevent.SeverityInfo, "merge", "acme/widgets", "user"},
		{20 * time.Minute, serverevent.SeverityWarn, "merge", "acme/widgets", "auto_merge"},
		{3 * time.Hour, serverevent.SeverityError, "rerun", "acme/gadgets", "user"},
		{3 * 24 * time.Hour, serverevent.SeverityWarn, "rerun", "acme/gadgets", ""},
	} {
		attrs := map[string]string{"repo": e.repo}
		if e.who != "" {
			attrs["initiator"] = e.who
		}
		require.NoError(t, s.Record(context.Background(), serverevent.Event{
			At: t0.Add(-e.age), Type: serverevent.TypeForgeCall, Severity: e.sev, Subject: e.subject, Attrs: attrs,
		}))
	}

	return s
}

func counts(fs []serverevent.FacetCount) map[string]int {
	out := map[string]int{}
	for _, f := range fs {
		out[f.Value] = f.Count
	}

	return out
}

func TestFacets_CountEachFilterWithTheOthersAppliedAndItsOwnLeftOut(t *testing.T) {
	t.Parallel()

	s := facetStore(t)
	ctx := context.Background()

	t.Run("no filter counts everything", func(t *testing.T) {
		t.Parallel()

		f, err := s.Facets(ctx, serverevent.Query{Type: serverevent.TypeForgeCall})

		require.NoError(t, err)
		assert.Equal(t, map[string]int{"merge": 2, "rerun": 2}, counts(f.Subject))
	})
	t.Run("severity leaves its own filter out", func(t *testing.T) {
		t.Parallel()

		f, err := s.Facets(ctx, serverevent.Query{Type: serverevent.TypeForgeCall, MinSeverity: serverevent.SeverityError})

		require.NoError(t, err)
		assert.Equal(t, map[string]int{"info": 1, "warn": 2, "error": 1}, counts(f.Severity))
	})
	t.Run("subject applies the severity", func(t *testing.T) {
		t.Parallel()

		f, err := s.Facets(ctx, serverevent.Query{Type: serverevent.TypeForgeCall, MinSeverity: serverevent.SeverityWarn})

		require.NoError(t, err)
		assert.Equal(t, map[string]int{"merge": 1, "rerun": 2}, counts(f.Subject))
	})
	t.Run("subject leaves its own filter out", func(t *testing.T) {
		t.Parallel()

		f, err := s.Facets(ctx, serverevent.Query{Type: serverevent.TypeForgeCall, Subjects: []string{"merge"}})

		require.NoError(t, err)
		assert.Equal(t, map[string]int{"merge": 2, "rerun": 2}, counts(f.Subject))
	})
	t.Run("repo applies the initiator", func(t *testing.T) {
		t.Parallel()

		f, err := s.Facets(ctx, serverevent.Query{Type: serverevent.TypeForgeCall, Initiators: []string{"user"}})

		require.NoError(t, err)
		assert.Equal(t, map[string]int{"acme/widgets": 1, "acme/gadgets": 1}, counts(f.Repo))
	})
	t.Run("initiator counts none for an event without one", func(t *testing.T) {
		t.Parallel()

		f, err := s.Facets(ctx, serverevent.Query{Type: serverevent.TypeForgeCall})

		require.NoError(t, err)
		assert.Equal(t, map[string]int{"user": 2, "auto_merge": 1, "none": 1}, counts(f.Initiator))
	})
	t.Run("window counts the last hour, day and week", func(t *testing.T) {
		t.Parallel()

		f, err := s.Facets(ctx, serverevent.Query{Type: serverevent.TypeForgeCall, Since: t0.Add(-time.Hour)})

		require.NoError(t, err)
		assert.Equal(t, map[string]int{"1h": 2, "24h": 3, "7d": 4}, counts(f.Window))
	})
	t.Run("a chosen value the others rule out stays, with 0", func(t *testing.T) {
		t.Parallel()

		f, err := s.Facets(ctx, serverevent.Query{
			Type: serverevent.TypeForgeCall, Subjects: []string{"merge"}, Repo: "acme/gadgets",
		})

		require.NoError(t, err)
		assert.Equal(t, 0, counts(f.Subject)["merge"])
		assert.Contains(t, counts(f.Subject), "merge")
	})
	for name, q := range map[string]serverevent.Query{
		"severity":  {Subjects: []string{"merge"}, MinSeverity: serverevent.SeverityError},
		"repo":      {Subjects: []string{"merge"}, Repo: "ACME/Gadgets"},
		"initiator": {Subjects: []string{"rerun"}, Initiators: []string{"auto_merge"}},
		"none":      {Subjects: []string{"merge"}, Initiators: []string{"none"}},
	} {
		t.Run("a chosen "+name+" stays, with 0", func(t *testing.T) {
			t.Parallel()

			q.Type = serverevent.TypeForgeCall
			f, err := s.Facets(ctx, q)

			require.NoError(t, err)
			got := map[string]map[string]int{
				"severity": counts(f.Severity), "repo": counts(f.Repo),
				"initiator": counts(f.Initiator), "none": counts(f.Initiator),
			}[name]
			want := map[string]string{"severity": "error", "repo": "ACME/Gadgets", "initiator": "auto_merge", "none": "none"}[name]
			assert.Contains(t, got, want)
			assert.Equal(t, 0, got[want])
		})
	}
}
