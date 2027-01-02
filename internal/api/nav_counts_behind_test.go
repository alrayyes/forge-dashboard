package api

import (
	"encoding/json"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func greenBot() pullRequestView {
	view := pullRequestView{Kind: dashboard.KindDependency}
	view.CI, view.Behind = dashboard.CISuccess, true

	return view
}

// The behind-the-base-branch rule has one implementation (#4990): the Bots menu
// pill's number and each pull request's own fact both read it, so a client
// filters on the server's answer instead of holding a copy.
func TestGreenBehindBase_NamesEachCondition(t *testing.T) {
	t.Parallel()

	cases := map[string]struct {
		change func(*pullRequestView)
		want   bool
	}{
		"a green bot pull request that is behind": {func(*pullRequestView) {}, true},
		"not behind":                   {func(v *pullRequestView) { v.Behind = false }, false},
		"empty, nothing left to merge": {func(v *pullRequestView) { v.Empty = true }, false},
		"a draft":                      {func(v *pullRequestView) { v.Draft = true }, false},
		"hidden":                       {func(v *pullRequestView) { v.Hidden = true }, false},
		"CI failing":                   {func(v *pullRequestView) { v.CI = dashboard.CIFailure }, false},
		"CI pending":                   {func(v *pullRequestView) { v.CI = dashboard.CIPending }, false},
		"a regular pull request":       {func(v *pullRequestView) { v.Kind = dashboard.KindRegular }, false},
		"a release pull request":       {func(v *pullRequestView) { v.Kind = dashboard.KindRelease }, false},
	}
	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			view := greenBot()
			tc.change(&view)
			assert.Equal(t, tc.want, view.countsAsBehind())
		})
	}
}

// The nav counts hold exactly the pull requests whose own facts are true, and
// the facts follow one rule each (#4656).
func TestNavCounts_FactsAreTheSumOfTheirPullRequests(t *testing.T) {
	t.Parallel()

	for _, view := range navCountsFixtureViews() {
		for _, status := range []dashboard.MergeStatus{dashboard.MergeMergeable, dashboard.MergeConflicting} {
			view.MergeStatus = status
			view.NavBehind, view.NavConflict = view.holdsBehind(), view.holdsConflict()
			counts := buildNavCounts([]pullRequestView{view})
			page := map[dashboard.PullRequestKind]kindCount{
				dashboard.KindRegular: counts.PullRequests, dashboard.KindRelease: counts.Releases,
				dashboard.KindDependency: counts.Bots,
			}[view.Kind]
			assert.Equal(t, view.NavBehind, page.BehindBase == 1, "%+v", view)
			assert.Equal(t, view.NavConflict, page.InConflict == 1, "%+v", view)
		}
	}
}

// Behind is the Out of date rule with CI not failing; the chip's green rule
// narrows it, so a green bot one is always behind (#4656).
func TestHoldsBehind_NamesEachCondition(t *testing.T) {
	t.Parallel()

	cases := map[string]struct {
		change func(*pullRequestView)
		want   bool
	}{
		"behind, CI running":     {func(v *pullRequestView) { v.CI = dashboard.CIPending }, true},
		"behind, no checks":      {func(v *pullRequestView) { v.CI = dashboard.CINone }, true},
		"behind, CI failing":     {func(v *pullRequestView) { v.CI = dashboard.CIFailure }, false},
		"held for approval only": {func(v *pullRequestView) { v.CI, v.FailingOnlyForApproval = dashboard.CIFailure, true }, true},
		"not behind":             {func(v *pullRequestView) { v.Behind = false }, false},
		"empty":                  {func(v *pullRequestView) { v.Empty = true }, false},
		"a draft":                {func(v *pullRequestView) { v.Draft = true }, false},
		"hidden":                 {func(v *pullRequestView) { v.Hidden = true }, false},
		"a regular one":          {func(v *pullRequestView) { v.Kind = dashboard.KindRegular }, true},
		"in conflict":            {func(v *pullRequestView) { v.MergeStatus = dashboard.MergeConflicting }, false},
	}
	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			view := greenBot()
			tc.change(&view)
			assert.Equal(t, tc.want, view.holdsBehind())
		})
	}
}

func TestHoldsConflict_NamesEachCondition(t *testing.T) {
	t.Parallel()

	cases := map[string]struct {
		change func(*pullRequestView)
		want   bool
	}{
		"in conflict, CI green":   {func(*pullRequestView) {}, true},
		"in conflict, CI failing": {func(v *pullRequestView) { v.CI = dashboard.CIFailure }, true},
		"mergeable":               {func(v *pullRequestView) { v.MergeStatus = dashboard.MergeMergeable }, false},
		"still checking":          {func(v *pullRequestView) { v.MergeStatus = dashboard.MergeChecking }, false},
		"a draft":                 {func(v *pullRequestView) { v.Draft = true }, false},
		"hidden":                  {func(v *pullRequestView) { v.Hidden = true }, false},
		"empty":                   {func(v *pullRequestView) { v.Empty = true }, true},
	}
	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			view := greenBot()
			view.MergeStatus = dashboard.MergeConflicting
			tc.change(&view)
			assert.Equal(t, tc.want, view.holdsConflict())
		})
	}
}

// The field a client reads must not disappear from the JSON.
func TestGreenBehindBase_IsOnTheWire(t *testing.T) {
	t.Parallel()

	raw, err := json.Marshal(greenBot())
	require.NoError(t, err)
	var got map[string]any
	require.NoError(t, json.Unmarshal(raw, &got))
	assert.Contains(t, got, "greenBehindBase")
}

// The facts the live nav counts read must not disappear from the JSON.
func TestNavFacts_AreOnTheWire(t *testing.T) {
	t.Parallel()

	raw, err := json.Marshal(greenBot())
	require.NoError(t, err)
	var got map[string]any
	require.NoError(t, json.Unmarshal(raw, &got))
	assert.Contains(t, got, "navBehind")
	assert.Contains(t, got, "navConflict")
}
