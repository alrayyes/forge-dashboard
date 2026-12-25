package dashboard_test

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// The two page settings: keep every pull request on the Pull requests page, or
// on the Bots page, up to date.

func onPage(number int, edit ...func(*dashboard.PullRequest)) dashboard.PullRequest {
	pr := dashboard.PullRequest{Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a", Number: number, Behind: true}
	for _, f := range edit {
		f(&pr)
	}

	return pr
}

func byDependabot(pr *dashboard.PullRequest) { pr.Author = "dependabot" }
func byRenovate(pr *dashboard.PullRequest)   { pr.Author = "renovate[bot]" }
func asDraft(pr *dashboard.PullRequest)      { pr.Draft = true }
func forARelease(pr *dashboard.PullRequest) {
	pr.Labels = []dashboard.Label{{Name: "autorelease: pending"}}
}

// everyWriter is a source that takes all three writes the pass makes.
type everyWriter struct {
	fakeCommenterAndUpdaterSource
	labeler fakeLabelerAndUpdaterSource
}

func (s *everyWriter) AddLabel(ctx context.Context, owner, name string, number int, label string) error {
	return s.labeler.AddLabel(ctx, owner, name, number, label)
}

func newEveryWriter(prs ...dashboard.PullRequest) *everyWriter {
	src := &everyWriter{}
	src.result = dashboard.Result{
		Health:       dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true},
		PullRequests: prs,
	}

	return src
}

// writes is every write the pass made, whichever kind.
func (s *everyWriter) writes() []string {
	out := s.updatedBranches()
	out = append(out, s.comments()...)

	return append(out, s.labeler.labels()...)
}

func refreshWith(t *testing.T, src dashboard.Source, lister *fakeAutoUpdateBranchLister) *dashboard.Aggregator {
	t.Helper()
	agg := dashboard.NewAggregator([]dashboard.Source{src})
	agg.EnableAutoUpdateBranch(lister)
	agg.Refresh(t.Context())

	return agg
}

func TestAggregator_Refresh_PageSetting_UpdatesEveryPullRequestOnItsPage(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct {
		page dashboard.PageAutoUpdate
		want []string
	}{
		"Pull requests": {
			page: dashboard.PageAutoUpdate{PullRequests: true},
			want: []string{"alrayyes/a#1"},
		},
		"Bots": {
			page: dashboard.PageAutoUpdate{Bots: true},
			want: []string{"alrayyes/a#2: " + dashboard.DependabotRebaseComment, "alrayyes/a#3: rebase"},
		},
		"both off": {},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			src := newEveryWriter(onPage(1), onPage(2, byDependabot), onPage(3, byRenovate))

			// The repository is off, and each pull request is switched off.
			refreshWith(t, src, &fakeAutoUpdateBranchLister{
				page: tc.page,
				overrides: map[string]bool{
					"github/alrayyes/a#1": false, "github/alrayyes/a#2": false, "github/alrayyes/a#3": false,
				},
			})

			assert.ElementsMatch(t, tc.want, src.writes())
		})
	}
}

func TestAggregator_Refresh_PageSetting_LeavesSomeAlone(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct {
		pr      dashboard.PullRequest
		ignored map[string]bool
	}{
		"a draft":                       {pr: onPage(1, asDraft)},
		"a draft from a bot":            {pr: onPage(1, byDependabot, asDraft)},
		"a release-please pull request": {pr: onPage(1, forARelease)},
		"an ignored repository":         {pr: onPage(1), ignored: map[string]bool{"github/alrayyes/a": true}},
		"an ignored repository, a bot":  {pr: onPage(1, byRenovate), ignored: map[string]bool{"github/alrayyes/a": true}},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			src := newEveryWriter(tc.pr)

			refreshWith(t, src, &fakeAutoUpdateBranchLister{
				page: dashboard.PageAutoUpdate{PullRequests: true, Bots: true, Ignored: tc.ignored},
			})

			assert.Empty(t, src.writes())
		})
	}
}

func TestAggregator_Refresh_PageSetting_LeavesDependabotWithoutCommandsAlone(t *testing.T) {
	t.Parallel()

	inner := newEveryWriter(onPage(1, byDependabot))
	src := &blockedCommenterSource{}
	src.result = inner.result

	agg := refreshWith(t, src, &fakeAutoUpdateBranchLister{page: dashboard.PageAutoUpdate{Bots: true}})

	assert.Empty(t, src.comments())
	assert.Empty(t, src.updatedBranches())
	assert.Len(t, agg.Get().PullRequests, 1)
}

func TestAggregator_Refresh_PageSettingUnreadable_CountsAsOff(t *testing.T) {
	t.Parallel()
	src := newEveryWriter(onPage(1))

	refreshWith(t, src, &fakeAutoUpdateBranchLister{
		page:    dashboard.PageAutoUpdate{PullRequests: true},
		pageErr: errors.New("database is locked"),
	})

	assert.Empty(t, src.writes())
}

// Turning the setting off leaves every earlier choice as it was.
func TestAggregator_Refresh_PageSettingTurnedOff_ChoicesAreAsBefore(t *testing.T) {
	t.Parallel()
	src := newEveryWriter(onPage(1))
	lister := &fakeAutoUpdateBranchLister{
		page:      dashboard.PageAutoUpdate{PullRequests: true},
		enabled:   map[string]struct{}{"github/alrayyes/a": {}},
		overrides: map[string]bool{"github/alrayyes/a#1": false},
	}
	agg := refreshWith(t, src, lister)
	require.Len(t, src.writes(), 1)

	lister.page = dashboard.PageAutoUpdate{}
	agg.Refresh(t.Context())

	assert.Len(t, src.writes(), 1, "the pull request's own Off counts again")
	assert.Empty(t, lister.forgotten, "no choice was dropped while the page setting was on")
}

func TestAggregator_WriteSoon_RunsAPassWithoutARefresh(t *testing.T) {
	t.Parallel()
	src := newEveryWriter(onPage(1))
	lister := &fakeAutoUpdateBranchLister{}
	agg := refreshWith(t, src, lister)
	require.Empty(t, src.writes())

	lister.page = dashboard.PageAutoUpdate{PullRequests: true}
	agg.WriteSoon(t.Context())

	assert.Eventually(t, func() bool { return len(src.writes()) == 1 }, time.Second, 5*time.Millisecond)
	assert.Equal(t, 1, src.callCount(), "no forge was read again")
}

func TestPageAutoUpdate_AutoUpdate(t *testing.T) {
	t.Parallel()

	on := dashboard.PageAutoUpdate{PullRequests: true, Bots: true}
	blocked := []dashboard.ForgeHealth{{Forge: dashboard.ForgeGitHub, DependabotCommandsBlocked: "no token"}}
	off := new(false)

	t.Run("says it comes from the page, over the pull request's own Off", func(t *testing.T) {
		t.Parallel()

		got := on.AutoUpdate(onPage(1), nil, nil, false, off)

		assert.Equal(t, dashboard.AutoUpdate{Enabled: true, Source: dashboard.AutoUpdateFromPage}, got)
	})

	t.Run("applies to a pull request that isn't behind", func(t *testing.T) {
		t.Parallel()

		got := on.AutoUpdate(onPage(1, func(p *dashboard.PullRequest) { p.Behind = false }), nil, nil, false, nil)

		assert.Equal(t, dashboard.AutoUpdateFromPage, got.Source)
	})

	t.Run("leaves a release pull request to its own switch", func(t *testing.T) {
		t.Parallel()

		got := on.AutoUpdate(onPage(1, forARelease), nil, nil, true, new(true))

		assert.Equal(t, dashboard.AutoUpdateFromPullRequest, got.Source)
	})

	t.Run("updates an edited Dependabot branch where commands are refused", func(t *testing.T) {
		t.Parallel()
		edited := onPage(1, byDependabot, func(p *dashboard.PullRequest) { p.EditedByOthers = true })

		got := on.AutoUpdate(edited, nil, blocked, false, nil)

		assert.Equal(t, dashboard.AutoUpdateFromPage, got.Source)
	})

	t.Run("leaves another Dependabot pull request where commands are refused", func(t *testing.T) {
		t.Parallel()

		got := on.AutoUpdate(onPage(1, byDependabot), nil, blocked, false, nil)

		assert.Equal(t, dashboard.AutoUpdateFromRepo, got.Source)
		assert.False(t, got.Enabled)
	})
}
