package github

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"net/http"
	"slices"
	"strings"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

const (
	// deploymentsTTL is how long a repository's deployments are kept before the
	// next refresh asks again.
	deploymentsTTL = 5 * time.Minute
	// deploymentsWindow is how many of a repository's newest deployments are read.
	deploymentsWindow = 50
	// releasesWindow is how many of a repository's newest releases a deployment
	// is matched against (registry_releases.go).
	releasesWindow = 30
	// maxEnvironments bounds what one row carries.
	maxEnvironments = 10
	// deploymentsBatchSize is how many repositories one query reads: twenty
	// busy ones have been too much for GitHub.
	deploymentsBatchSize = 10
)

// deploymentsEntry is what is kept of one repository's deployments. A refused
// read keeps nothing and waits refusalMemory, since a permission can be granted
// later.
type deploymentsEntry struct {
	value        []dashboard.MainBranchDeployment
	environments *dashboard.Environments
	published    []dashboard.PublishedPackage
	at           time.Time
	// answered is true once the forge has said anything about the repository.
	answered, refused, forbidden bool
	// failed marks a last read that got no answer, and dropped one a delivery
	// made out of date. Either is read again at the next refresh.
	failed, dropped bool
}

func (e deploymentsEntry) fresh() bool {
	if e.failed || e.dropped {
		return false
	}
	if e.refused {
		return time.Since(e.at) < refusalMemory
	}

	return time.Since(e.at) < deploymentsTTL
}

type deploymentNode struct {
	ID          string    `json:"id"`
	Environment string    `json:"environment"`
	State       string    `json:"state"`
	CreatedAt   time.Time `json:"createdAt"`
	Commit      *struct {
		OID string `json:"oid"`
	} `json:"commit"`
	Ref *struct {
		Name   string `json:"name"`
		Prefix string `json:"prefix"`
	} `json:"ref"`
	Creator *struct {
		Login     string `json:"login"`
		AvatarURL string `json:"avatarUrl"`
		URL       string `json:"url"`
	} `json:"creator"`
	LatestStatus *deploymentStatusNode `json:"latestStatus"`
}

type deploymentStatusNode struct {
	State          string    `json:"state"`
	CreatedAt      time.Time `json:"createdAt"`
	LogURL         string    `json:"logUrl"`
	EnvironmentURL string    `json:"environmentUrl"`
}

type deploymentsPage struct {
	URL         string `json:"url"`
	Deployments struct {
		Nodes    []deploymentNode `json:"nodes"`
		PageInfo struct {
			HasNextPage bool `json:"hasNextPage"`
		} `json:"pageInfo"`
	} `json:"deployments"`
	Releases struct {
		Nodes []releaseNode `json:"nodes"`
	} `json:"releases"`
}

func (c *Client) keptEntry(fullName string) (deploymentsEntry, bool) {
	held, ok := c.deployments.Load(fullName)
	if !ok {
		return deploymentsEntry{}, false
	}
	entry, ok := held.(deploymentsEntry)

	return entry, ok
}

// deploymentsRead reports whether the kept answer is one the forge gave.
func (c *Client) deploymentsRead(fullName string) bool {
	entry, _ := c.keptEntry(fullName)

	return entry.answered && !entry.refused
}

// deploymentsDropped reports whether nothing usable is kept, so a refresh of
// one repository has to read it.
func (c *Client) deploymentsDropped(fullName string) bool {
	entry, held := c.keptEntry(fullName)

	return !held || entry.dropped
}

// dropDeployments makes the next fetch read a repository again. The last answer
// stays until that read gives another, so a failed one doesn't lose what had
// failed. A refusal is forgotten: it may have been lifted.
func (c *Client) dropDeployments(fullName string) {
	entry, held := c.keptEntry(fullName)
	switch {
	case !held:
	case entry.refused:
		c.deployments.Delete(fullName)
	default:
		entry.dropped = true
		c.deployments.Store(fullName, entry)
	}
}

// deploymentsForAll reads and keeps the deployments of each repository whose
// kept answer isn't fresh, sharing batched requests. A repository the forge
// refuses reads as having none, and isn't asked again for refusalMemory. A
// request that fails keeps the last answer and is tried again at the next
// refresh.
func (c *Client) deploymentsForAll(ctx context.Context, repos []graphqlRepo) {
	var stale []graphqlRepo
	for _, r := range repos {
		if entry, held := c.keptEntry(r.Owner.Login + "/" + r.Name); !held || !entry.fresh() {
			stale = append(stale, r)
		}
	}

	for batch := range slices.Chunk(stale, deploymentsBatchSize) {
		if !c.readDeploymentBatch(ctx, batch) {
			c.readDeploymentBatch(ctx, batch[:len(batch)/2])
			c.readDeploymentBatch(ctx, batch[len(batch)/2:])
		}
	}
}

// readDeploymentBatch reads one batch. It reports false for a query GitHub
// found too much for more than one repository, which halves may pass.
func (c *Client) readDeploymentBatch(ctx context.Context, batch []graphqlRepo) bool {
	query, vars := buildDeploymentsQuery(batch)
	aliases := make([]string, len(batch))
	for i := range batch {
		aliases[i] = fmt.Sprintf("r%d", i)
	}
	answer := deploymentsAnswer{kinds: map[string]dashboard.ForgeErrorKind{}}
	var err error
	answer.failed, err = c.graphqlDoPartial(withAliasKinds(withOnlyPermanentPartial(ctx), answer.kinds), query, vars, aliases, &answer.pages)
	if err != nil {
		if len(batch) > 1 && smallerMayPass(err) {
			return false
		}
		for _, r := range batch {
			c.keepUnread(r.Owner.Login + "/" + r.Name)
		}

		return true
	}
	c.keepDeployments(ctx, batch, answer)

	return true
}

// deploymentsAnswer is one batch's reply, keyed by alias.
type deploymentsAnswer struct {
	pages  map[string]*deploymentsPage
	failed map[string]struct{}
	kinds  map[string]dashboard.ForgeErrorKind
}

// keepDeployments stores what answer says of each repository of batch.
func (c *Client) keepDeployments(ctx context.Context, batch []graphqlRepo, answer deploymentsAnswer) {
	var read []readDeploymentsOf
	published := map[string][]dashboard.PublishedPackage{}
	commits := map[string]map[string]string{}
	for i, r := range batch {
		full, alias := r.Owner.Login+"/"+r.Name, fmt.Sprintf("r%d", i)
		page := answer.pages[alias]
		if _, bad := answer.failed[alias]; bad {
			c.deployments.Store(full, deploymentsEntry{
				at: time.Now(), answered: true, refused: true,
				forbidden: answer.kinds[alias] == dashboard.ForgeErrorUnauthorized,
			})

			continue
		}
		if page == nil {
			c.keepUnread(full)

			continue
		}
		published[full] = registryReleasesFrom(full, page.Deployments.Nodes, page.Releases.Nodes)
		commits[full] = tagCommits(page.Releases.Nodes)
		read = append(read, readDeploymentsOf{full: full, page: page, histories: environmentHistories(page.Deployments.Nodes)})
	}
	c.nameRegistryReleases(ctx, batch, published, commits)
	c.timeReplacedDeployments(ctx, read)
	for _, r := range read {
		c.deployments.Store(r.full, deploymentsEntry{
			value:        deploymentsFrom(r.histories),
			environments: environmentsFrom(r.full, r.page, r.histories),
			published:    published[r.full],
			at:           time.Now(),
			answered:     true,
		})
	}
}

// keepUnread marks a repository whose read got no answer, keeping what it had.
func (c *Client) keepUnread(fullName string) {
	entry, _ := c.keptEntry(fullName)
	entry.failed = true
	c.deployments.Store(fullName, entry)
}

// smallerMayPass reports whether a query of fewer repositories may pass where
// this one failed: GitHub refused its cost, or ran out of time on it.
func smallerMayPass(err error) bool {
	apiErr, ok := errors.AsType[*apiError](err)
	if !ok {
		return false
	}

	return apiErr.tooHeavy || apiErr.fault == dashboard.FaultTimeout ||
		apiErr.status == http.StatusBadGateway || apiErr.status == http.StatusGatewayTimeout
}

// buildDeploymentsQuery asks for each repository's newest deployments under its
// own alias. Owner and name go in as variables, never into the query text.
func buildDeploymentsQuery(batch []graphqlRepo) (string, map[string]any) {
	var query strings.Builder
	vars := map[string]any{}

	query.WriteString("query(")
	for i, r := range batch {
		fmt.Fprintf(&query, "$owner%[1]d: String!, $name%[1]d: String!, ", i)
		vars[fmt.Sprintf("owner%d", i)] = r.Owner.Login
		vars[fmt.Sprintf("name%d", i)] = r.Name
	}
	query.WriteString(") {\n  rateLimit {\n    cost\n  }\n")
	for i := range batch {
		fmt.Fprintf(&query, "  r%[1]d: repository(owner: $owner%[1]d, name: $name%[1]d) {\n    url\n    deployments(first: %[2]d, orderBy: {field: CREATED_AT, direction: DESC}) {\n      nodes {\n        id environment state createdAt\n        commit { oid }\n        ref { name prefix }\n        creator { login avatarUrl url }\n        latestStatus { state createdAt logUrl environmentUrl }\n      }\n      pageInfo { hasNextPage }\n    }\n    releases(first: %[3]d, orderBy: {field: CREATED_AT, direction: DESC}) {\n      nodes { tagName isDraft tagCommit { oid } }\n    }\n  }\n", i, deploymentsWindow, releasesWindow)
	}
	query.WriteString("}")

	return query.String(), vars
}

// deploymentOutcome is how a deployment state counts: succeeded, failed, or
// neither (still going, torn down, abandoned).
func deploymentOutcome(state string) (dashboard.DeploymentState, bool) {
	switch state {
	case "ACTIVE", "INACTIVE", "SUCCESS":
		return dashboard.DeploymentSucceeded, true
	case "FAILURE", "ERROR":
		return dashboard.DeploymentFailed, true
	}

	return "", false
}

// deploymentsFrom is what the default-branch row's Deployed line holds: the
// newest finished deployment of each environment, failed environments first.
func deploymentsFrom(histories []environmentHistory) []dashboard.MainBranchDeployment {
	var out []dashboard.MainBranchDeployment
	for _, h := range histories {
		if h.finished == nil {
			continue
		}
		state, _ := deploymentOutcome(h.finished.State)
		line := deploymentFrom(*h.finished, state)
		if state == dashboard.DeploymentFailed && h.live != nil {
			stillOn := deploymentFrom(*h.live, dashboard.DeploymentSucceeded)
			line.Live = &dashboard.MainBranchDeploymentLive{Tag: stillOn.Tag, SHA: stillOn.SHA}
			line.LiveOID = stillOn.LiveOID
		}
		out = append(out, line)
	}

	slices.SortStableFunc(out, func(a, b dashboard.MainBranchDeployment) int {
		if c := cmp.Compare(failedFirst(a), failedFirst(b)); c != 0 {
			return c
		}

		return strings.Compare(a.Environment, b.Environment)
	})

	return out[:min(len(out), maxEnvironments)]
}

func failedFirst(d dashboard.MainBranchDeployment) int {
	if d.State == dashboard.DeploymentFailed {
		return 0
	}

	return 1
}

func deploymentFrom(n deploymentNode, state dashboard.DeploymentState) dashboard.MainBranchDeployment {
	out := dashboard.MainBranchDeployment{Environment: n.Environment, State: state}
	if n.Commit != nil {
		out.SHA = dashboard.ShortSHA(n.Commit.OID)
		if state == dashboard.DeploymentSucceeded {
			out.LiveOID = n.Commit.OID
		}
	}
	if n.Ref != nil && n.Ref.Prefix == "refs/tags/" {
		out.Tag = n.Ref.Name
	}
	at := n.CreatedAt
	if n.LatestStatus != nil {
		if !n.LatestStatus.CreatedAt.IsZero() {
			at = n.LatestStatus.CreatedAt
		}
		if strings.HasPrefix(n.LatestStatus.LogURL, "https://") || strings.HasPrefix(n.LatestStatus.LogURL, "http://") {
			out.URL = n.LatestStatus.LogURL
		}
	}
	out.At = timePtr(at)

	return out
}
