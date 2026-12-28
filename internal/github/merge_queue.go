package github

import (
	"context"
	"fmt"
	"slices"
	"strings"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	ghsdk "github.com/google/go-github/v75/github"
)

const enqueuePullRequestMutation = `mutation($id: ID!, $head: GitObjectID) {
  enqueuePullRequest(input: {pullRequestId: $id, expectedHeadOid: $head}) { clientMutationId }
}`

// rememberMergeQueue keeps whether a base branch merges through a queue, as
// the last read of one of its pull requests said, so a merge needn't ask.
func (c *Client) rememberMergeQueue(owner, name, base string, queue bool) {
	key := owner + "/" + name + "@" + base
	if queue {
		c.mergeQueues.Store(key, struct{}{})

		return
	}
	c.mergeQueues.Delete(key)
}

func (c *Client) hasMergeQueue(owner, name, base string) bool {
	_, ok := c.mergeQueues.Load(owner + "/" + name + "@" + base)

	return ok
}

// mergeQueuesOf is the base branches of the repo that merge through a queue.
func (c *Client) mergeQueuesOf(fullName string) []string {
	var bases []string
	c.mergeQueues.Range(func(key, _ any) bool {
		k, _ := key.(string)
		if base, ok := strings.CutPrefix(k, fullName+"@"); ok {
			bases = append(bases, base)
		}

		return true
	})
	slices.Sort(bases)

	return bases
}

// refusedForMergeQueue says whether GitHub refused a direct merge because the
// branch merges through a queue, which covers a queue no read has shown yet,
// as after a restart.
func refusedForMergeQueue(err error) bool {
	return strings.Contains(strings.ToLower(err.Error()), "merge queue")
}

// enqueue adds pr to its base branch's merge queue. GitHub's REST merge can't
// merge there, and the queue picks the method and the message itself. It
// answers ErrMergeQueued once the pull request is in.
func (c *Client) enqueue(ctx context.Context, owner, name string, number int, pr *ghsdk.PullRequest, expectedHeadSHA string) error {
	vars := map[string]any{"id": pr.GetNodeID(), "head": nil}
	if expectedHeadSHA != "" {
		vars["head"] = expectedHeadSHA
	}
	err := c.graphqlMutate(ctx, enqueuePullRequestMutation, vars)
	if err == nil {
		return dashboard.ErrMergeQueued
	}
	if c.headMovedSince(ctx, owner, name, number, expectedHeadSHA, err) {
		return fmt.Errorf("%w: %w", dashboard.ErrHeadMoved, err)
	}

	return fmt.Errorf("%w: %w", dashboard.ErrEnqueueRefused, err)
}
