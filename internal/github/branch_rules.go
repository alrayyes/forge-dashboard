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

// branchRules reads every page of the rules that apply to a branch, a hundred
// to a page, so a rule on a later page isn't missed. A branch with one page
// costs one request. Each page counts as a REST call.
func (c *Client) branchRules(ctx context.Context, owner, name, branch string) (*ghsdk.BranchRules, error) {
	path := fmt.Sprintf("/repos/%s/%s/rules/branches/%s", owner, name, branch)
	opts := &ghsdk.ListOptions{PerPage: perPage}
	all := &ghsdk.BranchRules{}
	for {
		slog.Debug("github request", "method", http.MethodGet, "url", path, "page", opts.Page)
		rules, resp, err := c.restClient.Repositories.GetRulesForBranch(ctx, owner, name, branch, opts)
		if err != nil {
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
		opts.Page = resp.NextPage
	}
}
