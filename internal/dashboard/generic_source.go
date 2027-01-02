package dashboard

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"log/slog"
	"maps"
	"slices"
	"sync"
	"sync/atomic"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/apistats"
)

// errUnsupportedByClient is what a GenericSource answers when its forge's
// client lacks an optional capability the caller asked for.
var errUnsupportedByClient = errors.New("not supported by this client")

// errRepoNotListed is why a scoped default-branch read had no repo to read: no
// full poll has listed it yet (#1316).
var errRepoNotListed = errors.New("not listed by a full poll yet")

// DefaultMaxConcurrency bounds how many repositories a GenericSource fetches
// at once. Generous enough to make quick work of a ~100-repo account
// without opening that many sockets at once for no benefit.
const DefaultMaxConcurrency = 8

// defaultReadBudget is how long a GenericSource reads repositories before it
// answers with what it has. The Aggregator drops the whole of an answer that
// comes after its own deadline, so this ends first.
const defaultReadBudget = defaultFetchDeadline - 30*time.Second

// PartialListError is what ListRepos answers, beside the repos it did read,
// when the list failed after its first page.
type PartialListError struct{ Err error }

func (e *PartialListError) Error() string { return "repository list cut short: " + e.Err.Error() }

func (e *PartialListError) Unwrap() error { return e.Err }

// RepoRef names one repository a ForgeClient is configured to track —
// every repo the configured credential has write access to.
type RepoRef struct {
	FullName string
	Owner    string
	Name     string
	// URL is the repo's own page on its forge — see Repo.URL.
	URL string
	// LogoURL — see Repo.LogoURL.
	LogoURL string
	// Visibility — see Repo.Visibility.
	Visibility Visibility
	// Stars and Forks — see Repo.Stars.
	Stars, Forks int
	// CanManageWebhooks — see Repo.CanManageWebhooks.
	CanManageWebhooks bool
	// WebhookLockedByConnection — see Repo.WebhookLockedByConnection.
	WebhookLockedByConnection bool
	// DefaultBranch is the repo's default branch, "" when the forge says none.
	DefaultBranch string
	// MergeMethod and MergeDeletesBranch are what PullRequest says of the same
	// name, for a forge whose repo listing already settles them.
	MergeMethod        MergeMethod
	MergeDeletesBranch *bool
}

// ForgeClient is what a forge-specific client (internal/github,
// internal/forgejo) provides for GenericSource to drive. Both clients'
// method sets already match this shape, so neither needs an adapter.
type ForgeClient interface {
	ListRepos(ctx context.Context) ([]RepoRef, error)
	ListOpenPullRequests(ctx context.Context, owner, name, repo string) ([]PullRequest, error)
	ListOpenIssues(ctx context.Context, owner, name, repo string) ([]Issue, error)
}

// RateLimiter is implemented by a ForgeClient that can report its own API
// rate-limit status — GitHub can; Forgejo can't, since it has no rate
// limiting of its own by default. GenericSource checks for this via a
// type assertion rather than adding it to ForgeClient itself, so a client
// with nothing to report doesn't need a no-op method.
type RateLimiter interface {
	RateLimit(ctx context.Context) (RateLimit, error)
}

// GenericSource drives a ForgeClient the same way regardless of which forge
// it talks to: list repositories, then fetch each one's open pull requests
// and issues concurrently, bounded, skipping a single repo's failure rather
// than failing the whole forge.
type GenericSource struct {
	forge          Forge
	client         ForgeClient
	maxConcurrency int

	// awaitNext makes the next Fetch wait for the advisory reads a click asked.
	awaitNext atomic.Bool

	// refs is each repo the last full poll listed, by full name, so a scoped
	// default-branch read (#1316) needs no ListRepos call to learn the
	// repo's default branch and URL.
	refsMu sync.Mutex
	refs   map[string]RepoRef

	// credential is what CredentialLabel answers.
	credential string

	// readBudget and after cut a Fetch short, see SetReadBudget.
	readBudget time.Duration
	after      AfterFunc

	// tried is, by full name, the Fetch that last started on each repo, counted
	// by fetches, and cutOff whether that read was stopped midway. readOrder
	// goes by them.
	cutMu   sync.Mutex
	fetches uint64
	tried   map[string]uint64
	cutOff  map[string]bool
}

// NewGenericSource returns a Source reporting as forge, driving client with
// at most maxConcurrency repositories fetched at once.
func NewGenericSource(forge Forge, client ForgeClient, maxConcurrency int) *GenericSource {
	return &GenericSource{forge: forge, client: client, maxConcurrency: maxConcurrency, readBudget: defaultReadBudget, after: realAfterFunc, tried: map[string]uint64{}, cutOff: map[string]bool{}}
}

// SetReadBudget sets how long a Fetch reads before it gives up on the repos
// still to be read, and the timer that says so. Call it right after
// construction.
func (s *GenericSource) SetReadBudget(d time.Duration, after AfterFunc) {
	s.readBudget, s.after = d, after
}

// Forge implements Source.
func (s *GenericSource) Forge() Forge { return s.forge }

// SetCredentialLabel names what the client reads with. What is saved between
// restarts is keyed by it, so it has to differ wherever the same repository name
// means another repository, or another account's view of one. Call it right
// after construction.
func (s *GenericSource) SetCredentialLabel(label string) { s.credential = label }

// CredentialLabel implements CredentialLabeler.
func (s *GenericSource) CredentialLabel() string { return s.credential }

// Fetch implements Source by listing repos, then fetching each one's open
// pull requests and issues concurrently, bounded by maxConcurrency. A
// single repo's failure is logged and skipped, not fatal to the forge, and so
// is a repo not read within the read budget.
func (s *GenericSource) Fetch(ctx context.Context) Result {
	readCtx, cut := context.WithCancel(ctx)
	defer cut()
	defer s.after(s.readBudget, cut)()

	// Taken before any read, so only the fetch that follows a click waits.
	afterClick := s.awaitNext.Swap(false)

	repos, err := s.listRepos(readCtx)
	if err != nil {
		return s.unreachable(err).FailedBy(FailedRequestListing, err)
	}

	s.rememberRepos(repos)
	results := s.fetchRepos(readCtx, repos)

	result := Result{Health: ForgeHealth{Forge: s.forge, Reachable: true, RepoCount: len(repos)}}
	for i, repo := range repos {
		result.Repos = append(result.Repos, Repo{
			Forge:             s.forge,
			FullName:          repo.FullName,
			URL:               repo.URL,
			LogoURL:           repo.LogoURL,
			Visibility:        repo.Visibility,
			Stars:             repo.Stars,
			Forks:             repo.Forks,
			HasWebhook:        results[i].hasWebhook,
			CanManageWebhooks: repo.CanManageWebhooks,

			WebhookLockedByConnection: repo.WebhookLockedByConnection,
		})
	}
	result.WebhookUnread = unreadWebhooks(repos, results)
	if rl, ok := s.client.(RateLimiter); ok {
		limit, err := rl.RateLimit(ctx)
		if err != nil {
			slog.Warn("rate limit check failed", "forge", s.forge, "error", err)
		} else {
			// Every ForgeClient GenericSource drives makes plain REST-style
			// per-repo calls (ListOpenPullRequests/ListOpenIssues/
			// HasWebhook) — no GraphQL involved at all, unlike GitHub's own
			// dedicated Fetch — so a budget reported here is always REST.
			result.Health.RateLimitREST = &limit
		}
	}
	s.awaitAdvisories(readCtx, repos, results, afterClick)
	for i, r := range results {
		result.PullRequests = append(result.PullRequests, r.prs...)
		result.Issues = append(result.Issues, r.issues...)
		if r.branch != nil {
			branch := *r.branch
			branch.Forge, branch.FullName, branch.URL = s.forge, repos[i].FullName, repos[i].URL
			if branch.FailingJobs == nil {
				branch.FailingJobs = []string{}
			}
			result.MainBranches = append(result.MainBranches, branch)
		}
		if r.prsFailed || r.issuesFailed || r.branchFailed {
			result.FailedRepos = append(result.FailedRepos, FailedRepo{
				FullName: repos[i].FullName, PullRequests: r.prsFailed, Issues: r.issuesFailed, MainBranch: r.branchFailed,
			})
		}
	}

	return result
}

// advisoryAwaiter is a client that reads advisories in the background, and can
// wait for a read a person's refresh asked for.
type advisoryAwaiter interface {
	AwaitAdvisories(ctx context.Context, fullName string) (*Advisories, bool)
}

// advisoryWait is how long a Fetch waits, over all its repos, for those reads.
// What lands later shows on the next refresh.
const advisoryWait = 20 * time.Second

// awaitAdvisories puts the newest advisory answer on each default branch row.
// It comes after every row is read, so the wait costs no repo its read. Only
// the fetch after a click waits.
func (s *GenericSource) awaitAdvisories(ctx context.Context, repos []RepoRef, results []repoResult, afterClick bool) {
	awaiter, ok := s.client.(advisoryAwaiter)
	if !ok || !afterClick {
		return
	}
	ctx, cancel := context.WithTimeout(ctx, advisoryWait)
	defer cancel()
	for i, r := range results {
		if r.branch == nil || r.branch.Advisories == nil {
			continue
		}
		if latest, ok := awaiter.AwaitAdvisories(ctx, repos[i].FullName); ok {
			r.branch.Advisories = latest
		}
	}
}

// ExpireCached implements CacheExpirer for a client that remembers answers. It
// names the repos of the last listing, because a client's cache may be shared
// with other accounts.
func (s *GenericSource) ExpireCached() {
	s.awaitNext.Store(true)
	expirer, ok := s.client.(interface{ ExpireCached(repos []string) })
	if !ok {
		return
	}
	s.refsMu.Lock()
	names := slices.Sorted(maps.Keys(s.refs))
	s.refsMu.Unlock()
	expirer.ExpireCached(names)
}

// unreadWebhooks names the repos whose webhook was not checked.
func unreadWebhooks(repos []RepoRef, results []repoResult) []string {
	var names []string
	for i, repo := range repos {
		if results[i].webhookUnread {
			names = append(names, repo.FullName)
		}
	}

	return names
}

// unreachable is the Result for a forge whose repo list couldn't be fetched.
func (s *GenericSource) unreachable(err error) Result {
	slog.Warn("forge unreachable", "forge", s.forge, "error", err)
	kind := ForgeErrorUnknown
	if clientErr, ok := errors.AsType[*ClientError](err); ok {
		kind = clientErr.Kind
	}
	// err's own text never reaches the client (#360) — logged above
	// for whoever operates this instance, but ForgeHealth.Error
	// carries HumanizeForgeError's mapped sentence instead, the same
	// "small, explicit mapping over a raw passthrough" the web's own
	// ERROR_HEADLINES already uses for the headline shown alongside
	// this.
	health := ForgeHealth{Forge: s.forge, Reachable: false, Error: HumanizeForgeError(kind), ErrorKind: kind}

	return Result{Health: health}
}

// repoResult is what one repo's fetch brought back.
type repoResult struct {
	prs        []PullRequest
	issues     []Issue
	hasWebhook bool
	// prsFailed and issuesFailed mean the list is missing, not empty.
	prsFailed    bool
	issuesFailed bool
	// branch is the default branch's CI, nil when the client can't read it or
	// the read failed (branchFailed).
	branch       *MainBranch
	branchFailed bool
	// cut means the read budget ended before this repo was read through.
	cut bool
	// webhookUnread means the cut came before the webhook check answered.
	webhookUnread bool
}

// fetchRepos fetches every repo, at most maxConcurrency at a time, and answers
// in the order of repos. Once ctx ends it waits for no one: a repo with no
// answer yet is answered as failed.
func (s *GenericSource) fetchRepos(ctx context.Context, repos []RepoRef) []repoResult {
	type answer struct {
		i   int
		res repoResult
	}
	// Room for every repo, so a read that ends after the cut never blocks.
	answers := make(chan answer, len(repos))
	sem := make(chan struct{}, s.maxConcurrency)
	results := make([]repoResult, len(repos))
	started, answered := make([]bool, len(repos)), make([]bool, len(repos))
	pending := 0
	take := func(a answer) {
		results[a.i], answered[a.i] = a.res, true
		pending--
	}

	queue := s.readOrder(repos)
	for ctx.Err() == nil && (len(queue) > 0 || pending > 0) {
		// A nil channel is never ready, so nothing starts off an empty queue.
		var free chan<- struct{}
		if len(queue) > 0 {
			free = sem
		}
		select {
		case free <- struct{}{}:
			i := queue[0]
			queue = queue[1:]
			if ctx.Err() != nil {
				continue
			}
			started[i] = true
			pending++
			go func() {
				res := s.fetchRepo(ctx, repos[i])
				answers <- answer{i, res}
				<-sem
			}()
		case a := <-answers:
			take(a)
		case <-ctx.Done():
		}
	}
	// The answers that came with the cut still count.
	for len(answers) > 0 {
		take(<-answers)
	}
	s.noteCut(repos, results, started, answered)

	return results
}

// readOrder is the places in repos in the order to read them: those waiting
// longest since a read of them was started, never started first, and among
// equals those stopped midway. Going by the start, not the finish, keeps repos
// that never finish from holding every slot Fetch after Fetch.
func (s *GenericSource) readOrder(repos []RepoRef) []int {
	s.cutMu.Lock()
	defer s.cutMu.Unlock()
	rank := func(i int) int {
		if s.cutOff[repos[i].FullName] {
			return 0
		}

		return 1
	}
	order := make([]int, len(repos))
	for i := range order {
		order[i] = i
	}
	slices.SortStableFunc(order, func(a, b int) int {
		return cmp.Or(cmp.Compare(s.tried[repos[a].FullName], s.tried[repos[b].FullName]), cmp.Compare(rank(a), rank(b)))
	})

	return order
}

// noteCut fills in the repos with no answer, and remembers which ones the next
// Fetch has to read first.
func (s *GenericSource) noteCut(repos []RepoRef, results []repoResult, started, answered []bool) {
	_, readsBranch := s.client.(MainBranchReader)
	s.cutMu.Lock()
	defer s.cutMu.Unlock()
	s.fetches++
	cut := 0
	for i, repo := range repos {
		name := repo.FullName
		if !answered[i] {
			results[i] = repoResult{prsFailed: true, issuesFailed: true, branchFailed: readsBranch, cut: true, webhookUnread: true}
		}
		if started[i] {
			s.tried[name], s.cutOff[name] = s.fetches, results[i].cut
		}
		if results[i].cut {
			cut++
		}
	}
	if cut > 0 {
		slog.Warn("read budget spent with repositories still to read", "forge", s.forge, "budget", s.readBudget, "not_read", cut, "repos", len(repos))
	}
}

// fetchRepo fetches one repo's open pull requests and issues and, if the
// client can say, whether it has a webhook. Each failure is logged and leaves
// that part empty, flagged as failed so the empty list isn't read as an answer.
func (s *GenericSource) fetchRepo(ctx context.Context, repo RepoRef) repoResult {
	prs, err := s.client.ListOpenPullRequests(ctx, repo.Owner, repo.Name, repo.FullName)
	if err != nil {
		slog.Warn("list pull requests failed", "forge", s.forge, "repo", repo.FullName, "error", err)
	}
	closesOnlyOnDefaultBranch(prs, repo.DefaultBranch)
	stampMergeSettings(prs, repo)
	// A client may answer a cut read with thin rows and no error, so what ends
	// after the cut is not an answer. The same goes for the reads below.
	prsFailed := err != nil || ctx.Err() != nil
	if prsFailed {
		prs = nil
	}
	issues, err := s.client.ListOpenIssues(ctx, repo.Owner, repo.Name, repo.FullName)
	if err != nil {
		slog.Warn("list issues failed", "forge", s.forge, "repo", repo.FullName, "error", err)
	}
	issuesFailed := err != nil || ctx.Err() != nil
	if issuesFailed {
		issues = nil
	}
	var hasWebhook, webhookUnread bool
	if checker, ok := s.client.(WebhookChecker); ok {
		hasWebhook, err = checker.HasWebhook(apistats.WithKind(ctx, apistats.KindHookMaintenance), repo.Owner, repo.Name)
		ReportHookCheck(ctx, s.forge, repo.FullName, err)
		if err != nil {
			slog.Warn("webhook check failed", "forge", s.forge, "repo", repo.FullName, "error", err)
		}
		webhookUnread = ctx.Err() != nil
	}

	res := repoResult{prs: prs, issues: issues, hasWebhook: hasWebhook, webhookUnread: webhookUnread, prsFailed: prsFailed, issuesFailed: issuesFailed}
	if reader, ok := s.client.(MainBranchReader); ok {
		branch, err := reader.ReadMainBranch(ctx, repo)
		switch {
		case err != nil:
			slog.Warn("read default branch failed", "forge", s.forge, "repo", repo.FullName, "error", err)
			res.branchFailed = true
		case ctx.Err() != nil:
			res.branchFailed = true
		default:
			res.branch = &branch
		}
	}
	res.cut = ctx.Err() != nil

	return res
}

// EnsureWebhook implements WebhookManager at the Source level by
// delegating to the underlying client — the same "Source unwraps to its
// ForgeClient" pattern FetchRepo doesn't need, since ForgeClient's own
// method set already matches what RepoRefresher wants, but which
// WebhookManager does need since EnsureWebhook isn't part of the plain
// ForgeClient interface every client implements.
func (s *GenericSource) EnsureWebhook(ctx context.Context, owner, name, targetURL, secret string) error {
	manager, ok := s.client.(WebhookManager)
	if !ok {
		return fmt.Errorf("dashboard: %s's client can't manage webhooks: %w", s.forge, errUnsupportedByClient)
	}
	if err := manager.EnsureWebhook(ctx, owner, name, targetURL, secret); err != nil {
		return fmt.Errorf("dashboard: ensure webhook: %w", err)
	}

	return nil
}

// Instance implements InstanceHost by asking the underlying client, and is
// empty for a client of a hosted forge.
func (s *GenericSource) Instance() string {
	host, ok := s.client.(InstanceHost)
	if !ok {
		return ""
	}

	return host.Instance()
}

// UpgradeWebhook implements WebhookUpgrader at the Source level by delegating
// to the underlying client, the same shape EnsureWebhook uses.
func (s *GenericSource) UpgradeWebhook(ctx context.Context, owner, name, targetURL, secret string) (bool, error) {
	upgrader, ok := s.client.(WebhookUpgrader)
	if !ok {
		return false, fmt.Errorf("dashboard: %s's client can't upgrade webhooks: %w", s.forge, errUnsupportedByClient)
	}
	updated, err := upgrader.UpgradeWebhook(ctx, owner, name, targetURL, secret)
	if err != nil {
		return false, fmt.Errorf("dashboard: upgrade webhook: %w", err)
	}

	return updated, nil
}

// RewriteWebhookSecret implements WebhookSecretRewriter at the Source level by
// delegating to the underlying client.
func (s *GenericSource) RewriteWebhookSecret(ctx context.Context, owner, name, targetURL, secret string) (bool, error) {
	rewriter, ok := s.client.(WebhookSecretRewriter)
	if !ok {
		return false, fmt.Errorf("dashboard: %s's client can't rewrite webhook secrets: %w", s.forge, errUnsupportedByClient)
	}
	rewritten, err := rewriter.RewriteWebhookSecret(ctx, owner, name, targetURL, secret)
	if err != nil {
		return false, fmt.Errorf("dashboard: rewrite webhook secret: %w", err)
	}

	return rewritten, nil
}

// MergePullRequest implements PullRequestMerger at the Source level by
// delegating to the underlying client, the same "Source unwraps to its
// ForgeClient" shape EnsureWebhook already uses.
func (s *GenericSource) MergePullRequest(ctx context.Context, owner, name string, number int, expectedHeadSHA string) error {
	merger, ok := s.client.(PullRequestMerger)
	if !ok {
		return fmt.Errorf("dashboard: %s's client can't merge pull requests: %w", s.forge, errUnsupportedByClient)
	}
	if err := merger.MergePullRequest(ctx, owner, name, number, expectedHeadSHA); err != nil {
		return fmt.Errorf("dashboard: merge pull request: %w", err)
	}

	return nil
}

// DeletePullRequestBranch implements PullRequestBranchDeleter at the Source
// level by delegating to the client's own, when it has one. A client without
// one reports the deletion as skipped: the merge is done either way.
func (s *GenericSource) DeletePullRequestBranch(ctx context.Context, owner, name string, number int) BranchDeletion {
	deleter, ok := s.client.(PullRequestBranchDeleter)
	if !ok {
		return BranchDeletion{Outcome: BranchSkipped, Reason: SkipUnsupported}
	}

	return deleter.DeletePullRequestBranch(ctx, owner, name, number)
}

// ReadPullRequestState implements PullRequestStateReader at the Source
// level by delegating to the underlying client, the same shape
// MergePullRequest uses. The client's own error is returned as is, so its
// ClientError classification survives.
func (s *GenericSource) ReadPullRequestState(ctx context.Context, owner, name string, number int) (PullRequestState, error) {
	reader, ok := s.client.(PullRequestStateReader)
	if !ok {
		return PullRequestState{}, fmt.Errorf("dashboard: %s's client can't read pull request state: %w", s.forge, errUnsupportedByClient)
	}

	state, err := reader.ReadPullRequestState(ctx, owner, name, number)
	if err != nil {
		return state, fmt.Errorf("dashboard: read pull request state: %w", err)
	}

	return state, nil
}

// ReadQueueExit implements QueueExitReader at the Source level. A client that
// can't say has no merge queue, so there is nothing to find.
func (s *GenericSource) ReadQueueExit(ctx context.Context, owner, name string, number int) (QueueExit, bool, error) {
	reader, ok := s.client.(QueueExitReader)
	if !ok {
		return QueueExit{}, false, nil
	}

	exit, found, err := reader.ReadQueueExit(ctx, owner, name, number)
	if err != nil {
		return QueueExit{}, false, fmt.Errorf("dashboard: read merge queue exit: %w", err)
	}

	return exit, found, nil
}

// UpdateBranch implements BranchUpdater at the Source level by delegating
// to the underlying client, the same "Source unwraps to its ForgeClient"
// shape EnsureWebhook/MergePullRequest already use.
func (s *GenericSource) UpdateBranch(ctx context.Context, owner, name string, number int) (bool, error) {
	updater, ok := s.client.(BranchUpdater)
	if !ok {
		return false, fmt.Errorf("dashboard: %s's client can't update pull request branches: %w", s.forge, errUnsupportedByClient)
	}
	accepted, err := updater.UpdateBranch(ctx, owner, name, number)
	if err != nil {
		return accepted, fmt.Errorf("dashboard: update branch: %w", err)
	}

	return accepted, nil
}

// ClosePullRequest implements PullRequestCloser at the Source level by
// delegating to the underlying client, the same "Source unwraps to its
// ForgeClient" shape EnsureWebhook/MergePullRequest/UpdateBranch already
// use. Same #455 shape: internal/forgejo.Client already implements
// PullRequestCloser, but GenericSource (what BuildSources actually
// registers for Forgejo) never exposed it, so the type assertion in
// handlePullRequestClose always failed for a real Forgejo pull request
// (confirmed live: closing a real tracked pull request answered "forgejo
// doesn't support closing pull requests" even though the underlying
// client genuinely can).
func (s *GenericSource) ClosePullRequest(ctx context.Context, owner, name string, number int) error {
	closer, ok := s.client.(PullRequestCloser)
	if !ok {
		return fmt.Errorf("dashboard: %s's client can't close pull requests: %w", s.forge, errUnsupportedByClient)
	}
	if err := closer.ClosePullRequest(ctx, owner, name, number); err != nil {
		return fmt.Errorf("dashboard: close pull request: %w", err)
	}

	return nil
}

// ReopenPullRequest implements PullRequestReopener at the Source level by
// delegating to the underlying client, the same shape ClosePullRequest uses.
func (s *GenericSource) ReopenPullRequest(ctx context.Context, owner, name string, number int) error {
	reopener, ok := s.client.(PullRequestReopener)
	if !ok {
		return fmt.Errorf("dashboard: %s's client can't reopen pull requests: %w", s.forge, errUnsupportedByClient)
	}
	if err := reopener.ReopenPullRequest(ctx, owner, name, number); err != nil {
		return fmt.Errorf("dashboard: reopen pull request: %w", err)
	}

	return nil
}

// CloseIssue implements IssueCloser at the Source level by delegating to the
// underlying client, the same shape ClosePullRequest uses.
func (s *GenericSource) CloseIssue(ctx context.Context, owner, name string, number int, reason IssueCloseReason) error {
	closer, ok := s.client.(IssueCloser)
	if !ok {
		return fmt.Errorf("dashboard: %s's client can't close issues: %w", s.forge, errUnsupportedByClient)
	}
	if err := closer.CloseIssue(ctx, owner, name, number, reason); err != nil {
		return fmt.Errorf("dashboard: close issue: %w", err)
	}

	return nil
}

// SetMilestoneState implements MilestoneStateSetter at the Source level.
func (s *GenericSource) SetMilestoneState(ctx context.Context, owner, name string, number int, state MilestoneState) error {
	setter, ok := s.client.(MilestoneStateSetter)
	if !ok {
		return fmt.Errorf("dashboard: %s's client can't close milestones: %w", s.forge, errUnsupportedByClient)
	}

	return setter.SetMilestoneState(ctx, owner, name, number, state) //nolint:wrapcheck // the client's *ClientError is what callers classify on
}

// ReopenIssue implements IssueReopener at the Source level.
func (s *GenericSource) ReopenIssue(ctx context.Context, owner, name string, number int) error {
	reopener, ok := s.client.(IssueReopener)
	if !ok {
		return fmt.Errorf("dashboard: %s's client can't reopen issues: %w", s.forge, errUnsupportedByClient)
	}
	if err := reopener.ReopenIssue(ctx, owner, name, number); err != nil {
		return fmt.Errorf("dashboard: reopen issue: %w", err)
	}

	return nil
}

// CommentIssue implements IssueCommenter at the Source level.
func (s *GenericSource) CommentIssue(ctx context.Context, owner, name string, number int, body string) error {
	commenter, ok := s.client.(IssueCommenter)
	if !ok {
		return fmt.Errorf("dashboard: %s's client can't comment on issues: %w", s.forge, errUnsupportedByClient)
	}
	if err := commenter.CommentIssue(ctx, owner, name, number, body); err != nil {
		return fmt.Errorf("dashboard: comment on issue: %w", err)
	}

	return nil
}

// DisableAutoMerge implements PullRequestAutoMergeDisabler at the Source level
// by delegating to the underlying client, so the cancel handler reaches the
// Forgejo client's cancel of a merge scheduled on the forge (#1571).
func (s *GenericSource) DisableAutoMerge(ctx context.Context, owner, name string, number int) error {
	disabler, ok := s.client.(PullRequestAutoMergeDisabler)
	if !ok {
		return fmt.Errorf("dashboard: %s's client can't cancel auto-merge: %w", s.forge, errUnsupportedByClient)
	}
	if err := disabler.DisableAutoMerge(ctx, owner, name, number); err != nil {
		return fmt.Errorf("dashboard: cancel auto-merge: %w", err)
	}

	return nil
}

// ForgetScheduledMerge passes a cancel on to a client that remembers scheduled
// merges, so its next listing doesn't answer from that memory.
func (s *GenericSource) ForgetScheduledMerge(owner, name string, number int) {
	if f, ok := s.client.(ScheduledMergeForgetter); ok {
		f.ForgetScheduledMerge(owner, name, number)
	}
}

// ListChecks implements PullRequestChecker at the Source level by
// delegating to the underlying client, the same "Source unwraps to its
// ForgeClient" shape EnsureWebhook/MergePullRequest/UpdateBranch already
// use. #455: this forwarding was missing entirely — internal/forgejo.Client
// already implements PullRequestChecker, but GenericSource (what
// BuildSources actually registers for Forgejo) never exposed it, so the
// type assertion in the check lookup always failed for a real
// Forgejo pull request.
func (s *GenericSource) ListChecks(ctx context.Context, owner, name string, number int) ([]Check, error) {
	checker, ok := s.client.(PullRequestChecker)
	if !ok {
		return nil, fmt.Errorf("dashboard: %s's client can't list pull request checks: %w", s.forge, errUnsupportedByClient)
	}
	checks, err := checker.ListChecks(ctx, owner, name, number)
	if err != nil {
		return nil, fmt.Errorf("dashboard: list checks: %w", err)
	}

	return checks, nil
}

// LatestStatusID implements SettledCheckProber by delegating to the
// underlying client. A client that can't answer reports no status, which never
// reads as a new one.
func (s *GenericSource) LatestStatusID(ctx context.Context, owner, name, sha string) (int64, error) {
	prober, ok := s.client.(SettledCheckProber)
	if !ok {
		return 0, nil
	}
	latest, err := prober.LatestStatusID(ctx, owner, name, sha)
	if err != nil {
		return 0, fmt.Errorf("dashboard: latest status: %w", err)
	}

	return latest, nil
}

// ListDefaultBranchChecks implements DefaultBranchChecker at the Source level by
// delegating to the underlying client, for the same reason ListChecks does: the
// Source BuildSources registers for Forgejo must expose what its client can do.
func (s *GenericSource) ListDefaultBranchChecks(ctx context.Context, owner, name string) ([]Check, error) {
	checker, ok := s.client.(DefaultBranchChecker)
	if !ok {
		return nil, fmt.Errorf("dashboard: %s's client can't list default branch checks: %w", s.forge, errUnsupportedByClient)
	}
	checks, err := checker.ListDefaultBranchChecks(ctx, owner, name)
	if err != nil {
		return nil, fmt.Errorf("dashboard: list default branch checks: %w", err)
	}

	return checks, nil
}

// JobLog implements JobLogReader at the Source level by delegating to the
// underlying client, like ListChecks.
func (s *GenericSource) JobLog(ctx context.Context, owner, name string, jobID int64) (JobLog, error) {
	reader, ok := s.client.(JobLogReader)
	if !ok {
		return JobLog{}, fmt.Errorf("dashboard: %s's client can't read job logs: %w", s.forge, errUnsupportedByClient)
	}
	log, err := reader.JobLog(ctx, owner, name, jobID)
	if err != nil {
		return JobLog{}, fmt.Errorf("dashboard: read job log: %w", err)
	}

	return log, nil
}

// FailedRunJobs implements FailedRunJobsReader at the Source level by
// delegating to the underlying client, like JobLog.
func (s *GenericSource) FailedRunJobs(ctx context.Context, owner, name string, runID int64) ([]FailedJob, error) {
	reader, ok := s.client.(FailedRunJobsReader)
	if !ok {
		return nil, fmt.Errorf("dashboard: %s's client can't list a run's jobs: %w", s.forge, errUnsupportedByClient)
	}
	jobs, err := reader.FailedRunJobs(ctx, owner, name, runID)
	if err != nil {
		return nil, fmt.Errorf("dashboard: list failed jobs: %w", err)
	}

	return jobs, nil
}

// ListAdvisories implements AdvisoryLister at the Source level by delegating
// to the underlying client, like JobLog.
func (s *GenericSource) ListAdvisories(ctx context.Context, owner, name string) (AdvisoryList, error) {
	lister, ok := s.client.(AdvisoryLister)
	if !ok {
		return AdvisoryList{}, fmt.Errorf("dashboard: %s's client can't list advisories: %w", s.forge, errUnsupportedByClient)
	}
	list, err := lister.ListAdvisories(ctx, owner, name)
	if err != nil {
		return list, fmt.Errorf("dashboard: list advisories: %w", err)
	}

	return list, nil
}

// RunChecks implements RunChecksReader at the Source level by delegating to
// the underlying client, like JobLog.
func (s *GenericSource) RunChecks(ctx context.Context, owner, name string, run ScheduleRun, file string) ([]Check, error) {
	reader, ok := s.client.(RunChecksReader)
	if !ok {
		return nil, fmt.Errorf("dashboard: %s's client can't list a run's jobs: %w", s.forge, errUnsupportedByClient)
	}
	checks, err := reader.RunChecks(ctx, owner, name, run, file)
	if err != nil {
		return nil, fmt.Errorf("dashboard: list run jobs: %w", err)
	}

	return checks, nil
}

// JobExcerpt implements JobExcerptReader at the Source level by delegating to
// the underlying client, like JobLog.
func (s *GenericSource) JobExcerpt(ctx context.Context, owner, name string, jobID int64) (string, error) {
	reader, ok := s.client.(JobExcerptReader)
	if !ok {
		return "", fmt.Errorf("dashboard: %s's client can't read job log excerpts: %w", s.forge, errUnsupportedByClient)
	}
	text, err := reader.JobExcerpt(ctx, owner, name, jobID)
	if err != nil {
		return "", fmt.Errorf("dashboard: read job log excerpt: %w", err)
	}

	return text, nil
}

// AddLabel implements PullRequestLabeler at the Source level by delegating to
// the underlying client, the same "Source unwraps to its ForgeClient" shape
// ClosePullRequest and ListChecks use. #1347: internal/forgejo.Client labels a
// pull request, but this was never forwarded, so Renovate: Rebase answered
// "forgejo doesn't support labeling pull requests" on every Forgejo pull
// request.
func (s *GenericSource) AddLabel(ctx context.Context, owner, name string, number int, label string) error {
	labeler, ok := s.client.(PullRequestLabeler)
	if !ok {
		return fmt.Errorf("dashboard: %s's client can't label pull requests: %w", s.forge, errUnsupportedByClient)
	}

	// Not wrapped: the handler shows the forge's own sentence for a refusal,
	// and a "dashboard:" prefix is what makes it fall back to the generic one.
	return labeler.AddLabel(ctx, owner, name, number, label) //nolint:wrapcheck // see above
}

// PullRequestBody implements PullRequestBodyEditor at the Source level, the
// same shape as AddLabel. Renovate's rebase checkbox lives in the body, so
// without this the checkbox path was never taken on Forgejo either (#1347).
func (s *GenericSource) PullRequestBody(ctx context.Context, owner, name string, number int) (string, error) {
	editor, ok := s.client.(PullRequestBodyEditor)
	if !ok {
		return "", fmt.Errorf("dashboard: %s's client can't read pull request descriptions: %w", s.forge, errUnsupportedByClient)
	}

	// Not wrapped, for the same reason as AddLabel.
	return editor.PullRequestBody(ctx, owner, name, number) //nolint:wrapcheck // see above
}

// SetPullRequestBody implements the other half of PullRequestBodyEditor.
func (s *GenericSource) SetPullRequestBody(ctx context.Context, owner, name string, number int, body string) error {
	editor, ok := s.client.(PullRequestBodyEditor)
	if !ok {
		return fmt.Errorf("dashboard: %s's client can't edit pull request descriptions: %w", s.forge, errUnsupportedByClient)
	}

	return editor.SetPullRequestBody(ctx, owner, name, number, body) //nolint:wrapcheck // as AddLabel
}

// GetPullRequestDetails implements PullRequestDetailer at the Source level, the
// same shape as ListChecks (#1506).
func (s *GenericSource) GetPullRequestDetails(ctx context.Context, owner, name string, number int) (PullRequestDetails, error) {
	detailer, ok := s.client.(PullRequestDetailer)
	if !ok {
		return PullRequestDetails{}, fmt.Errorf("dashboard: %s's client can't read pull request details: %w", s.forge, errUnsupportedByClient)
	}

	// Not wrapped, for the same reason as AddLabel.
	return detailer.GetPullRequestDetails(ctx, owner, name, number) //nolint:wrapcheck // see above
}

// SignedImageURL implements ImageLinkResolver at the Source level.
func (s *GenericSource) SignedImageURL(ctx context.Context, owner, name string, item ImageItem, link string) (string, error) {
	resolver, ok := s.client.(ImageLinkResolver)
	if !ok {
		return "", fmt.Errorf("dashboard: %s's client can't resolve image links: %w", s.forge, errUnsupportedByClient)
	}

	// Not wrapped, for the same reason as AddLabel.
	return resolver.SignedImageURL(ctx, owner, name, item, link) //nolint:wrapcheck // see above
}

// ReadRepoImage implements RepoFileReader at the Source level.
func (s *GenericSource) ReadRepoImage(ctx context.Context, owner, name, ref, path string, limit int) ([]byte, error) {
	reader, ok := s.client.(RepoFileReader)
	if !ok {
		return nil, fmt.Errorf("dashboard: %s's client can't read repository files: %w", s.forge, errUnsupportedByClient)
	}

	// Not wrapped, for the same reason as AddLabel.
	return reader.ReadRepoImage(ctx, owner, name, ref, path, limit) //nolint:wrapcheck // see above
}

// GetIssueDetails implements IssueDetailer at the Source level, the same
// shape as GetPullRequestDetails.
func (s *GenericSource) GetIssueDetails(ctx context.Context, owner, name string, number int) (IssueDetails, error) {
	detailer, ok := s.client.(IssueDetailer)
	if !ok {
		return IssueDetails{}, fmt.Errorf("dashboard: %s's client can't read issue details: %w", s.forge, errUnsupportedByClient)
	}

	// Not wrapped, for the same reason as AddLabel.
	return detailer.GetIssueDetails(ctx, owner, name, number) //nolint:wrapcheck // see above
}

// GetMilestoneIssues implements MilestoneIssueReader at the Source level, the
// same shape as GetIssueDetails.
func (s *GenericSource) GetMilestoneIssues(ctx context.Context, owner, name string, number int, state MilestoneIssueState, cursor string, limit int) (MilestoneIssuesRead, error) {
	reader, ok := s.client.(MilestoneIssueReader)
	if !ok {
		return MilestoneIssuesRead{}, fmt.Errorf("dashboard: %s's client can't read a milestone's issues: %w", s.forge, errUnsupportedByClient)
	}

	// Not wrapped, for the same reason as AddLabel: ErrInvalidCursor and the
	// forge's error kinds have to survive.
	return reader.GetMilestoneIssues(ctx, owner, name, number, state, cursor, limit) //nolint:wrapcheck // see above
}

// GetReleaseDetails implements ReleaseDetailer at the Source level, the same
// shape as GetIssueDetails.
func (s *GenericSource) GetReleaseDetails(ctx context.Context, owner, name, tag string) (ReleaseDetails, error) {
	detailer, ok := s.client.(ReleaseDetailer)
	if !ok {
		return ReleaseDetails{}, fmt.Errorf("dashboard: %s's client can't read releases: %w", s.forge, errUnsupportedByClient)
	}

	// Not wrapped, for the same reason as AddLabel.
	return detailer.GetReleaseDetails(ctx, owner, name, tag) //nolint:wrapcheck // see above
}

// RerunFailedChecks implements ChecksRerunner at the Source level, the same
// shape as AddLabel. internal/forgejo.Client reruns, but this was never
// forwarded, so Rerun failed checks answered 400 on every Forgejo pull request
// (#1351).
func (s *GenericSource) RerunFailedChecks(ctx context.Context, owner, name string, number int) error {
	rerunner, ok := s.client.(ChecksRerunner)
	if !ok {
		return fmt.Errorf("dashboard: %s's client can't rerun checks: %w", s.forge, errUnsupportedByClient)
	}

	// Not wrapped, for the same reason as AddLabel: the forge's own sentence
	// and its ClientError kind (409 for "no failed job") both have to survive.
	return rerunner.RerunFailedChecks(ctx, owner, name, number) //nolint:wrapcheck // see above
}

// CanRerunFailedChecks implements ChecksRerunProber at the Source level, the
// same shape as RerunFailedChecks.
func (s *GenericSource) CanRerunFailedChecks(ctx context.Context, owner, name string, number int) error {
	prober, ok := s.client.(ChecksRerunProber)
	if !ok {
		return fmt.Errorf("dashboard: %s's client can't check reruns: %w", s.forge, errUnsupportedByClient)
	}

	// Not wrapped, for the same reason as RerunFailedChecks.
	return prober.CanRerunFailedChecks(ctx, owner, name, number) //nolint:wrapcheck // see above
}

// RerunFailedDefaultBranchChecks implements DefaultBranchRerunner at the Source
// level, the same shape as RerunFailedChecks.
func (s *GenericSource) RerunFailedDefaultBranchChecks(ctx context.Context, owner, name, defaultBranch string) error {
	rerunner, ok := s.client.(DefaultBranchRerunner)
	if !ok {
		return fmt.Errorf("dashboard: %s's client can't rerun default branch checks: %w", s.forge, errUnsupportedByClient)
	}

	// Not wrapped, for the same reason as RerunFailedChecks.
	return rerunner.RerunFailedDefaultBranchChecks(ctx, owner, name, defaultBranch) //nolint:wrapcheck // see above
}

// RerunScheduledRun implements ScheduledRunRerunner at the Source level, the
// same shape as RerunFailedChecks.
func (s *GenericSource) RerunScheduledRun(ctx context.Context, owner, name string, runID int64) error {
	rerunner, ok := s.client.(ScheduledRunRerunner)
	if !ok {
		return fmt.Errorf("dashboard: %s's client can't rerun a run: %w", s.forge, errUnsupportedByClient)
	}

	// Not wrapped, for the same reason as RerunFailedChecks.
	return rerunner.RerunScheduledRun(ctx, owner, name, runID) //nolint:wrapcheck // see above
}

// RerunChecksBlockedReason implements RerunChecksBlocker at the Source level:
// the client's reason, or "" for a client that doesn't say.
func (s *GenericSource) RerunChecksBlockedReason() string {
	return RerunChecksBlockedReason(s.client)
}

// ApproveRun implements RunApprover at the Source level, the same shape as
// RerunFailedChecks.
func (s *GenericSource) ApproveRun(ctx context.Context, owner, name string, approval RunApproval) error {
	approver, ok := s.client.(RunApprover)
	if !ok {
		return fmt.Errorf("dashboard: %s's client can't approve runs: %w", s.forge, errUnsupportedByClient)
	}

	// Not wrapped, for the same reason as RerunFailedChecks.
	return approver.ApproveRun(ctx, owner, name, approval) //nolint:wrapcheck // see above
}

// ReviewWait implements ApprovalReader at the Source level.
func (s *GenericSource) ReviewWait(ctx context.Context, owner, name string, runID int64) (ReviewWait, error) {
	reader, ok := s.client.(ApprovalReader)
	if !ok {
		return ReviewWait{}, fmt.Errorf("dashboard: %s's client can't read reviews: %w", s.forge, errUnsupportedByClient)
	}

	return reader.ReviewWait(ctx, owner, name, runID) //nolint:wrapcheck // the client's error already says what failed
}

// PullRequestForHead implements ApprovalReader at the Source level.
func (s *GenericSource) PullRequestForHead(ctx context.Context, owner, name, headOwner, headBranch, headSHA string) (int, error) {
	reader, ok := s.client.(ApprovalReader)
	if !ok {
		return 0, fmt.Errorf("dashboard: %s's client can't read pull requests: %w", s.forge, errUnsupportedByClient)
	}

	return reader.PullRequestForHead(ctx, owner, name, headOwner, headBranch, headSHA) //nolint:wrapcheck // see above
}

// RunHead implements ApprovalReader at the Source level.
func (s *GenericSource) RunHead(ctx context.Context, owner, name string, runID int64) (string, string, error) {
	reader, ok := s.client.(ApprovalReader)
	if !ok {
		return "", "", fmt.Errorf("dashboard: %s's client can't read runs: %w", s.forge, errUnsupportedByClient)
	}

	return reader.RunHead(ctx, owner, name, runID) //nolint:wrapcheck // see above
}

// CancelRun implements RunCanceler at the Source level, the same shape as
// RerunFailedChecks.
func (s *GenericSource) CancelRun(ctx context.Context, owner, name string, runID int64) error {
	canceler, ok := s.client.(RunCanceler)
	if !ok {
		return fmt.Errorf("dashboard: %s's client can't cancel runs: %w", s.forge, errUnsupportedByClient)
	}

	// Not wrapped, for the same reason as RerunFailedChecks.
	return canceler.CancelRun(ctx, owner, name, runID) //nolint:wrapcheck // see above
}

// ListRunnableWorkflows implements WorkflowRunner at the Source level.
func (s *GenericSource) ListRunnableWorkflows(ctx context.Context, owner, name, ref string) ([]RunnableWorkflow, error) {
	runner, ok := s.client.(WorkflowRunner)
	if !ok {
		return nil, fmt.Errorf("dashboard: %s's client can't run workflows: %w", s.forge, errUnsupportedByClient)
	}

	// Not wrapped, for the same reason as RerunFailedChecks.
	return runner.ListRunnableWorkflows(ctx, owner, name, ref) //nolint:wrapcheck // see above
}

// RunWorkflow implements WorkflowRunner at the Source level.
func (s *GenericSource) RunWorkflow(ctx context.Context, owner, name string, dispatch WorkflowDispatch) error {
	runner, ok := s.client.(WorkflowRunner)
	if !ok {
		return fmt.Errorf("dashboard: %s's client can't run workflows: %w", s.forge, errUnsupportedByClient)
	}

	// Not wrapped, for the same reason as RerunFailedChecks.
	return runner.RunWorkflow(ctx, owner, name, dispatch) //nolint:wrapcheck // see above
}

// ReadPushMirrors implements PushMirrorReader at the Source level. A client
// with no push mirrors to read (GitHub's has none) has nothing to draw, which
// is ErrMirrorsUnavailable.
func (s *GenericSource) ReadPushMirrors(ctx context.Context, owner, name string) ([]PushMirrorState, error) {
	reader, ok := s.client.(PushMirrorReader)
	if !ok {
		return nil, ErrMirrorsUnavailable
	}

	// Not wrapped: the caller tells the sentinel from a failure.
	return reader.ReadPushMirrors(ctx, owner, name) //nolint:wrapcheck // see above
}

// ReadNotifications implements NotificationReader at the Source level. A client
// that reads none (GitHub's) answers ErrNotificationsUnavailable.
func (s *GenericSource) ReadNotifications(ctx context.Context, follows func(string, bool) bool) (NoticeList, error) {
	reader, ok := s.client.(NotificationReader)
	if !ok {
		return NoticeList{}, ErrNotificationsUnavailable
	}

	// Not wrapped: the caller tells the sentinel from a failure.
	return reader.ReadNotifications(ctx, follows) //nolint:wrapcheck // see above
}

// ReadRepoAccess implements AccessReader at the Source level. A client with no
// access lists to read (GitHub's, which sends events instead) has nothing to
// draw, which is ErrAccessUnavailable.
func (s *GenericSource) ReadRepoAccess(ctx context.Context, owner, name string) (RepoAccess, error) {
	reader, ok := s.client.(AccessReader)
	if !ok {
		return RepoAccess{}, ErrAccessUnavailable
	}

	// Not wrapped: the caller tells the sentinel from a failure.
	return reader.ReadRepoAccess(ctx, owner, name) //nolint:wrapcheck // see above
}

// SyncPushMirrors implements PushMirrorSyncer at the Source level.
func (s *GenericSource) SyncPushMirrors(ctx context.Context, owner, name string) error {
	syncer, ok := s.client.(PushMirrorSyncer)
	if !ok {
		return fmt.Errorf("dashboard: %s's client can't sync push mirrors: %w", s.forge, errUnsupportedByClient)
	}

	return syncer.SyncPushMirrors(ctx, owner, name) //nolint:wrapcheck // the caller reads the sentinel
}

// FetchRepo implements RepoRefresher: the same per-repo calls Fetch
// already makes for every tracked repo, but for just the one a caller
// (a webhook delivery) already knows the identity of — no ListRepos
// call needed first.
func (s *GenericSource) FetchRepo(ctx context.Context, owner, name, fullName string) ([]PullRequest, []Issue, error) {
	prs, err := s.client.ListOpenPullRequests(ctx, owner, name, fullName)
	if err != nil {
		return nil, nil, fmt.Errorf("dashboard: list open pull requests: %w", err)
	}
	s.refsMu.Lock()
	known := s.refs[fullName]
	s.refsMu.Unlock()
	closesOnlyOnDefaultBranch(prs, known.DefaultBranch)
	stampMergeSettings(prs, known)
	issues, err := s.client.ListOpenIssues(ctx, owner, name, fullName)
	if err != nil {
		return nil, nil, fmt.Errorf("dashboard: list open issues: %w", err)
	}

	return prs, issues, nil
}

// stampMergeSettings puts what the repo's listing said of a merge on each of
// its pull requests, costing no call of its own.
func stampMergeSettings(prs []PullRequest, repo RepoRef) {
	for i := range prs {
		prs[i].MergeMethod = cmp.Or(repo.MergeMethod, prs[i].MergeMethod)
		prs[i].MergeDeletesBranch = cmp.Or(repo.MergeDeletesBranch, prs[i].MergeDeletesBranch)
	}
}

// closesOnlyOnDefaultBranch empties ClosesIssues on every pull request not
// aimed at the repo's default branch: GitHub and Forgejo both act on a closing
// keyword only when the pull request merges there. With no default branch
// known there is nothing to compare, so the forge's answer stands.
func closesOnlyOnDefaultBranch(prs []PullRequest, defaultBranch string) {
	if defaultBranch == "" {
		return
	}
	for i := range prs {
		if prs[i].BaseBranch != defaultBranch {
			prs[i].ClosesIssues = []IssueRef{}
		}
	}
}

// listRepos is the client's list, made whole by withKnownRepos if need be.
func (s *GenericSource) listRepos(ctx context.Context) ([]RepoRef, error) {
	repos, err := s.client.ListRepos(ctx)
	if err != nil {
		return s.withKnownRepos(repos, err)
	}

	return repos, nil
}

// withKnownRepos makes a list that failed after its first page whole again
// with the repos the last one named, so they keep updating. With none known,
// or any other failure, err stands: a part of the list would drop the rows of
// every repo on a later page.
func (s *GenericSource) withKnownRepos(listed []RepoRef, err error) ([]RepoRef, error) {
	if _, partial := errors.AsType[*PartialListError](err); !partial {
		return nil, err
	}
	s.refsMu.Lock()
	defer s.refsMu.Unlock()
	if len(s.refs) == 0 {
		return nil, err
	}
	slog.Warn("repository list cut short, reading the repositories already known", "forge", s.forge, "error", err)
	all := maps.Clone(s.refs)
	for _, r := range listed {
		all[r.FullName] = r
	}

	return slices.SortedFunc(maps.Values(all), func(a, b RepoRef) int { return cmp.Compare(a.FullName, b.FullName) }), nil
}

func (s *GenericSource) rememberRepos(repos []RepoRef) {
	s.refsMu.Lock()
	defer s.refsMu.Unlock()
	s.refs = make(map[string]RepoRef, len(repos))
	for _, r := range repos {
		s.refs[r.FullName] = r
	}
}

// FetchMainBranch implements MainBranchRefresher (#1316): the default-branch
// row of one repo, read the way Fetch reads every repo's, for a webhook
// delivery that finished a run. A repo no full poll has listed yet is an
// error, so the aggregator keeps whatever row it has.
func (s *GenericSource) FetchMainBranch(ctx context.Context, _, _, fullName string) (MainBranch, error) {
	reader, ok := s.client.(MainBranchReader)
	if !ok {
		return MainBranch{}, fmt.Errorf("dashboard: %s default branch: %w", s.forge, errUnsupportedByClient)
	}
	s.refsMu.Lock()
	repo, known := s.refs[fullName]
	s.refsMu.Unlock()
	if !known {
		return MainBranch{}, fmt.Errorf("dashboard: %s: %w", fullName, errRepoNotListed)
	}
	branch, err := reader.ReadMainBranch(ctx, repo)
	if err != nil {
		return MainBranch{}, fmt.Errorf("dashboard: read default branch: %w", err)
	}
	branch.Forge, branch.FullName, branch.URL = s.forge, repo.FullName, repo.URL
	if branch.FailingJobs == nil {
		branch.FailingJobs = []string{}
	}

	return branch, nil
}

// PullRequestBase implements PullRequestRetargeter at the Source level by
// delegating to the client's own.
func (s *GenericSource) PullRequestBase(ctx context.Context, owner, name string, number int) (string, error) {
	r, ok := s.client.(PullRequestRetargeter)
	if !ok {
		return "", fmt.Errorf("dashboard: %s's client can't read a pull request's base: %w", s.forge, errUnsupportedByClient)
	}

	return r.PullRequestBase(ctx, owner, name, number) //nolint:wrapcheck // see AddLabel
}

// RetargetPullRequest implements PullRequestRetargeter at the Source level.
func (s *GenericSource) RetargetPullRequest(ctx context.Context, owner, name string, number int, base string) (bool, error) {
	r, ok := s.client.(PullRequestRetargeter)
	if !ok {
		return false, fmt.Errorf("dashboard: %s's client can't retarget pull requests: %w", s.forge, errUnsupportedByClient)
	}

	return r.RetargetPullRequest(ctx, owner, name, number, base) //nolint:wrapcheck // see AddLabel
}

// ReadStackMember implements StackMemberReader at the Source level.
func (s *GenericSource) ReadStackMember(ctx context.Context, owner, name string, number int) (StackMemberState, error) {
	r, ok := s.client.(StackMemberReader)
	if !ok {
		return StackMemberState{}, fmt.Errorf("dashboard: %s's client can't read a stack member: %w", s.forge, errUnsupportedByClient)
	}

	return r.ReadStackMember(ctx, owner, name, number) //nolint:wrapcheck // see AddLabel
}

// ReadStackMemberChecks implements StackMemberReader at the Source level.
func (s *GenericSource) ReadStackMemberChecks(ctx context.Context, owner, name string, number int, member StackMemberState) (CIStatus, error) {
	r, ok := s.client.(StackMemberReader)
	if !ok {
		return CINone, fmt.Errorf("dashboard: %s's client can't read a stack member's checks: %w", s.forge, errUnsupportedByClient)
	}

	return r.ReadStackMemberChecks(ctx, owner, name, number, member) //nolint:wrapcheck // see AddLabel
}

// ReadStackMemberArmed implements StackMemberArmedReader at the Source level.
// A client whose pull request read already says it has no such read, and
// answers not armed here.
func (s *GenericSource) ReadStackMemberArmed(ctx context.Context, owner, name string, number int) (bool, error) {
	r, ok := s.client.(StackMemberArmedReader)
	if !ok {
		return false, nil
	}

	return r.ReadStackMemberArmed(ctx, owner, name, number) //nolint:wrapcheck // see AddLabel
}

// ReadsReleases says whether the client can list releases, the way
// ReadsClosedIssues does for closed issues.
func (s *GenericSource) ReadsReleases() bool {
	_, ok := s.client.(releaseListingClient)

	return ok
}

// ReadsMilestones says whether the client can list milestones.
func (s *GenericSource) ReadsMilestones() bool {
	_, ok := s.client.(milestoneListingClient)

	return ok
}

// ListMilestones implements MilestoneLister for a client that does.
func (s *GenericSource) ListMilestones(ctx context.Context, owner, name string) ([]RepoMilestone, error) {
	r, ok := s.client.(milestoneListingClient)
	if !ok {
		return nil, fmt.Errorf("list milestones on %s: %w", s.forge, errUnsupportedByClient)
	}

	return r.ListMilestones(ctx, owner, name) //nolint:wrapcheck // the client's own error, wrapped by the caller
}

// RowsTakeStoredReleases says whether the client's default-branch read brings
// no latest release, so its rows take it from the releases store.
func (s *GenericSource) RowsTakeStoredReleases() bool {
	c, ok := s.client.(storedReleaseRows)

	return ok && c.RowsTakeStoredReleases()
}

// ListReleases implements ReleaseLister for a client that does.
func (s *GenericSource) ListReleases(ctx context.Context, owner, name string) ([]PublishedRelease, error) {
	r, ok := s.client.(releaseListingClient)
	if !ok {
		return nil, fmt.Errorf("list releases on %s: %w", s.forge, errUnsupportedByClient)
	}

	return r.ListReleases(ctx, owner, name) //nolint:wrapcheck // the client's own error, wrapped by the caller
}

// scheduleListingClient is a ForgeClient that can list scheduled workflows.
type scheduleListingClient interface {
	ListWorkflowSchedules(ctx context.Context, owner, name string) ([]WorkflowSchedule, error)
	LastScheduledRun(ctx context.Context, owner, name, file string) (*ScheduleRun, error)
	LastHandRun(ctx context.Context, owner, name, file, branch string, since time.Time) (*ScheduleRun, error)
}

// ReadsSchedules says whether the client can list scheduled workflows.
func (s *GenericSource) ReadsSchedules() bool {
	_, ok := s.client.(scheduleListingClient)

	return ok
}

// ListWorkflowSchedules implements ScheduleLister for a client that does.
func (s *GenericSource) ListWorkflowSchedules(ctx context.Context, owner, name string) ([]WorkflowSchedule, error) {
	r, ok := s.client.(scheduleListingClient)
	if !ok {
		return nil, fmt.Errorf("list scheduled workflows on %s: %w", s.forge, errUnsupportedByClient)
	}

	return r.ListWorkflowSchedules(ctx, owner, name) //nolint:wrapcheck // the client's own error, wrapped by the caller
}

// LastScheduledRun implements ScheduleLister for a client that does.
func (s *GenericSource) LastScheduledRun(ctx context.Context, owner, name, file string) (*ScheduleRun, error) {
	r, ok := s.client.(scheduleListingClient)
	if !ok {
		return nil, fmt.Errorf("read a scheduled run on %s: %w", s.forge, errUnsupportedByClient)
	}

	return r.LastScheduledRun(ctx, owner, name, file) //nolint:wrapcheck // the client's own error, wrapped by the caller
}

// LastHandRun implements ScheduleLister for a client that does.
func (s *GenericSource) LastHandRun(ctx context.Context, owner, name, file, branch string, since time.Time) (*ScheduleRun, error) {
	r, ok := s.client.(scheduleListingClient)
	if !ok {
		return nil, fmt.Errorf("read a run by hand on %s: %w", s.forge, errUnsupportedByClient)
	}

	return r.LastHandRun(ctx, owner, name, file, branch, since) //nolint:wrapcheck // the client's own error, wrapped by the caller
}

// WorkflowRunHistory implements ScheduleHistorian for a client that does.
func (s *GenericSource) WorkflowRunHistory(ctx context.Context, owner, name, file string) (ScheduleHistory, error) {
	r, ok := s.client.(ScheduleHistorian)
	if !ok {
		return ScheduleHistory{}, fmt.Errorf("read a workflow's run history on %s: %w", s.forge, errUnsupportedByClient)
	}

	return r.WorkflowRunHistory(ctx, owner, name, file) //nolint:wrapcheck // the client's own error, wrapped by the caller
}

// ReadsClosedIssues says whether the client can read closed issues. The method
// below is there for every GenericSource, so this is how a poll tells one that
// can from one that can't.
func (s *GenericSource) ReadsClosedIssues() bool {
	_, ok := s.client.(ClosedIssueReader)

	return ok
}

// ReadClosedIssues implements ClosedIssueReader for a client that does.
func (s *GenericSource) ReadClosedIssues(ctx context.Context, repos []string, since time.Time) ([]ClosedIssue, error) {
	r, ok := s.client.(ClosedIssueReader)
	if !ok {
		return nil, fmt.Errorf("read closed issues from %s: %w", s.forge, errUnsupportedByClient)
	}

	return r.ReadClosedIssues(ctx, repos, since) //nolint:wrapcheck // the client's own error, wrapped by the caller
}

// ReadsClosedPullRequests is ReadsClosedIssues for pull requests.
func (s *GenericSource) ReadsClosedPullRequests() bool {
	_, ok := s.client.(ClosedPullRequestReader)

	return ok
}

// ReadClosedPullRequests implements ClosedPullRequestReader for a client that
// does.
func (s *GenericSource) ReadClosedPullRequests(ctx context.Context, repos []string, since time.Time) ([]ClosedPullRequest, error) {
	r, ok := s.client.(ClosedPullRequestReader)
	if !ok {
		return nil, fmt.Errorf("read closed pull requests from %s: %w", s.forge, errUnsupportedByClient)
	}

	return r.ReadClosedPullRequests(ctx, repos, since) //nolint:wrapcheck // the client's own error, wrapped by the caller
}
