package github

import (
	"cmp"
	"context"
	"errors"
	"log/slog"
	"maps"
	"net/url"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

type readDeploymentsOf struct {
	full      string
	page      *deploymentsPage
	histories []environmentHistory
}

// environmentHistory is what one environment's deployments come to.
type environmentHistory struct {
	name string
	// latest is when the newest deployment that counts was created.
	latest time.Time
	// finished is the newest that succeeded or failed, live the newest that
	// succeeded and attempt the newest, while it is unfinished.
	finished, live, attempt *deploymentNode
}

// environmentHistories reads each environment out of nodes, newest first. An
// abandoned deployment counts for nothing, and neither does anything from
// before an environment was torn down.
func environmentHistories(nodes []deploymentNode) []environmentHistory {
	var names []string
	grouped := map[string][]*deploymentNode{}
	// abandonedSince marks an environment whose newest deployment was abandoned.
	abandonedSince := map[string]bool{}
	for i := range nodes {
		n := &nodes[i]
		if n.State == "ABANDONED" {
			if _, known := grouped[n.Environment]; !known {
				abandonedSince[n.Environment] = true
			}

			continue
		}
		if n.Environment == "" {
			continue
		}
		if _, known := grouped[n.Environment]; !known {
			names = append(names, n.Environment)
		}
		grouped[n.Environment] = append(grouped[n.Environment], n)
	}

	var out []environmentHistory
	for _, name := range names {
		if h, ok := environmentHistoryOf(name, grouped[name], abandonedSince[name]); ok {
			out = append(out, h)
		}
	}

	return out
}

// tornDown reports whether an environment's deployments, newest first, say it
// is gone: destroyed, or set inactive with nothing left active. Inactive says
// nothing when a newer deployment was abandoned.
func tornDown(nodes []*deploymentNode, abandonedSince bool) bool {
	switch nodes[0].State {
	case "DESTROYED":
		return true
	case "INACTIVE":
		return !abandonedSince && !slices.ContainsFunc(nodes, func(n *deploymentNode) bool { return n.State == "ACTIVE" || n.State == "SUCCESS" })
	}

	return false
}

func unfinished(state string) bool {
	switch state {
	case "QUEUED", "PENDING", "IN_PROGRESS", "WAITING":
		return true
	}

	return false
}

func environmentHistoryOf(name string, nodes []*deploymentNode, abandonedSince bool) (environmentHistory, bool) {
	h := environmentHistory{name: name, latest: nodes[0].CreatedAt}
	if tornDown(nodes, abandonedSince) {
		return h, false
	}
	if unfinished(nodes[0].State) {
		h.attempt = nodes[0]
	}
	h.finished, h.live = finishedAndLive(nodes)

	return h, h.finished != nil || h.attempt != nil
}

// finishedAndLive is the newest deployment that succeeded or failed, and what
// is live: the newest still active, or failing that the newest replaced one
// that had succeeded.
func finishedAndLive(nodes []*deploymentNode) (finished, live *deploymentNode) {
	var replaced *deploymentNode
	for _, n := range nodes {
		if n.State == "DESTROYED" {
			break
		}
		state, ok := n.outcome()
		if !ok {
			continue
		}
		if finished == nil {
			finished = n
		}
		if state != dashboard.DeploymentSucceeded {
			continue
		}
		if n.State != "INACTIVE" {
			return finished, n
		}
		if replaced == nil {
			replaced = n
		}
	}

	return finished, replaced
}

// keptOver reports whether an environment is never left out of a full list:
// its last deployment failed, or one is waiting.
func (h environmentHistory) keptOver() bool {
	if h.attempt != nil && h.attempt.State == "WAITING" {
		return true
	}
	if h.finished == nil {
		return false
	}
	state, _ := h.finished.outcome()

	return state == dashboard.DeploymentFailed
}

// environmentsFrom is one repository's environments: every failed and waiting
// one, then the most recently used up to maxEnvironments, in name order.
func environmentsFrom(fullName string, page *deploymentsPage, histories []environmentHistory) *dashboard.Environments {
	if len(histories) == 0 {
		return nil
	}
	ranked := slices.Clone(histories)
	slices.SortStableFunc(ranked, func(a, b environmentHistory) int {
		if a.keptOver() != b.keptOver() {
			if a.keptOver() {
				return -1
			}

			return 1
		}

		return b.latest.Compare(a.latest)
	})
	keep := min(len(ranked), maxEnvironments)
	for keep < len(ranked) && ranked[keep].keptOver() {
		keep++
	}
	ranked = ranked[:keep]
	slices.SortFunc(ranked, func(a, b environmentHistory) int { return cmp.Compare(a.name, b.name) })

	out := &dashboard.Environments{
		Total:           len(histories),
		HistoryComplete: !page.Deployments.PageInfo.HasNextPage,
		Items:           make([]dashboard.Environment, len(ranked)),
	}
	for i, h := range ranked {
		out.Items[i] = environmentFrom(fullName, page.URL, h)
	}

	return out
}

func environmentFrom(fullName, repoURL string, h environmentHistory) dashboard.Environment {
	out := dashboard.Environment{Name: h.name}
	if repoURL != "" {
		out.HistoryURL = repoURL + "/deployments/" + url.PathEscape(h.name)
	}
	if h.finished != nil {
		state, _ := h.finished.outcome()
		out.Finished = &dashboard.FinishedDeployment{State: state, Deployment: servedDeployment(fullName, repoURL, h.finished)}
	}
	if h.live != nil {
		live := servedDeployment(fullName, repoURL, h.live)
		out.Live = &live
	}
	if h.attempt != nil {
		state := dashboard.AttemptRunning
		if h.attempt.State == "WAITING" {
			state = dashboard.AttemptWaiting
		}
		out.Attempt = &dashboard.DeploymentAttempt{State: state, Deployment: servedDeployment(fullName, repoURL, h.attempt)}
	}

	return out
}

func servedDeployment(fullName, repoURL string, n *deploymentNode) dashboard.Deployment {
	var out dashboard.Deployment
	if n.Commit != nil {
		out.SHA, out.FullSHA = dashboard.ShortSHA(n.Commit.OID), n.Commit.OID
	}
	if n.Ref != nil && n.Ref.Prefix == "refs/tags/" {
		out.Tag = n.Ref.Name
	}
	if n.Creator != nil {
		out.Actor = &dashboard.DeploymentActor{Login: n.Creator.Login, AvatarURL: n.Creator.AvatarURL, URL: n.Creator.URL}
	}
	at := n.CreatedAt
	if s := n.LatestStatus; s != nil {
		at = s.CreatedAt
		out.RunURL, out.RunID = runLink(repoURL, fullName, s.LogURL)
		out.Address = environmentAddress(s.EnvironmentURL)
	}
	if !at.IsZero() {
		out.At = &at
	}

	return out
}

var runPath = regexp.MustCompile(`^/actions/runs/([0-9]+)(/.*)?$`)

// runLink takes a status's link for the deployment's run only when it is a run
// of this repository on this forge: anyone who can create a deployment status
// can write any address into it.
func runLink(repoURL, fullName, link string) (string, int64) {
	repo, err := url.Parse(repoURL)
	if err != nil || repo.Host == "" {
		return "", 0
	}
	u, err := url.Parse(link)
	if err != nil || u.User != nil || u.Scheme != repo.Scheme || !strings.EqualFold(u.Host, repo.Host) {
		return "", 0
	}
	prefix := "/" + fullName
	if len(u.Path) < len(prefix) || !strings.EqualFold(u.Path[:len(prefix)], prefix) {
		return "", 0
	}
	m := runPath.FindStringSubmatch(u.Path[len(prefix):])
	if m == nil {
		return "", 0
	}
	id, err := strconv.ParseInt(m[1], 10, 64)
	if err != nil {
		return "", 0
	}

	return link, id
}

// environmentAddress accepts an environment's address as a link to show: http
// or https, with a host and no user name or password. Nothing here fetches it.
func environmentAddress(address string) string {
	u, err := url.Parse(address)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Hostname() == "" || u.User != nil {
		return ""
	}

	return address
}

const deploymentStatusesQuery = `query($ids: [ID!]!) {
  rateLimit { cost }
  nodes(ids: $ids) {
    ... on Deployment {
      id
      statuses(first: 10) { nodes { state createdAt logUrl environmentUrl } }
    }
  }
}`

// settleRounds bounds how many queries one read spends on inactive
// deployments, each round asking about those the last one brought into view.
const settleRounds = 3

// settleReplacedDeployments reads each environment's history, asking for the
// statuses of the inactive deployments it would show. GitHub calls a deployment
// inactive whether or not it ever succeeded, and the latest status of one that
// was replaced says when that happened, not when it went out. One that can't be
// read is counted as a success and left without a time.
func (c *Client) settleReplacedDeployments(ctx context.Context, read []readDeploymentsOf) {
	for round := 0; ; round++ {
		for i := range read {
			read[i].histories = environmentHistories(read[i].page.Deployments.Nodes)
		}
		unverified := unverifiedDeployments(read)
		if len(unverified) == 0 {
			return
		}
		// nodes takes at most a hundred ids.
		for ids := range slices.Chunk(slices.Sorted(maps.Keys(unverified)), 100) {
			var statuses map[string][]deploymentStatusNode
			if round < settleRounds {
				statuses = c.deploymentStatuses(ctx, ids)
			}
			for _, id := range ids {
				listed, known := statuses[id]
				settle(unverified[id], listed, known)
			}
		}
	}
}

// settle gives an inactive deployment what its statuses say of it. known is
// false when they couldn't be read.
func settle(n *deploymentNode, statuses []deploymentStatusNode, known bool) {
	var success deploymentStatusNode
	for _, s := range statuses {
		if s.State == "SUCCESS" && !s.CreatedAt.Before(success.CreatedAt) {
			success = s
		}
	}
	n.verified, n.neverSucceeded = true, known && success.State == ""
	if latest := n.LatestStatus; latest != nil {
		success.LogURL = cmp.Or(success.LogURL, latest.LogURL)
		success.EnvironmentURL = cmp.Or(success.EnvironmentURL, latest.EnvironmentURL)
	}
	n.LatestStatus = &success
}

// unverifiedDeployments is the shown deployments that are inactive and not yet
// asked about, by node id.
func unverifiedDeployments(read []readDeploymentsOf) map[string]*deploymentNode {
	out := map[string]*deploymentNode{}
	for _, r := range read {
		for _, h := range r.histories {
			for _, n := range []*deploymentNode{h.finished, h.live} {
				if n != nil && n.State == "INACTIVE" && n.ID != "" && !n.verified {
					out[n.ID] = n
				}
			}
		}
	}

	return out
}

// deploymentStatuses is each deployment's newest statuses, by node id, without
// the ones that couldn't be read.
func (c *Client) deploymentStatuses(ctx context.Context, ids []string) map[string][]deploymentStatusNode {
	var resp struct {
		Nodes []*struct {
			ID       string `json:"id"`
			Statuses struct {
				Nodes []deploymentStatusNode `json:"nodes"`
			} `json:"statuses"`
		} `json:"nodes"`
	}
	out := map[string][]deploymentStatusNode{}
	if err := c.graphqlDo(ctx, deploymentStatusesQuery, map[string]any{"ids": ids}, &resp); err != nil {
		slog.Debug("github deployment statuses unreadable", "error", err)

		return out
	}
	for _, n := range resp.Nodes {
		if n == nil {
			continue
		}
		out[n.ID] = n.Statuses.Nodes
	}

	return out
}

// copyDeployments puts the deployment fields of from on row.
func copyDeployments(row *dashboard.MainBranch, from dashboard.MainBranch) {
	row.Deployments = from.Deployments
	row.DeploymentsRead = from.DeploymentsRead
	row.RegistryReleases = from.RegistryReleases
	row.Environments = from.Environments
	row.EnvironmentsError = from.EnvironmentsError
}

// deploymentRow is what is kept of one repository's deployments, with the
// counts and reviews that move apart from them. Only the deployment fields of
// the row are set.
func (c *Client) deploymentRow(ctx context.Context, repo graphqlRepo, stop *atomic.Bool) dashboard.MainBranch {
	owner, name := repo.Owner.Login, repo.Name
	entry, _ := c.keptEntry(owner + "/" + name)
	row := dashboard.MainBranch{
		DeploymentsRead:  c.deploymentsRead(owner + "/" + name),
		RegistryReleases: entry.published,
	}
	var counted map[string]int
	row.Environments, counted = c.completeEnvironments(ctx, owner, name, repo.DefaultBranchRef, entry.environments, stop)
	row.Deployments = c.withBehind(ctx, owner, name, repo.DefaultBranchRef, entry.value, counted, stop)
	switch {
	case entry.forbidden:
		row.EnvironmentsError = dashboard.EnvironmentsForbidden
	case entry.refused || entry.failed:
		row.EnvironmentsError = dashboard.EnvironmentsUnreadable
	}

	return row
}

// completeEnvironments fills in how far behind each environment is and whether
// a waiting one has a reviewer. The kept value is never changed: it is shared
// with later refreshes. counted is every count asked for, unknown ones as 0, so
// the Deployed line doesn't ask again.
func (c *Client) completeEnvironments(ctx context.Context, owner, name string, ref *graphqlBranchRef, kept *dashboard.Environments, stop *atomic.Bool) (complete *dashboard.Environments, counted map[string]int) {
	if kept == nil {
		return nil, nil
	}
	counted = map[string]int{}
	out := *kept
	out.Items = slices.Clone(kept.Items)
	for i := range out.Items {
		env := &out.Items[i]
		if env.Live != nil && ref != nil && ref.Target.OID != "" {
			n, known := c.behindFor(ctx, owner, name, env.Name, env.Live.FullSHA, ref.Target.OID, stop)
			counted[behindKey(env.Name, env.Live.FullSHA)] = n
			if known {
				env.Behind = &n
			}
		}
		c.askForReview(ctx, owner, name, env, stop)
	}

	return &out, counted
}

// askForReview tells a waiting attempt that needs a person from one that only
// waits: GitHub calls both waiting, and only the run's pending deployments name
// a required reviewer. A rate limit sets stop, after which only what is already
// kept is used.
func (c *Client) askForReview(ctx context.Context, owner, name string, env *dashboard.Environment, stop *atomic.Bool) {
	if env.Attempt == nil || env.Attempt.State != dashboard.AttemptWaiting || env.Attempt.RunID == 0 {
		return
	}
	wait, kept := c.requiredChecks.cachedReview(env.Attempt.RunID)
	if !kept {
		if stop != nil && stop.Load() {
			return
		}
		var err error
		wait, err = c.keptReviewWait(ctx, owner, name, env.Attempt.FullSHA, env.Attempt.RunID)
		if rateLimited(err) && stop != nil {
			stop.Store(true)
		}
	}
	for _, review := range wait.Environments {
		if review.Name == env.Name && !c.requiredChecks.environmentApproved(env.Attempt.RunID, review.ID) {
			env.Attempt = c.underReview(*env.Attempt, review, wait)

			return
		}
	}
}

// underReview is attempt as one waiting for review of wait's run.
func (c *Client) underReview(attempt dashboard.DeploymentAttempt, review dashboard.ReviewEnvironment, wait dashboard.ReviewWait) *dashboard.DeploymentAttempt {
	attempt.State, attempt.CanApprove, attempt.CannotApprove = dashboard.AttemptApproval, review.CanApprove, review.Blocked
	if review.CanApprove {
		attempt.Environments = c.environmentsOneApprovalDeploys(attempt.RunID, wait)
	}

	return &attempt
}

// environmentsOneApprovalDeploys names, in order, what approving the run
// reviews: every environment of its wait the owner may approve and hasn't.
func (c *Client) environmentsOneApprovalDeploys(runID int64, wait dashboard.ReviewWait) []string {
	var names []string
	for _, e := range wait.Environments {
		if e.CanApprove && !c.requiredChecks.environmentApproved(runID, e.ID) {
			names = append(names, e.Name)
		}
	}
	slices.Sort(names)

	return names
}

func rateLimited(err error) bool {
	clientErr, ok := errors.AsType[*dashboard.ClientError](err)

	return ok && clientErr.Kind == dashboard.ForgeErrorRateLimited
}

// deploymentRowsForAll is deploymentRow for every repository of a sweep, read
// first where needed, bounded concurrently, keyed by "owner/name".
func (c *Client) deploymentRowsForAll(ctx context.Context, repos []graphqlRepo) map[string]dashboard.MainBranch {
	c.deploymentsForAll(ctx, repos)
	result := make(map[string]dashboard.MainBranch, len(repos))
	var mu sync.Mutex
	sem := make(chan struct{}, dashboard.DefaultMaxConcurrency)
	var wg sync.WaitGroup
	var stop atomic.Bool
	for _, r := range repos {
		sem <- struct{}{}
		wg.Go(func() {
			defer func() { <-sem }()
			row := c.deploymentRow(ctx, r, &stop)
			mu.Lock()
			defer mu.Unlock()
			result[r.Owner.Login+"/"+r.Name] = row
		})
	}
	wg.Wait()

	return result
}
