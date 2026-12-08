package github

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"

	ghsdk "github.com/google/go-github/v75/github"
)

// errNullRules is a rules read whose body was JSON null, which the SDK hands
// back as a nil result. It reads like an unreadable call, not like no rules.
var errNullRules = errors.New("github: rules read returned a null body")

// errRulesLinkLoop is a rules read whose next page doesn't come after the page
// just read, which would otherwise be read for ever.
var errRulesLinkLoop = errors.New("github: rules read links to a page it already read")

// branchRules reads every page of the rules that apply to a branch, a hundred
// to a page, so a rule on a later page isn't missed. A branch with one page
// costs one request. Each page counts as a REST call. An error on any page
// discards the pages before it, and so does a list past maxReportedPages or a
// link that doesn't advance: the caller reads each as an unreadable branch,
// never as a partial answer.
func (c *Client) branchRules(ctx context.Context, owner, name, branch string) (*ghsdk.BranchRules, error) {
	path := fmt.Sprintf("/repos/%s/%s/rules/branches/%s", owner, name, branch)
	opts := &ghsdk.ListOptions{PerPage: perPage}
	all := &ghsdk.BranchRules{}
	for pages := 0; ; pages++ {
		if pages == maxReportedPages {
			return nil, errPageCap
		}
		slog.Debug("github request", "method", http.MethodGet, "url", path, "page", opts.Page)
		rules, resp, err := c.restClient.Repositories.GetRulesForBranch(ctx, owner, name, branch, opts)
		if err != nil {
			warnUnreadable(ctx, path, resp, err)

			return nil, fmt.Errorf("read rules for %s/%s@%s: %w", owner, name, branch, err)
		}
		c.recordRESTSuccess(ctx, http.MethodGet, path, resp)
		if rules == nil {
			return nil, errNullRules
		}
		all.RequiredStatusChecks = append(all.RequiredStatusChecks, rules.RequiredStatusChecks...)
		all.RequiredLinearHistory = append(all.RequiredLinearHistory, rules.RequiredLinearHistory...)
		if resp.NextPage == 0 {
			return all, nil
		}
		if resp.NextPage <= opts.Page {
			return nil, errRulesLinkLoop
		}
		opts.Page = resp.NextPage
	}
}
