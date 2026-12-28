package github

import (
	"context"
	"fmt"
	"strings"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// queueExitQuery asks for the newest of a pull request's comings and goings in
// a merge queue. Sent only for one a read showed queued and no longer does.
const queueExitQuery = `query($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      timelineItems(last: 1, itemTypes: [ADDED_TO_MERGE_QUEUE_EVENT, REMOVED_FROM_MERGE_QUEUE_EVENT]) {
        nodes {
          __typename
          ... on RemovedFromMergeQueueEvent { reason actor { login } }
        }
      }
    }
  }
}`

type queueExitData struct {
	Repository struct {
		PullRequest struct {
			TimelineItems struct {
				Nodes []struct {
					TypeName string `json:"__typename"`
					Reason   string `json:"reason"`
					Actor    *struct {
						Login string `json:"login"`
					} `json:"actor"`
				} `json:"nodes"`
			} `json:"timelineItems"`
		} `json:"pullRequest"`
	} `json:"repository"`
}

// ReadQueueExit implements dashboard.QueueExitReader from the pull request's
// timeline. The reason there is a free string, so it is matched loosely against
// the values the dequeued delivery sends.
func (c *Client) ReadQueueExit(ctx context.Context, owner, name string, number int) (dashboard.QueueExit, bool, error) {
	var data queueExitData
	vars := map[string]any{"owner": owner, "name": name, "number": number}
	if err := c.graphqlDo(ctx, queueExitQuery, vars, &data); err != nil {
		return dashboard.QueueExit{}, false, fmt.Errorf("github: read merge queue exit: %w", err)
	}
	nodes := data.Repository.PullRequest.TimelineItems.Nodes
	if len(nodes) == 0 || nodes[0].TypeName != "RemovedFromMergeQueueEvent" {
		return dashboard.QueueExit{}, false, nil
	}
	reason, dropped := queueExitReason(strings.NewReplacer(" ", "_", "-", "_").Replace(nodes[0].Reason))
	if !dropped {
		return dashboard.QueueExit{}, false, nil
	}
	exit := dashboard.QueueExit{Number: number, Reason: reason}
	if nodes[0].Actor != nil {
		exit.By = nodes[0].Actor.Login
	}

	return exit, true, nil
}
