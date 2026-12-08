package github

import (
	"context"
	"strconv"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// pullRequestDetailsQuery reads everything the pull request dialog shows in one
// request (#1506): the description, the first comments and the reaction groups
// on each, with the first few people behind each reaction. The caps in the query
// are the contract's (dashboard.MaxDetailsComments, MaxReactionLogins), so a
// response can't outgrow them.
const pullRequestDetailsQuery = `
query($owner: String!, $name: String!, $number: Int!) {
  rateLimit { cost }
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      body
      lastEditedAt
      reactionGroups { content users(first: 10) { totalCount nodes { login } } }
      comments(first: 50) {
        totalCount
        nodes {
          databaseId
          createdAt
          lastEditedAt
          body
          author { login avatarUrl }
          reactionGroups { content users(first: 10) { totalCount nodes { login } } }
        }
      }
      reviewThreads(first: 100) {
        totalCount
        nodes { comments { totalCount } }
      }
    }
  }
}`

type graphqlReactionGroup struct {
	Content string `json:"content"`
	Users   struct {
		TotalCount int `json:"totalCount"`
		Nodes      []struct {
			Login string `json:"login"`
		} `json:"nodes"`
	} `json:"users"`
}

type graphqlDetailsAuthor struct {
	Login     string `json:"login"`
	AvatarURL string `json:"avatarUrl"`
}

// graphqlDetailsThread is the part of a pull request and of an issue that the
// dialog reads: the description, its reactions and the first comments.
type graphqlDetailsThread struct {
	// Selected by the issue query only.
	State          string                 `json:"state"`
	Body           string                 `json:"body"`
	LastEditedAt   *string                `json:"lastEditedAt"`
	ReactionGroups []graphqlReactionGroup `json:"reactionGroups"`
	Comments       struct {
		TotalCount int `json:"totalCount"`
		Nodes      []struct {
			DatabaseID     int64                  `json:"databaseId"`
			CreatedAt      string                 `json:"createdAt"`
			LastEditedAt   *string                `json:"lastEditedAt"`
			Body           string                 `json:"body"`
			Author         *graphqlDetailsAuthor  `json:"author"`
			ReactionGroups []graphqlReactionGroup `json:"reactionGroups"`
		} `json:"nodes"`
	} `json:"comments"`
}

// graphqlDetailsPullRequest adds to the shared thread what only a pull
// request has: its review threads, of which only the comment counts are read.
type graphqlDetailsPullRequest struct {
	graphqlDetailsThread

	ReviewThreads graphqlReviewThreads `json:"reviewThreads"`
}

type graphqlReviewThreads struct {
	TotalCount int `json:"totalCount"`
	Nodes      []struct {
		Comments struct {
			TotalCount int `json:"totalCount"`
		} `json:"comments"`
	} `json:"nodes"`
}

// count adds up the comments of the threads read, and says whether the forge
// has more threads than that.
func (t graphqlReviewThreads) count() (comments int, truncated bool) {
	for _, node := range t.Nodes {
		comments += node.Comments.TotalCount
	}

	return comments, t.TotalCount > len(t.Nodes)
}

type pullRequestDetailsResponse struct {
	Repository struct {
		PullRequest graphqlDetailsPullRequest `json:"pullRequest"`
	} `json:"repository"`
}

// GetPullRequestDetails implements dashboard.PullRequestDetailer: one GraphQL
// query for owner/name#number's description, comments, thumbs reactions and
// the number of review comments on lines of code.
func (c *Client) GetPullRequestDetails(ctx context.Context, owner, name string, number int) (dashboard.PullRequestDetails, error) {
	var resp pullRequestDetailsResponse
	vars := map[string]any{"owner": owner, "name": name, "number": number}
	if err := c.graphqlDo(ctx, pullRequestDetailsQuery, vars, &resp); err != nil {
		return dashboard.PullRequestDetails{}, asClientError(err)
	}
	pr := resp.Repository.PullRequest
	thread := threadDetails(pr.graphqlDetailsThread)
	reviewComments, reviewCommentsTruncated := pr.ReviewThreads.count()

	return dashboard.PullRequestDetails{
		Description:             thread.Description,
		Comments:                thread.Comments,
		CommentCount:            thread.CommentCount,
		CommentsTruncated:       thread.CommentsTruncated,
		ReviewCommentCount:      reviewComments,
		ReviewCommentsTruncated: reviewCommentsTruncated,
	}, nil
}

// threadDetails maps one description and its first comments to the shape both
// dialogs share, applying the contract's caps.
func threadDetails(thread graphqlDetailsThread) dashboard.IssueDetails {
	text, truncated := dashboard.CapText(thread.Body, dashboard.MaxDetailsBodyRunes)
	details := dashboard.IssueDetails{
		Description: dashboard.DetailsBody{
			Text: text, Format: dashboard.FormatMarkdown, Truncated: truncated,
			Edited: thread.LastEditedAt != nil, Reactions: reactionsOf(thread.ReactionGroups),
		},
		Comments:     []dashboard.DetailsComment{},
		CommentCount: thread.Comments.TotalCount,
	}
	for _, node := range thread.Comments.Nodes {
		if len(details.Comments) == dashboard.MaxDetailsComments {
			break
		}
		commentText, commentTruncated := dashboard.CapText(node.Body, dashboard.MaxDetailsBodyRunes)
		comment := dashboard.DetailsComment{
			ID: strconv.FormatInt(node.DatabaseID, 10), CreatedAt: node.CreatedAt, UpdatedAt: node.LastEditedAt, Edited: node.LastEditedAt != nil,
			Text: commentText, Format: dashboard.FormatMarkdown, Truncated: commentTruncated,
			Reactions: reactionsOf(node.ReactionGroups),
		}
		if node.Author != nil {
			comment.Author = &dashboard.Person{Login: node.Author.Login, AvatarURL: node.Author.AvatarURL}
		}
		details.Comments = append(details.Comments, comment)
	}
	details.CommentsTruncated = details.CommentCount > len(details.Comments)

	return details
}

// reactionsOf keeps the two reactions the dialog shows. A content with no
// group is a count of zero and an empty array, never missing.
func reactionsOf(groups []graphqlReactionGroup) dashboard.Reactions {
	reactions := dashboard.Reactions{
		ThumbsUp:   dashboard.Reaction{Logins: []string{}},
		ThumbsDown: dashboard.Reaction{Logins: []string{}},
	}
	for _, g := range groups {
		var logins []string
		for _, n := range g.Users.Nodes {
			logins = append(logins, n.Login)
		}
		reaction := dashboard.Reaction{Count: g.Users.TotalCount, Logins: dashboard.CapLogins(logins)}
		switch g.Content {
		case "THUMBS_UP":
			reactions.ThumbsUp = reaction
		case "THUMBS_DOWN":
			reactions.ThumbsDown = reaction
		}
	}

	return reactions
}
