package forgejo

import (
	"context"
	"fmt"
	"log/slog"
	"net/http"
	"strconv"
	"strings"

	"code.gitea.io/sdk/gitea"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/requestlog"
)

// GetMilestoneIssues implements dashboard.MilestoneIssueReader. number is the
// milestone's ID, which is what Forgejo calls it. The list is filtered to
// issues on the server (type=issues), so the pull requests Forgejo counts in a
// milestone's own totals are left out of the counts here too. Forgejo's issue
// read doesn't name the pull request that closed an issue, so closedBy is
// always nil.
//
// The cursor is "<page>.<limit>": Forgejo pages by number, and a page of
// another size would skip or repeat issues.
func (c *Client) GetMilestoneIssues(ctx context.Context, owner, name string, number int, state dashboard.MilestoneIssueState, cursor string, limit int) (dashboard.MilestoneIssuesRead, error) {
	page, ok := milestonePage(cursor, limit)
	if !ok {
		return dashboard.MilestoneIssuesRead{}, dashboard.ErrInvalidCursor
	}
	c = c.withContext(ctx)

	base := fmt.Sprintf("/repos/%s/%s", owner, name)
	slog.Debug("forgejo request", "method", http.MethodGet, "url", base+"/milestones")
	milestone, resp, err := c.sdk.GetMilestone(owner, name, int64(number))
	if err != nil {
		return dashboard.MilestoneIssuesRead{}, c.forgejoError(ctx, http.MethodGet, base+"/milestones", resp, err)
	}
	c.recordRequest(ctx, http.MethodGet, base+"/milestones", resp.StatusCode, requestlog.OutcomeSuccess)

	opt := gitea.ListIssueOption{
		Page: page, PageSize: limit,
		State: giteaState(state), Type: gitea.IssueTypeIssue, Milestones: []string{strconv.Itoa(number)},
	}
	issues, resp, err := c.sdk.ListRepoIssues(owner, name, opt)
	if err != nil {
		return dashboard.MilestoneIssuesRead{}, c.forgejoError(ctx, http.MethodGet, base+"/issues", resp, err)
	}
	c.recordRequest(ctx, http.MethodGet, base+"/issues", resp.StatusCode, requestlog.OutcomeSuccess)

	fullName := owner + "/" + name
	moreURL := fmt.Sprintf("%s/%s/milestone/%d", c.instanceURL, fullName, number)
	header := toMilestone(milestone, "")
	read := dashboard.MilestoneIssuesRead{
		Repo: fullName,
		Milestone: dashboard.MilestoneHeader{
			Number: header.Number, Title: header.Title, State: header.State, DueOn: header.DueOn, URL: moreURL,
		},
		Items: make([]dashboard.MilestoneIssue, 0, len(issues)),
	}
	// The list's own total is the count of the state it was asked for; the
	// other state, or both, are one item reads for their totals.
	if read.OpenCount, read.ClosedCount, err = c.stateCounts(ctx, owner, name, number, state, totalCount(resp)); err != nil {
		return dashboard.MilestoneIssuesRead{}, err
	}
	for _, i := range issues {
		item := milestoneItem(i, fullName, toMilestone(milestone, ""))
		item.Milestone.OpenCount, item.Milestone.ClosedCount, item.Milestone.URL = read.OpenCount, read.ClosedCount, moreURL
		read.Items = append(read.Items, item)
	}
	if resp.NextPage != 0 {
		next := fmt.Sprintf("%d.%d", resp.NextPage, limit)
		read.NextCursor, read.MoreURL = &next, &moreURL
	}

	return read, nil
}

// stateCounts is the open and closed issue totals. The list's own total is the
// one of the state it was asked for; the other, or both, are one item reads.
func (c *Client) stateCounts(ctx context.Context, owner, name string, number int, state dashboard.MilestoneIssueState, listed int) (int, int, error) {
	counts := map[dashboard.MilestoneIssueState]int{}
	if state != dashboard.MilestoneIssuesAll {
		counts[state] = listed
	}
	for _, want := range []dashboard.MilestoneIssueState{dashboard.MilestoneIssuesOpen, dashboard.MilestoneIssuesClosed} {
		if _, have := counts[want]; have {
			continue
		}
		total, err := c.countIssues(ctx, owner, name, number, want)
		if err != nil {
			return 0, 0, err
		}
		counts[want] = total
	}

	return counts[dashboard.MilestoneIssuesOpen], counts[dashboard.MilestoneIssuesClosed], nil
}

func milestoneItem(i *gitea.Issue, fullName string, milestone *dashboard.Milestone) dashboard.MilestoneIssue {
	item := dashboard.MilestoneIssue{
		Forge: dashboard.ForgeForgejo, Repo: fullName, Number: int(i.Index), Title: i.Title, URL: i.HTMLURL,
		Author: posterLogin(i.Poster), AuthorAvatarURL: posterAvatarURL(i.Poster), Labels: toLabels(i.Labels),
		CreatedAt: i.Created, UpdatedAt: i.Updated, Milestone: milestone,
		State: dashboard.IssueStateOpen,
	}
	if i.State == gitea.StateClosed {
		item.State = dashboard.IssueStateClosed
		item.ClosedAt = i.Closed
	}

	return item
}

// countIssues is how many issues, pull requests left out, a milestone holds in
// one state: a one item page's total.
func (c *Client) countIssues(ctx context.Context, owner, name string, number int, state dashboard.MilestoneIssueState) (int, error) {
	path := fmt.Sprintf("/repos/%s/%s/issues", owner, name)
	opt := gitea.ListIssueOption{
		Page: 1, PageSize: 1,
		State: giteaState(state), Type: gitea.IssueTypeIssue, Milestones: []string{strconv.Itoa(number)},
	}
	_, resp, err := c.sdk.ListRepoIssues(owner, name, opt)
	if err != nil {
		return 0, c.forgejoError(ctx, http.MethodGet, path, resp, err)
	}
	c.recordRequest(ctx, http.MethodGet, path, resp.StatusCode, requestlog.OutcomeSuccess)

	return totalCount(resp), nil
}

// totalCount reads Forgejo's X-Total-Count, 0 when it is absent.
func totalCount(resp *gitea.Response) int {
	n, _ := strconv.Atoi(resp.Header.Get("X-Total-Count"))

	return n
}

func giteaState(state dashboard.MilestoneIssueState) gitea.StateType {
	switch state {
	case dashboard.MilestoneIssuesOpen:
		return gitea.StateOpen
	case dashboard.MilestoneIssuesClosed:
		return gitea.StateClosed
	default:
		return gitea.StateAll
	}
}

// milestonePage reads a cursor: the first page when empty, else "<page>.<limit>"
// for a page of the same size.
func milestonePage(cursor string, limit int) (int, bool) {
	if cursor == "" {
		return 1, true
	}
	pageText, sizeText, found := strings.Cut(cursor, ".")
	page, perr := strconv.Atoi(pageText)
	size, serr := strconv.Atoi(sizeText)
	if !found || perr != nil || serr != nil || page < 1 || size != limit {
		return 0, false
	}

	return page, true
}

// The handler finds this through dashboard.MilestoneIssueReader.
var _ dashboard.MilestoneIssueReader = (*Client)(nil)
