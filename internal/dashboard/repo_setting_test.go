package dashboard_test

import (
	"context"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
)

func TestRepoSetting_Enabled(t *testing.T) {
	t.Parallel()

	const repo = "forgejo/o/a"
	ignored := map[string]struct{}{repo: {}}
	locked := map[dashboard.Forge]bool{dashboard.ForgeForgejo: true}

	for name, tc := range map[string]struct {
		setting dashboard.RepoSetting
		want    bool
	}{
		"follows a default that is off":          {dashboard.RepoSetting{}, false},
		"follows a default that is on":           {dashboard.RepoSetting{Default: true}, true},
		"own off beats default on":               {dashboard.RepoSetting{Default: true, Own: map[string]bool{repo: false}}, false},
		"own on beats default off":               {dashboard.RepoSetting{Own: map[string]bool{repo: true}}, true},
		"default never turns on an ignored repo": {dashboard.RepoSetting{Default: true, Ignored: ignored}, false},
		"own on holds on an ignored repo":        {dashboard.RepoSetting{Ignored: ignored, Own: map[string]bool{repo: true}}, true},
		"follower is off where locked":           {dashboard.RepoSetting{Default: true, Locked: locked}, false},
		"own on holds where locked":              {dashboard.RepoSetting{Locked: locked, Own: map[string]bool{repo: true}}, true},
		"nothing on for another instance": {
			dashboard.RepoSetting{Default: true, Foreign: map[dashboard.Forge]bool{dashboard.ForgeForgejo: true}, Own: map[string]bool{repo: true}},
			false,
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			assert.Equal(t, tc.want, tc.setting.Enabled(repo))
		})
	}
}

func TestAggregator_Refresh_DefaultOn_UpdatesAFollowingRepoOnly(t *testing.T) {
	t.Parallel()

	src := &fakeBranchUpdaterSource{fakeSource: fakeSource{result: dashboard.Result{ //nolint:modernize // the embedded struct carries other fields
		Health: dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true},
		PullRequests: []dashboard.PullRequest{
			{Forge: dashboard.ForgeGitHub, Repo: "alrayyes/follows", Number: 1, Behind: true},
			{Forge: dashboard.ForgeGitHub, Repo: "alrayyes/own-off", Number: 2, Behind: true},
		},
	}}}
	lister := &ownChoiceLister{
		fakeAutoUpdateBranchLister: &fakeAutoUpdateBranchLister{},
		setting:                    dashboard.RepoSetting{Default: true, Own: map[string]bool{"github/alrayyes/own-off": false}},
	}

	agg := dashboard.NewAggregator([]dashboard.Source{src})
	agg.EnableAutoUpdateBranch(lister)
	agg.Refresh(t.Context())

	assert.Equal(t, []string{"alrayyes/follows#1"}, src.updatedBranches())
}

type ownChoiceLister struct {
	*fakeAutoUpdateBranchLister

	setting dashboard.RepoSetting
}

func (l *ownChoiceLister) AutoUpdateBranchSetting(context.Context) (dashboard.RepoSetting, error) {
	return l.setting, nil
}

type settlingLister struct {
	*fakeAutoUpdateBranchLister

	reads []dashboard.SettledRead
}

func (l *settlingLister) SettleRepoDefaults(_ context.Context, read dashboard.SettledRead) error {
	l.reads = append(l.reads, read)

	return nil
}

func TestAggregator_Refresh_SettlesRepoDefaultsOnlyAfterACompleteRead(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct {
		reachable bool
		want      int
	}{
		"a complete read": {true, 1},
		"a failed forge":  {false, 0},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			src := &fakeSource{result: dashboard.Result{
				Health: dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: tc.reachable},
				Repos:  []dashboard.Repo{{Forge: dashboard.ForgeGitHub, FullName: "alrayyes/a"}},
			}}
			lister := &settlingLister{fakeAutoUpdateBranchLister: &fakeAutoUpdateBranchLister{}}

			agg := dashboard.NewAggregator([]dashboard.Source{src})
			agg.EnableAutoUpdateBranch(lister)
			agg.Refresh(t.Context())

			assert.Len(t, lister.reads, tc.want)
		})
	}
}
