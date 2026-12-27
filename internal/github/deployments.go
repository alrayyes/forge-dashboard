package github

import (
	"cmp"
	"context"
	"fmt"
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
)

// deploymentsEntry is the last answer for one repository. A refused read keeps
// nil and waits refusalMemory, since a permission can be granted later.
type deploymentsEntry struct {
	value     []dashboard.MainBranchDeployment
	published []dashboard.PublishedPackage
	at        time.Time
	refused   bool
}

func (e deploymentsEntry) fresh() bool {
	if e.refused {
		return time.Since(e.at) < refusalMemory
	}

	return time.Since(e.at) < deploymentsTTL
}

type deploymentNode struct {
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
	LatestStatus *struct {
		CreatedAt      time.Time `json:"createdAt"`
		LogURL         string    `json:"logUrl"`
		EnvironmentURL string    `json:"environmentUrl"`
	} `json:"latestStatus"`
}

type deploymentsPage struct {
	Deployments struct {
		Nodes []deploymentNode `json:"nodes"`
	} `json:"deployments"`
	Releases struct {
		Nodes []releaseNode `json:"nodes"`
	} `json:"releases"`
}

// keptDeployments is the last answer read for a repository, asking nothing.
func (c *Client) keptDeployments(fullName string) []dashboard.MainBranchDeployment {
	if held, ok := c.deployments.Load(fullName); ok {
		entry, _ := held.(deploymentsEntry)

		return entry.value
	}

	return nil
}

// deploymentsRead reports whether the kept answer is one the forge gave.
func (c *Client) deploymentsRead(fullName string) bool {
	held, ok := c.deployments.Load(fullName)
	if !ok {
		return false
	}
	entry, _ := held.(deploymentsEntry)

	return !entry.refused
}

// keptRegistryReleases is what the last deployments read said was published,
// asking nothing.
func (c *Client) keptRegistryReleases(fullName string) []dashboard.PublishedPackage {
	if held, ok := c.deployments.Load(fullName); ok {
		entry, _ := held.(deploymentsEntry)

		return entry.published
	}

	return nil
}

// deploymentsForAll gives each repository's deployments, keyed by "owner/name".
// A repository whose answer is kept and fresh costs nothing; the rest share
// batched requests. A repository the forge refuses reads as having none, and
// isn't asked again for refusalMemory. A request that fails keeps the last
// answer and is tried again at the next refresh.
func (c *Client) deploymentsForAll(ctx context.Context, repos []graphqlRepo) map[string][]dashboard.MainBranchDeployment {
	result := make(map[string][]dashboard.MainBranchDeployment, len(repos))
	var stale []graphqlRepo
	for _, r := range repos {
		full := r.Owner.Login + "/" + r.Name
		if held, ok := c.deployments.Load(full); ok {
			if entry, _ := held.(deploymentsEntry); entry.fresh() {
				result[full] = entry.value

				continue
			}
		}
		stale = append(stale, r)
	}

	for len(stale) > 0 {
		batch := stale[:min(appRepoBatchSize, len(stale))]
		stale = stale[len(batch):]
		c.readDeploymentBatch(ctx, batch, result)
	}

	return result
}

func (c *Client) readDeploymentBatch(ctx context.Context, batch []graphqlRepo, result map[string][]dashboard.MainBranchDeployment) {
	query, vars := buildDeploymentsQuery(batch)
	aliases := make([]string, len(batch))
	for i := range batch {
		aliases[i] = fmt.Sprintf("r%d", i)
	}
	var resp map[string]*deploymentsPage
	failed, err := c.graphqlDoPartial(withOnlyPermanentPartial(ctx), query, vars, aliases, &resp)
	for _, r := range batch {
		// A failed request leaves the last answer in place.
		full := r.Owner.Login + "/" + r.Name
		result[full] = c.keptDeployments(full)
	}
	if err != nil {
		return
	}

	published := map[string][]dashboard.PublishedPackage{}
	commits := map[string]map[string]string{}
	for i, r := range batch {
		full := r.Owner.Login + "/" + r.Name
		page := resp[aliases[i]]
		if _, bad := failed[aliases[i]]; bad || page == nil {
			c.deployments.Store(full, deploymentsEntry{at: time.Now(), refused: true})
			result[full] = nil

			continue
		}
		result[full] = deploymentsFrom(page.Deployments.Nodes)
		published[full] = registryReleasesFrom(full, page.Deployments.Nodes, page.Releases.Nodes)
		commits[full] = tagCommits(page.Releases.Nodes)
	}
	c.nameRegistryReleases(ctx, batch, published, commits)
	for full, releases := range published {
		c.deployments.Store(full, deploymentsEntry{value: result[full], published: releases, at: time.Now()})
	}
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
		fmt.Fprintf(&query, "  r%[1]d: repository(owner: $owner%[1]d, name: $name%[1]d) {\n    deployments(first: %[2]d, orderBy: {field: CREATED_AT, direction: DESC}) {\n      nodes {\n        environment state createdAt\n        commit { oid }\n        ref { name prefix }\n        latestStatus { createdAt logUrl environmentUrl }\n      }\n    }\n    releases(first: %[3]d, orderBy: {field: CREATED_AT, direction: DESC}) {\n      nodes { tagName isDraft tagCommit { oid } }\n    }\n  }\n", i, deploymentsWindow, releasesWindow)
	}
	query.WriteString("}")

	return query.String(), vars
}

// deploymentOutcome is how a deployment state counts: succeeded, failed, or
// neither (still going, torn down, abandoned).
func deploymentOutcome(state string) (dashboard.DeploymentState, bool) {
	switch state {
	case "ACTIVE", "INACTIVE":
		return dashboard.DeploymentSucceeded, true
	case "FAILURE", "ERROR":
		return dashboard.DeploymentFailed, true
	}

	return "", false
}

// deploymentsFrom keeps the newest finished deployment of each environment,
// newest first in nodes, failed environments first.
func deploymentsFrom(nodes []deploymentNode) []dashboard.MainBranchDeployment {
	var out []dashboard.MainBranchDeployment
	seen := map[string]int{}
	live := map[string]bool{}
	for _, n := range nodes {
		state, ok := deploymentOutcome(n.State)
		if !ok || n.Environment == "" {
			continue
		}
		i, known := seen[n.Environment]
		switch {
		case !known:
			seen[n.Environment] = len(out)
			out = append(out, deploymentFrom(n, state))
		case out[i].State == dashboard.DeploymentFailed && state == dashboard.DeploymentSucceeded && !live[n.Environment]:
			live[n.Environment] = true
			stillOn := deploymentFrom(n, state)
			out[i].Live = &dashboard.MainBranchDeploymentLive{Tag: stillOn.Tag, SHA: stillOn.SHA}
			out[i].LiveOID = stillOn.LiveOID
		}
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
