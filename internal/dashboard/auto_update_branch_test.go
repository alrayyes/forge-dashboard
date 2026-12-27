package dashboard_test

import (
	"context"
	"strconv"
	"sync"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// fakeBranchUpdaterSource is fakeSource plus dashboard.BranchUpdater —
// fakeSource itself deliberately doesn't implement it (refresh_repo_test.go
// relies on that to test the "source doesn't support it" fallback), so
// auto-update-branch's own tests get their own fake instead of widening
// the shared one out from under that other test.
type fakeBranchUpdaterSource struct {
	fakeSource

	mu      sync.Mutex
	updated []string // "owner/name#number"
}

func (f *fakeBranchUpdaterSource) UpdateBranch(_ context.Context, owner, name string, number int) (bool, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.updated = append(f.updated, owner+"/"+name+"#"+strconv.Itoa(number))

	return false, nil
}

func (f *fakeBranchUpdaterSource) updatedBranches() []string {
	f.mu.Lock()
	defer f.mu.Unlock()

	return append([]string(nil), f.updated...)
}

// fakeAutoUpdateBranchLister implements dashboard.AutoUpdateBranchLister
// against a fixed, in-memory set — no real settings.Store needed to test
// the Aggregator's own use of it.
type fakeAutoUpdateBranchLister struct {
	enabled       map[string]struct{}
	overrides     map[string]bool // a pull request's own choice, keyed forge/owner/repo#number
	overridesErr  error
	renovateLabel string
	authors       []string
	err           error
	labelErr      error
	forgotten     []string // keys the pass asked to forget
	// forgetBounded is whether the last forget came with a deadline.
	forgetBounded bool
	rebaseBots    map[string]struct{} // repos whose bot pull requests are rebased
	rebaseBotsErr error
	// The two defaults, off unless a test sets one.
	enabledDefault    bool
	rebaseBotsDefault bool
	page              dashboard.PageAutoUpdate // the two page settings
	pageErr           error
}

// PageAutoUpdate makes the fake a dashboard.PageAutoUpdateLister too.
func (f *fakeAutoUpdateBranchLister) PageAutoUpdate(_ context.Context) (dashboard.PageAutoUpdate, error) {
	return f.page, f.pageErr
}

// RebaseBotsSetting makes the fake a dashboard.RebaseBotsLister too.
func (f *fakeAutoUpdateBranchLister) RebaseBotsSetting(_ context.Context) (dashboard.RepoSetting, error) {
	if f.rebaseBotsErr != nil {
		return dashboard.RepoSetting{}, f.rebaseBotsErr
	}
	setting := dashboard.OwnOn(f.rebaseBots)
	setting.Default = f.rebaseBotsDefault

	return setting, nil
}

// ForgetPullRequestAutoUpdates deletes the keys from the choices, as the store
// does, so a later read sees them gone.
func (f *fakeAutoUpdateBranchLister) ForgetPullRequestAutoUpdates(ctx context.Context, keys []string) error {
	_, f.forgetBounded = ctx.Deadline()
	f.forgotten = append(f.forgotten, keys...)
	for _, key := range keys {
		delete(f.overrides, key)
	}

	return nil
}

func (f *fakeAutoUpdateBranchLister) PullRequestAutoUpdates(_ context.Context) (map[string]bool, error) {
	if f.overridesErr != nil {
		return nil, f.overridesErr
	}

	return f.overrides, nil
}

func (f *fakeAutoUpdateBranchLister) RenovateAuthors(_ context.Context) ([]string, error) {
	return f.authors, nil
}

func (f *fakeAutoUpdateBranchLister) AutoUpdateBranchSetting(_ context.Context) (dashboard.RepoSetting, error) {
	if f.err != nil {
		return dashboard.RepoSetting{}, f.err
	}
	setting := dashboard.OwnOn(f.enabled)
	setting.Default = f.enabledDefault

	return setting, nil
}

func (f *fakeAutoUpdateBranchLister) RenovateRebaseLabel(_ context.Context) (string, error) {
	if f.labelErr != nil {
		return "", f.labelErr
	}
	if f.renovateLabel == "" {
		return "rebase", nil
	}

	return f.renovateLabel, nil
}

func TestAggregator_Refresh_BehindPROnEnabledRepo_UpdatesBranch(t *testing.T) {
	t.Parallel()

	src := &fakeBranchUpdaterSource{fakeSource: fakeSource{result: dashboard.Result{ //nolint:modernize // fakeBranchUpdaterSource also carries mu/updated; an unkeyed literal would need every field, not just the embedded one
		Health: dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true},
		PullRequests: []dashboard.PullRequest{
			{Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a", Number: 1, Behind: true},
		},
	}}}
	lister := &fakeAutoUpdateBranchLister{
		enabled: map[string]struct{}{"github/alrayyes/a": {}},
	}

	agg := dashboard.NewAggregator([]dashboard.Source{src})
	agg.EnableAutoUpdateBranch(lister)
	agg.Refresh(t.Context())

	assert.Equal(t, []string{"alrayyes/a#1"}, src.updatedBranches())
}

func TestAggregator_Refresh_PRNotBehind_LeavesItAlone(t *testing.T) {
	t.Parallel()

	src := &fakeBranchUpdaterSource{fakeSource: fakeSource{result: dashboard.Result{ //nolint:modernize // fakeBranchUpdaterSource also carries mu/updated; an unkeyed literal would need every field, not just the embedded one
		Health: dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true},
		PullRequests: []dashboard.PullRequest{
			{Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a", Number: 1, Behind: false},
		},
	}}}
	lister := &fakeAutoUpdateBranchLister{
		enabled: map[string]struct{}{"github/alrayyes/a": {}},
	}

	agg := dashboard.NewAggregator([]dashboard.Source{src})
	agg.EnableAutoUpdateBranch(lister)
	agg.Refresh(t.Context())

	assert.Empty(t, src.updatedBranches())
}

func TestAggregator_Refresh_BehindPROnRepoNotEnabled_LeavesItAlone(t *testing.T) {
	t.Parallel()

	src := &fakeBranchUpdaterSource{fakeSource: fakeSource{result: dashboard.Result{ //nolint:modernize // fakeBranchUpdaterSource also carries mu/updated; an unkeyed literal would need every field, not just the embedded one
		Health: dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true},
		PullRequests: []dashboard.PullRequest{
			{Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a", Number: 1, Behind: true},
		},
	}}}
	lister := &fakeAutoUpdateBranchLister{enabled: map[string]struct{}{}}

	agg := dashboard.NewAggregator([]dashboard.Source{src})
	agg.EnableAutoUpdateBranch(lister)
	agg.Refresh(t.Context())

	assert.Empty(t, src.updatedBranches())
}

func TestAggregator_Refresh_BehindReleasePleasePR_NeverUpdated(t *testing.T) {
	t.Parallel()

	// release-please regenerates its own PR branch and changelog together
	// on every push to the base branch — a generic UpdateBranch call would
	// risk fighting its own next run, and it has no dedicated rebase/label
	// action the way Dependabot and Renovate do (tested separately below),
	// so it's always skipped rather than gated behind a setting.
	src := &fakeBranchUpdaterSource{fakeSource: fakeSource{result: dashboard.Result{ //nolint:modernize // fakeBranchUpdaterSource also carries mu/updated; an unkeyed literal would need every field, not just the embedded one
		Health: dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true},
		PullRequests: []dashboard.PullRequest{
			{Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a", Number: 1, Behind: true, Labels: []dashboard.Label{{Name: "autorelease: pending"}}},
		},
	}}}
	lister := &fakeAutoUpdateBranchLister{
		enabled: map[string]struct{}{"github/alrayyes/a": {}},
	}

	agg := dashboard.NewAggregator([]dashboard.Source{src})
	agg.EnableAutoUpdateBranch(lister)
	agg.Refresh(t.Context())

	assert.Empty(t, src.updatedBranches(), "a release-please pull request must never get the generic UpdateBranch call")
}

func TestAggregator_Refresh_BehindUnlabelledReleasePleasePR_NeverUpdated(t *testing.T) {
	t.Parallel()

	// release-please can fail between opening its pull request and labelling
	// it. The branch name still says whose it is, so the pass leaves it alone
	// the same way it leaves a labelled one.
	src := &fakeBranchUpdaterSource{fakeSource: fakeSource{result: dashboard.Result{ //nolint:modernize // fakeBranchUpdaterSource also carries mu/updated; an unkeyed literal would need every field, not just the embedded one
		Health: dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true},
		PullRequests: []dashboard.PullRequest{
			{Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a", Number: 1, Behind: true, HeadBranch: "release-please--branches--main", BaseBranch: "main"},
		},
	}}}
	lister := &fakeAutoUpdateBranchLister{
		enabled: map[string]struct{}{"github/alrayyes/a": {}},
	}

	agg := dashboard.NewAggregator([]dashboard.Source{src})
	agg.EnableAutoUpdateBranch(lister)
	agg.Refresh(t.Context())

	assert.Empty(t, src.updatedBranches(), "an unlabelled release-please pull request must never get the generic UpdateBranch call")
}

func TestAggregator_Refresh_BehindDraftReleasePR_WithItsOwnSwitchOn_NeverUpdated(t *testing.T) {
	t.Parallel()

	src := &fakeBranchUpdaterSource{fakeSource: fakeSource{result: dashboard.Result{ //nolint:modernize // fakeBranchUpdaterSource also carries mu/updated; an unkeyed literal would need every field, not just the embedded one
		Health: dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true},
		PullRequests: []dashboard.PullRequest{
			{Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a", Number: 1, Behind: true, Draft: true, Labels: []dashboard.Label{{Name: "autorelease: pending"}}},
		},
	}}}
	lister := &fakeAutoUpdateBranchLister{overrides: map[string]bool{"github/alrayyes/a#1": true}}

	agg := dashboard.NewAggregator([]dashboard.Source{src})
	agg.EnableAutoUpdateBranch(lister)
	agg.Refresh(t.Context())

	assert.Empty(t, src.updatedBranches(), "a draft is never updated, whatever its own switch says")
}

func TestAggregator_Refresh_BehindDraftPR_NeverUpdated(t *testing.T) {
	t.Parallel()

	// Nothing can be done with a draft (#791), and updating its branch
	// would push to a branch its author is still working on.
	src := &fakeBranchUpdaterSource{fakeSource: fakeSource{result: dashboard.Result{ //nolint:modernize // fakeBranchUpdaterSource also carries mu/updated; an unkeyed literal would need every field, not just the embedded one
		Health: dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true},
		PullRequests: []dashboard.PullRequest{
			{Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a", Number: 1, Behind: true, Draft: true},
		},
	}}}
	lister := &fakeAutoUpdateBranchLister{
		enabled: map[string]struct{}{"github/alrayyes/a": {}},
	}

	agg := dashboard.NewAggregator([]dashboard.Source{src})
	agg.EnableAutoUpdateBranch(lister)
	agg.Refresh(t.Context())

	assert.Empty(t, src.updatedBranches(), "a draft pull request must never get its branch updated")
}

func TestAggregator_Refresh_NoAutoUpdateEnabled_NeverCallsLister(t *testing.T) {
	t.Parallel()

	src := &fakeBranchUpdaterSource{fakeSource: fakeSource{result: dashboard.Result{ //nolint:modernize // fakeBranchUpdaterSource also carries mu/updated; an unkeyed literal would need every field, not just the embedded one
		Health: dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true},
		PullRequests: []dashboard.PullRequest{
			{Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a", Number: 1, Behind: true},
		},
	}}}

	// EnableAutoUpdateBranch never called — same as every Aggregator
	// before #365, and Service's own construction when no
	// AutoUpdateBranchLister is configured.
	agg := dashboard.NewAggregator([]dashboard.Source{src})
	agg.Refresh(t.Context())

	assert.Empty(t, src.updatedBranches())
}

// fakeCommenterAndUpdaterSource is fakeBranchUpdaterSource plus
// dashboard.PullRequestCommenter — the shape github.Client has, and what the
// Dependabot auto-rebase/recreate tests need since they exercise both
// UpdateBranch (a mixed-in non-Dependabot PR) and CommentPullRequest
// (the Dependabot PR itself) against the same source.
type fakeCommenterAndUpdaterSource struct {
	fakeBranchUpdaterSource

	commentMu  sync.Mutex
	commented  []string // "owner/name#number: body"
	commentErr error
}

func (f *fakeCommenterAndUpdaterSource) CommentPullRequest(_ context.Context, owner, name string, number int, body string) error {
	f.commentMu.Lock()
	defer f.commentMu.Unlock()
	f.commented = append(f.commented, owner+"/"+name+"#"+strconv.Itoa(number)+": "+body)

	return f.commentErr
}

func (f *fakeCommenterAndUpdaterSource) comments() []string {
	f.commentMu.Lock()
	defer f.commentMu.Unlock()

	return append([]string(nil), f.commented...)
}

// fakeLabelerAndUpdaterSource is fakeBranchUpdaterSource plus
// dashboard.PullRequestLabeler — the shape both forges' clients have, and
// what the Renovate auto-rebase-label tests need since they exercise both
// UpdateBranch (a mixed-in non-Renovate PR) and AddLabel (the Renovate PR
// itself) against the same source.
type fakeLabelerAndUpdaterSource struct {
	fakeBranchUpdaterSource

	labelMu  sync.Mutex
	labeled  []string // "owner/name#number: label"
	labelErr error
}

func (f *fakeLabelerAndUpdaterSource) AddLabel(_ context.Context, owner, name string, number int, label string) error {
	f.labelMu.Lock()
	defer f.labelMu.Unlock()
	f.labeled = append(f.labeled, owner+"/"+name+"#"+strconv.Itoa(number)+": "+label)

	return f.labelErr
}

func (f *fakeLabelerAndUpdaterSource) labels() []string {
	f.labelMu.Lock()
	defer f.labelMu.Unlock()

	return append([]string(nil), f.labeled...)
}

func TestAggregator_Refresh_BehindDependabotPR_PostsRebaseComment(t *testing.T) {
	t.Parallel()

	src := &fakeCommenterAndUpdaterSource{fakeBranchUpdaterSource: fakeBranchUpdaterSource{fakeSource: fakeSource{result: dashboard.Result{ //nolint:modernize // fakeCommenterAndUpdaterSource also carries commentMu/commented; an unkeyed literal would need every field, not just the embedded one
		Health: dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true},
		PullRequests: []dashboard.PullRequest{
			{Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a", Number: 1, Behind: true, Author: "dependabot"},
		},
	}}}}
	lister := &fakeAutoUpdateBranchLister{
		enabled: map[string]struct{}{"github/alrayyes/a": {}},
	}

	agg := dashboard.NewAggregator([]dashboard.Source{src})
	agg.EnableAutoUpdateBranch(lister)
	agg.Refresh(t.Context())

	assert.Equal(t, []string{"alrayyes/a#1: " + dashboard.DependabotRebaseComment}, src.comments())
}

func TestAggregator_Refresh_BehindDependabotPRRESTAuthorForm_PostsRebaseComment(t *testing.T) {
	t.Parallel()

	// GraphQL's Actor.login comes back as the bare app slug ("dependabot"),
	// while the REST pulls/issues endpoints append "[bot]"
	// ("dependabot[bot]") — the same account-shape split #522 fixed for
	// Dependabot detection generally, exercised here against the actual
	// auto-rebase path rather than a removed standalone helper.
	src := &fakeCommenterAndUpdaterSource{fakeBranchUpdaterSource: fakeBranchUpdaterSource{fakeSource: fakeSource{result: dashboard.Result{ //nolint:modernize // fakeCommenterAndUpdaterSource also carries commentMu/commented; an unkeyed literal would need every field, not just the embedded one
		Health: dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true},
		PullRequests: []dashboard.PullRequest{
			{Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a", Number: 1, Behind: true, Author: "dependabot[bot]"},
		},
	}}}}
	lister := &fakeAutoUpdateBranchLister{
		enabled: map[string]struct{}{"github/alrayyes/a": {}},
	}

	agg := dashboard.NewAggregator([]dashboard.Source{src})
	agg.EnableAutoUpdateBranch(lister)
	agg.Refresh(t.Context())

	assert.Equal(t, []string{"alrayyes/a#1: " + dashboard.DependabotRebaseComment}, src.comments())
}

func TestAggregator_Refresh_BehindDependabotPR_NeverCallsUpdateBranch(t *testing.T) {
	t.Parallel()

	src := &fakeCommenterAndUpdaterSource{fakeBranchUpdaterSource: fakeBranchUpdaterSource{fakeSource: fakeSource{result: dashboard.Result{ //nolint:modernize // fakeCommenterAndUpdaterSource also carries commentMu/commented; an unkeyed literal would need every field, not just the embedded one
		Health: dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true},
		PullRequests: []dashboard.PullRequest{
			{Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a", Number: 1, Behind: true, Author: "dependabot"},
		},
	}}}}
	lister := &fakeAutoUpdateBranchLister{
		enabled: map[string]struct{}{"github/alrayyes/a": {}},
	}

	agg := dashboard.NewAggregator([]dashboard.Source{src})
	agg.EnableAutoUpdateBranch(lister)
	agg.Refresh(t.Context())

	assert.Empty(t, src.updatedBranches(), "a Dependabot PR must go through its own rebase comment, not the generic UpdateBranch")
}

func TestAggregator_Refresh_DependabotRebaseThenCIFails_PostsRecreateOnce(t *testing.T) {
	t.Parallel()

	src := &fakeCommenterAndUpdaterSource{fakeBranchUpdaterSource: fakeBranchUpdaterSource{fakeSource: fakeSource{result: dashboard.Result{ //nolint:modernize // fakeCommenterAndUpdaterSource also carries commentMu/commented; an unkeyed literal would need every field, not just the embedded one
		Health: dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true},
		PullRequests: []dashboard.PullRequest{
			{Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a", Number: 1, Behind: true, Author: "dependabot", CI: dashboard.CIPending},
		},
	}}}}
	lister := &fakeAutoUpdateBranchLister{
		enabled: map[string]struct{}{"github/alrayyes/a": {}},
	}

	agg := dashboard.NewAggregator([]dashboard.Source{src})
	agg.EnableAutoUpdateBranch(lister)
	agg.Refresh(t.Context())

	// Dependabot pushed its own rebase commit: no longer behind, but that
	// commit's own CI has now failed.
	src.result.PullRequests = []dashboard.PullRequest{
		{Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a", Number: 1, Behind: false, Author: "dependabot", CI: dashboard.CIFailure},
	}
	agg.Refresh(t.Context())

	// A third refresh, still failing, must not post a second recreate.
	agg.Refresh(t.Context())

	assert.Equal(t, []string{
		"alrayyes/a#1: " + dashboard.DependabotRebaseComment,
		"alrayyes/a#1: " + dashboard.DependabotRecreateComment,
	}, src.comments())
}

func TestAggregator_Refresh_DependabotRebaseThenHeldForApproval_WaitsThenRecreatesOnRealFailure(t *testing.T) {
	t.Parallel()

	src := &fakeCommenterAndUpdaterSource{fakeBranchUpdaterSource: fakeBranchUpdaterSource{fakeSource: fakeSource{result: dashboard.Result{ //nolint:modernize // fakeCommenterAndUpdaterSource also carries commentMu/commented; an unkeyed literal would need every field, not just the embedded one
		Health: dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true},
		PullRequests: []dashboard.PullRequest{
			{Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a", Number: 1, Behind: true, Author: "dependabot", CI: dashboard.CIPending},
		},
	}}}}
	lister := &fakeAutoUpdateBranchLister{
		enabled: map[string]struct{}{"github/alrayyes/a": {}},
	}

	agg := dashboard.NewAggregator([]dashboard.Source{src})
	agg.EnableAutoUpdateBranch(lister)
	agg.Refresh(t.Context())

	// The rebase's CI shows failure only because a workflow waits for a person
	// to approve it. That is not a failure to recreate over (#1946).
	src.result.PullRequests = []dashboard.PullRequest{
		{Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a", Number: 1, Author: "dependabot", CI: dashboard.CIFailure, FailingOnlyForApproval: true},
	}
	agg.Refresh(t.Context())
	assert.Equal(t, []string{"alrayyes/a#1: " + dashboard.DependabotRebaseComment}, src.comments(),
		"a held workflow is waited on, not recreated")

	// Still watched: a real failure after the approval does get its recreate.
	src.result.PullRequests = []dashboard.PullRequest{
		{Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a", Number: 1, Author: "dependabot", CI: dashboard.CIFailure},
	}
	agg.Refresh(t.Context())
	assert.Equal(t, []string{
		"alrayyes/a#1: " + dashboard.DependabotRebaseComment,
		"alrayyes/a#1: " + dashboard.DependabotRecreateComment,
	}, src.comments())
}

func TestAggregator_Refresh_DependabotRebaseThenCISucceeds_NeverRecreates(t *testing.T) {
	t.Parallel()

	src := &fakeCommenterAndUpdaterSource{fakeBranchUpdaterSource: fakeBranchUpdaterSource{fakeSource: fakeSource{result: dashboard.Result{ //nolint:modernize // fakeCommenterAndUpdaterSource also carries commentMu/commented; an unkeyed literal would need every field, not just the embedded one
		Health: dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true},
		PullRequests: []dashboard.PullRequest{
			{Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a", Number: 1, Behind: true, Author: "dependabot", CI: dashboard.CIPending},
		},
	}}}}
	lister := &fakeAutoUpdateBranchLister{
		enabled: map[string]struct{}{"github/alrayyes/a": {}},
	}

	agg := dashboard.NewAggregator([]dashboard.Source{src})
	agg.EnableAutoUpdateBranch(lister)
	agg.Refresh(t.Context())

	src.result.PullRequests = []dashboard.PullRequest{
		{Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a", Number: 1, Behind: false, Author: "dependabot", CI: dashboard.CISuccess},
	}
	agg.Refresh(t.Context())

	assert.Equal(t, []string{"alrayyes/a#1: " + dashboard.DependabotRebaseComment}, src.comments())
}

func TestAggregator_Refresh_DependabotRebaseStillPending_DoesNotRecreateYet(t *testing.T) {
	t.Parallel()

	src := &fakeCommenterAndUpdaterSource{fakeBranchUpdaterSource: fakeBranchUpdaterSource{fakeSource: fakeSource{result: dashboard.Result{ //nolint:modernize // fakeCommenterAndUpdaterSource also carries commentMu/commented; an unkeyed literal would need every field, not just the embedded one
		Health: dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true},
		PullRequests: []dashboard.PullRequest{
			{Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a", Number: 1, Behind: true, Author: "dependabot", CI: dashboard.CIPending},
		},
	}}}}
	lister := &fakeAutoUpdateBranchLister{
		enabled: map[string]struct{}{"github/alrayyes/a": {}},
	}

	agg := dashboard.NewAggregator([]dashboard.Source{src})
	agg.EnableAutoUpdateBranch(lister)
	agg.Refresh(t.Context())

	// Dependabot's own rebase commit landed (no longer behind), but that
	// commit's checks haven't finished yet — must not treat "not yet
	// resolved" as "failed".
	src.result.PullRequests = []dashboard.PullRequest{
		{Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a", Number: 1, Behind: false, Author: "dependabot", CI: dashboard.CIPending},
	}
	agg.Refresh(t.Context())

	assert.Equal(t, []string{"alrayyes/a#1: " + dashboard.DependabotRebaseComment}, src.comments())
}

// TestAggregator_Refresh_DependabotRebaseSilentlyFails_DoesNotRepostForever
// reproduces the live incident against alrayyes/forgejo-time-sync#77: a
// token/App install with no push access on the repo means Dependabot
// answers "@dependabot rebase" with "Sorry, only users with push access
// can use that command." and never actually rebases anything — CI on the
// existing commit was already CIPending (no push, no new commit, no new
// check run), and the pull request stays Behind forever. Confirmed live:
// 670 rebase comments over 4+ hours, one per webhook-triggered refresh,
// because nothing checked whether this exact pull request was already
// being watched before asking Dependabot again.
func TestAggregator_Refresh_DependabotRebaseSilentlyFails_DoesNotRepostForever(t *testing.T) {
	t.Parallel()

	src := &fakeCommenterAndUpdaterSource{fakeBranchUpdaterSource: fakeBranchUpdaterSource{fakeSource: fakeSource{result: dashboard.Result{ //nolint:modernize // fakeCommenterAndUpdaterSource also carries commentMu/commented; an unkeyed literal would need every field, not just the embedded one
		Health: dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true},
		PullRequests: []dashboard.PullRequest{
			{Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a", Number: 1, Behind: true, Author: "dependabot", CI: dashboard.CIPending},
		},
	}}}}
	lister := &fakeAutoUpdateBranchLister{
		enabled: map[string]struct{}{"github/alrayyes/a": {}},
	}

	agg := dashboard.NewAggregator([]dashboard.Source{src})
	agg.EnableAutoUpdateBranch(lister)

	// Every one of these refreshes sees the exact same still-behind,
	// still-pending pull request — the real shape of a rebase Dependabot
	// silently refuses, over however many webhook-triggered or polled
	// refreshes follow.
	for range 5 {
		agg.Refresh(t.Context())
	}

	assert.Equal(t, []string{"alrayyes/a#1: " + dashboard.DependabotRebaseComment}, src.comments())
}

// TestAggregator_Refresh_DependabotRefusesRecreate_DoesNotRebaseAgain
// reproduces #660: after a recreate clears the watch the pull request is
// still Behind (Dependabot refused both commands), and the next refresh
// used to post a rebase again, forever.
func TestAggregator_Refresh_DependabotRefusesRecreate_DoesNotRebaseAgain(t *testing.T) {
	t.Parallel()

	src := &fakeCommenterAndUpdaterSource{fakeBranchUpdaterSource: fakeBranchUpdaterSource{fakeSource: fakeSource{result: dashboard.Result{ //nolint:modernize // see above
		Health: dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true},
		PullRequests: []dashboard.PullRequest{
			{Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a", Number: 1, Behind: true, Author: "dependabot", CI: dashboard.CIPending},
		},
	}}}}
	lister := &fakeAutoUpdateBranchLister{
		enabled: map[string]struct{}{"github/alrayyes/a": {}},
	}

	agg := dashboard.NewAggregator([]dashboard.Source{src})
	agg.EnableAutoUpdateBranch(lister)
	agg.Refresh(t.Context())

	src.result.PullRequests[0].CI = dashboard.CIFailure
	for range 5 {
		agg.Refresh(t.Context())
	}

	assert.Equal(t, []string{
		"alrayyes/a#1: " + dashboard.DependabotRebaseComment,
		"alrayyes/a#1: " + dashboard.DependabotRecreateComment,
	}, src.comments())
}

// A rebase that worked clears Behind, so a later Behind is a new request.
func TestAggregator_Refresh_DependabotBehindAgainAfterSuccessfulRebase_RebasesAgain(t *testing.T) {
	t.Parallel()

	src := &fakeCommenterAndUpdaterSource{fakeBranchUpdaterSource: fakeBranchUpdaterSource{fakeSource: fakeSource{result: dashboard.Result{ //nolint:modernize // see above
		Health: dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true},
		PullRequests: []dashboard.PullRequest{
			{Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a", Number: 1, Behind: true, Author: "dependabot", CI: dashboard.CIPending},
		},
	}}}}
	lister := &fakeAutoUpdateBranchLister{
		enabled: map[string]struct{}{"github/alrayyes/a": {}},
	}

	agg := dashboard.NewAggregator([]dashboard.Source{src})
	agg.EnableAutoUpdateBranch(lister)
	agg.Refresh(t.Context())

	src.result.PullRequests[0].Behind = false
	src.result.PullRequests[0].CI = dashboard.CISuccess
	agg.Refresh(t.Context())

	src.result.PullRequests[0].Behind = true
	agg.Refresh(t.Context())

	assert.Equal(t, []string{
		"alrayyes/a#1: " + dashboard.DependabotRebaseComment,
		"alrayyes/a#1: " + dashboard.DependabotRebaseComment,
	}, src.comments())
}

func TestAggregator_Refresh_DependabotPRClosedAfterRebase_StopsWatchingWithoutRecreate(t *testing.T) {
	t.Parallel()

	src := &fakeCommenterAndUpdaterSource{fakeBranchUpdaterSource: fakeBranchUpdaterSource{fakeSource: fakeSource{result: dashboard.Result{ //nolint:modernize // fakeCommenterAndUpdaterSource also carries commentMu/commented; an unkeyed literal would need every field, not just the embedded one
		Health: dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true},
		PullRequests: []dashboard.PullRequest{
			{Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a", Number: 1, Behind: true, Author: "dependabot", CI: dashboard.CIPending},
		},
	}}}}
	lister := &fakeAutoUpdateBranchLister{
		enabled: map[string]struct{}{"github/alrayyes/a": {}},
	}

	agg := dashboard.NewAggregator([]dashboard.Source{src})
	agg.EnableAutoUpdateBranch(lister)
	agg.Refresh(t.Context())

	// Merged or closed before its rebase's CI ever resolved.
	src.result.PullRequests = nil
	agg.Refresh(t.Context())

	assert.Equal(t, []string{"alrayyes/a#1: " + dashboard.DependabotRebaseComment}, src.comments())
}

func TestAggregator_Refresh_ListerErrors_RefreshStillSucceeds(t *testing.T) {
	t.Parallel()

	src := &fakeSource{result: dashboard.Result{
		Health: dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true},
	}}
	lister := &fakeAutoUpdateBranchLister{err: assert.AnError}

	agg := dashboard.NewAggregator([]dashboard.Source{src})
	agg.EnableAutoUpdateBranch(lister)

	require.NotPanics(t, func() { agg.Refresh(t.Context()) })
	assert.True(t, agg.Get().Forges[0].Reachable, "a lister failure must not corrupt the snapshot it has nothing to do with")
}

func TestAggregator_Refresh_BehindRenovatePR_AddsRebaseLabelInsteadOfUpdatingBranch(t *testing.T) {
	t.Parallel()

	src := &fakeLabelerAndUpdaterSource{fakeBranchUpdaterSource: fakeBranchUpdaterSource{fakeSource: fakeSource{result: dashboard.Result{ //nolint:modernize // fakeLabelerAndUpdaterSource also carries labelMu/labeled; an unkeyed literal would need every field, not just the embedded one
		Health: dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true},
		PullRequests: []dashboard.PullRequest{
			{Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a", Number: 1, Behind: true, Author: "renovate"},
		},
	}}}}
	lister := &fakeAutoUpdateBranchLister{
		enabled:       map[string]struct{}{"github/alrayyes/a": {}},
		renovateLabel: "needs-rebase",
	}

	agg := dashboard.NewAggregator([]dashboard.Source{src})
	agg.EnableAutoUpdateBranch(lister)
	agg.Refresh(t.Context())

	assert.Equal(t, []string{"alrayyes/a#1: needs-rebase"}, src.labels())
	assert.Empty(t, src.updatedBranches(), "a Renovate PR must go through AddLabel, never the generic UpdateBranch")
}

func TestAggregator_Refresh_BehindRenovatePROnForgejo_AddsRebaseLabelInsteadOfUpdatingBranch(t *testing.T) {
	t.Parallel()

	src := &fakeLabelerAndUpdaterSource{fakeBranchUpdaterSource: fakeBranchUpdaterSource{fakeSource: fakeSource{result: dashboard.Result{ //nolint:modernize // fakeLabelerAndUpdaterSource also carries labelMu/labeled; an unkeyed literal would need every field, not just the embedded one
		Health: dashboard.ForgeHealth{Forge: dashboard.ForgeForgejo, Reachable: true},
		PullRequests: []dashboard.PullRequest{
			{Forge: dashboard.ForgeForgejo, Repo: "alrayyes/a", Number: 1, Behind: true, Author: "renovate[bot]"},
		},
	}}}}
	lister := &fakeAutoUpdateBranchLister{
		enabled:       map[string]struct{}{"forgejo/alrayyes/a": {}},
		renovateLabel: "rebase",
	}

	agg := dashboard.NewAggregator([]dashboard.Source{src})
	agg.EnableAutoUpdateBranch(lister)
	agg.Refresh(t.Context())

	assert.Equal(t, []string{"alrayyes/a#1: rebase"}, src.labels())
	assert.Empty(t, src.updatedBranches())
}

func TestAggregator_Refresh_BehindPRFromAConfiguredRenovateAuthor_AddsRebaseLabel(t *testing.T) {
	t.Parallel()

	src := &fakeLabelerAndUpdaterSource{fakeBranchUpdaterSource: fakeBranchUpdaterSource{fakeSource: fakeSource{result: dashboard.Result{ //nolint:modernize // see the Renovate tests above
		Health: dashboard.ForgeHealth{Forge: dashboard.ForgeForgejo, Reachable: true},
		PullRequests: []dashboard.PullRequest{
			{Forge: dashboard.ForgeForgejo, Repo: "alrayyes/a", Number: 1, Behind: true, Author: "mend-bot"},
		},
	}}}}
	lister := &fakeAutoUpdateBranchLister{
		enabled: map[string]struct{}{"forgejo/alrayyes/a": {}},
		authors: []string{"mend-bot"},
	}

	agg := dashboard.NewAggregator([]dashboard.Source{src})
	agg.EnableAutoUpdateBranch(lister)
	agg.Refresh(t.Context())

	assert.Equal(t, []string{"alrayyes/a#1: rebase"}, src.labels())
	assert.Empty(t, src.updatedBranches())
}

func TestAggregator_Refresh_BehindRenovatePR_LabelFailureIsLoggedNotFatal(t *testing.T) {
	t.Parallel()

	src := &fakeLabelerAndUpdaterSource{
		result: dashboard.Result{
			Health: dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true},
			PullRequests: []dashboard.PullRequest{
				{Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a", Number: 1, Behind: true, Author: "renovate"},
			},
		},
		labelErr: assert.AnError,
	}
	lister := &fakeAutoUpdateBranchLister{
		enabled: map[string]struct{}{"github/alrayyes/a": {}},
	}

	agg := dashboard.NewAggregator([]dashboard.Source{src})
	agg.EnableAutoUpdateBranch(lister)

	require.NotPanics(t, func() { agg.Refresh(t.Context()) })
	assert.True(t, agg.Get().Forges[0].Reachable, "an AddLabel failure must not corrupt the snapshot it has nothing to do with")
}

func TestAggregator_Refresh_BehindNonRenovatePR_UnchangedBehavior(t *testing.T) {
	t.Parallel()

	src := &fakeLabelerAndUpdaterSource{fakeBranchUpdaterSource: fakeBranchUpdaterSource{fakeSource: fakeSource{result: dashboard.Result{ //nolint:modernize // fakeLabelerAndUpdaterSource also carries labelMu/labeled; an unkeyed literal would need every field, not just the embedded one
		Health: dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true},
		PullRequests: []dashboard.PullRequest{
			{Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a", Number: 1, Behind: true},
		},
	}}}}
	lister := &fakeAutoUpdateBranchLister{
		enabled: map[string]struct{}{"github/alrayyes/a": {}},
	}

	agg := dashboard.NewAggregator([]dashboard.Source{src})
	agg.EnableAutoUpdateBranch(lister)
	agg.Refresh(t.Context())

	assert.Equal(t, []string{"alrayyes/a#1"}, src.updatedBranches())
	assert.Empty(t, src.labels())
}

// blockedCommenterSource is a commenter whose forge says Dependabot would
// refuse its comments (a GitHub App with no personal token saved, #666).
type blockedCommenterSource struct {
	fakeCommenterAndUpdaterSource
}

func (*blockedCommenterSource) DependabotCommandsBlockedReason() string {
	return "Dependabot ignores GitHub Apps"
}

func TestAggregator_Refresh_DependabotCommandsBlocked_PostsNothing(t *testing.T) {
	t.Parallel()

	src := &blockedCommenterSource{fakeCommenterAndUpdaterSource{fakeBranchUpdaterSource: fakeBranchUpdaterSource{fakeSource: fakeSource{result: dashboard.Result{ //nolint:modernize // see above
		Health: dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true},
		PullRequests: []dashboard.PullRequest{
			{Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a", Number: 1, Behind: true, Author: "dependabot", CI: dashboard.CIPending},
		},
	}}}}}
	lister := &fakeAutoUpdateBranchLister{
		enabled: map[string]struct{}{"github/alrayyes/a": {}},
	}

	agg := dashboard.NewAggregator([]dashboard.Source{src})
	agg.EnableAutoUpdateBranch(lister)
	agg.Refresh(t.Context())

	assert.Empty(t, src.comments())
	require.Len(t, agg.Get().Forges, 1)
	assert.Equal(t, "Dependabot ignores GitHub Apps", agg.Get().Forges[0].DependabotCommandsBlocked)
}

func TestAggregator_Refresh_DependabotCommandsBlocked_ListsTheBlockOnTheForge(t *testing.T) {
	t.Parallel()

	src := &blockedCommenterSource{fakeCommenterAndUpdaterSource{fakeBranchUpdaterSource: fakeBranchUpdaterSource{fakeSource: fakeSource{result: dashboard.Result{ //nolint:modernize // see above
		Health: dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true},
	}}}}}

	agg := dashboard.NewAggregator([]dashboard.Source{src})
	agg.Refresh(t.Context())

	require.Len(t, agg.Get().Forges, 1)
	assert.Equal(t, []dashboard.Blocked{
		{Code: dashboard.ActionDependabotUnavailable, Message: "Dependabot ignores GitHub Apps"},
	}, agg.Get().Forges[0].Blocks)
}

func TestAggregator_Refresh_DependabotCommandsAllowed_OmitsBlocks(t *testing.T) {
	t.Parallel()

	src := &fakeSource{result: dashboard.Result{
		Health: dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true},
	}}

	agg := dashboard.NewAggregator([]dashboard.Source{src})
	agg.Refresh(t.Context())

	require.Len(t, agg.Get().Forges, 1)
	assert.Empty(t, agg.Get().Forges[0].Blocks)
}

// A rebase whose only run was cancelled hasn't failed, so Dependabot's pull
// request is not recreated over it. It stays watched, and a later real failure
// still gets its recreate (#3301).
func TestAggregator_Refresh_DependabotRebaseThenOnlyCancelled_WaitsThenRecreatesOnRealFailure(t *testing.T) {
	t.Parallel()

	src := &fakeCommenterAndUpdaterSource{fakeBranchUpdaterSource: fakeBranchUpdaterSource{fakeSource: fakeSource{result: dashboard.Result{ //nolint:modernize // see the neighbouring tests: the wrapper carries more fields than the embedded one
		Health: dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true},
		PullRequests: []dashboard.PullRequest{
			{Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a", Number: 1, Behind: true, Author: "dependabot", CI: dashboard.CIPending},
		},
	}}}}
	lister := &fakeAutoUpdateBranchLister{
		enabled: map[string]struct{}{"github/alrayyes/a": {}},
	}

	agg := dashboard.NewAggregator([]dashboard.Source{src})
	agg.EnableAutoUpdateBranch(lister)
	agg.Refresh(t.Context())

	src.result.PullRequests = []dashboard.PullRequest{
		{Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a", Number: 1, Author: "dependabot", CI: dashboard.CICancelled},
	}
	agg.Refresh(t.Context())
	assert.Equal(t, []string{"alrayyes/a#1: " + dashboard.DependabotRebaseComment}, src.comments(),
		"a cancelled-only head is waited on, not recreated")

	src.result.PullRequests = []dashboard.PullRequest{
		{Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a", Number: 1, Author: "dependabot", CI: dashboard.CIFailure},
	}
	agg.Refresh(t.Context())
	assert.Equal(t, []string{
		"alrayyes/a#1: " + dashboard.DependabotRebaseComment,
		"alrayyes/a#1: " + dashboard.DependabotRecreateComment,
	}, src.comments())
}

// Checks that had already failed say nothing about a rebase Dependabot hasn't
// pushed yet, so only the checks of a new head can ask for a recreate (#8610).
func TestAggregator_Refresh_DependabotChecksAlreadyFailing_WaitsForTheRebasedHead(t *testing.T) {
	t.Parallel()

	src := &fakeCommenterAndUpdaterSource{fakeBranchUpdaterSource: fakeBranchUpdaterSource{fakeSource: fakeSource{result: dashboard.Result{ //nolint:modernize // see the neighbouring tests: the wrapper carries more fields than the embedded one
		Health: dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true},
		PullRequests: []dashboard.PullRequest{
			{Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a", Number: 1, Behind: true, Author: "dependabot", CI: dashboard.CIFailure, HeadSHA: "before"},
		},
	}}}}
	lister := &fakeAutoUpdateBranchLister{
		enabled: map[string]struct{}{"github/alrayyes/a": {}},
	}

	agg := dashboard.NewAggregator([]dashboard.Source{src})
	agg.EnableAutoUpdateBranch(lister)
	agg.Refresh(t.Context())
	agg.Refresh(t.Context())

	assert.Equal(t, []string{"alrayyes/a#1: " + dashboard.DependabotRebaseComment}, src.comments(),
		"the old head's failure is not the rebase's")

	src.result.PullRequests = []dashboard.PullRequest{
		{Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a", Number: 1, Author: "dependabot", CI: dashboard.CIFailure, HeadSHA: "after"},
	}
	agg.Refresh(t.Context())

	assert.Equal(t, []string{
		"alrayyes/a#1: " + dashboard.DependabotRebaseComment,
		"alrayyes/a#1: " + dashboard.DependabotRecreateComment,
	}, src.comments())
}

// Dependabot refuses a rebase on a branch someone else committed to, so
// auto-update uses the forge's own branch update there and never posts a
// command that can only be refused (#4023).
func TestAggregator_Refresh_BehindEditedDependabotPR_UpdatesBranchAndPostsNoComment(t *testing.T) {
	t.Parallel()

	src := &fakeCommenterAndUpdaterSource{fakeBranchUpdaterSource: fakeBranchUpdaterSource{fakeSource: fakeSource{result: dashboard.Result{ //nolint:modernize // fakeCommenterAndUpdaterSource also carries commentMu/commented; an unkeyed literal would need every field, not just the embedded one
		Health: dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true},
		PullRequests: []dashboard.PullRequest{
			{Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a", Number: 1, Behind: true, Author: "dependabot", EditedByOthers: true},
		},
	}}}}
	lister := &fakeAutoUpdateBranchLister{
		enabled: map[string]struct{}{"github/alrayyes/a": {}},
	}

	agg := dashboard.NewAggregator([]dashboard.Source{src})
	agg.EnableAutoUpdateBranch(lister)
	agg.Refresh(t.Context())

	assert.Empty(t, src.comments())
	assert.Equal(t, []string{"alrayyes/a#1"}, src.updatedBranches())
}

func TestAggregator_Refresh_BehindQueuedPR_NeverUpdated(t *testing.T) {
	t.Parallel()

	// A new commit would take it out of the merge queue (#8765).
	src := &fakeBranchUpdaterSource{fakeSource: fakeSource{result: dashboard.Result{ //nolint:modernize // fakeBranchUpdaterSource also carries mu/updated; an unkeyed literal would need every field, not just the embedded one
		Health: dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true},
		PullRequests: []dashboard.PullRequest{
			{Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a", Number: 1, Behind: true, MergeQueuePlace: &dashboard.MergeQueuePlace{State: dashboard.MergeQueueQueued, Position: 1}},
		},
	}}}
	lister := &fakeAutoUpdateBranchLister{
		enabled: map[string]struct{}{"github/alrayyes/a": {}},
	}

	agg := dashboard.NewAggregator([]dashboard.Source{src})
	agg.EnableAutoUpdateBranch(lister)
	agg.Refresh(t.Context())

	assert.Empty(t, src.updatedBranches())
}
