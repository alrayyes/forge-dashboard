package github

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"strings"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	ghsdk "github.com/google/go-github/v75/github"
)

// annotateUpToDateRule sets BaseRequiresUpToDate on every behind pull request,
// from its base branch's protection. The answer is cached per branch, so a
// refresh costs no call per pull request, and a pull request that isn't behind
// costs none at all.
func (c *Client) annotateUpToDateRule(ctx context.Context, prs []dashboard.PullRequest) {
	for i := range prs {
		if !prs[i].Behind || prs[i].BaseBranch == "" {
			continue
		}
		owner, name, ok := strings.Cut(prs[i].Repo, "/")
		if !ok {
			continue
		}
		prs[i].BaseRequiresUpToDate = c.requiresUpToDate(ctx, owner, name, prs[i].BaseBranch)
	}
}

// requiresUpToDate answers whether the base branch must be up to date to
// merge, from classic branch protection's "strict" flag and from the
// rulesets' required_status_checks rules (strict_required_status_checks_policy),
// either one being enough. It is nil only when neither source could be read,
// since nothing is guessed. A branch with no classic rule and no strict
// ruleset reads false. Both reads are cached together per branch. A read that
// failed without a definitive answer doesn't take away what is still held.
func (c *Client) requiresUpToDate(ctx context.Context, owner, name, base string) *bool {
	key := owner + "/" + name + "@" + base
	if cached, ok := c.upToDate.Cached(key); ok {
		return cached
	}
	classic, classicFailed := c.classicUpToDate(ctx, owner, name, base)
	strict, rulesRead, rulesFailed := c.rulesetUpToDate(ctx, owner, name, base)
	var required *bool
	switch {
	case (classic != nil && *classic) || strict:
		required = new(true)
	case classic != nil || rulesRead:
		required = new(false)
	}
	if (classicFailed || rulesFailed) && (required == nil || !*required) {
		if kept, ok := c.upToDate.Keep(key); ok {
			return kept
		}
	}
	if ctx.Err() != nil {
		return nil
	}
	c.upToDate.Store(key, required)

	return required
}

// rulesetUpToDate reads the rules that apply to a branch and reports whether
// a required_status_checks rule asks for it to be up to date, whether the read
// gave an answer at all, and whether it failed in a way that may pass.
func (c *Client) rulesetUpToDate(ctx context.Context, owner, name, base string) (strict, read, failed bool) {
	rules, err := c.branchRules(ctx, owner, name, base)
	if err != nil {
		slog.Debug("github rulesets unreadable, up-to-date rule comes from branch protection alone", "repo", owner+"/"+name, "branch", base, "error", err)

		return false, false, !definitive(err)
	}
	for _, rule := range rules.RequiredStatusChecks {
		if rule.Parameters.StrictRequiredStatusChecksPolicy {
			return true, true, false
		}
	}

	return false, true, false
}

// classicUpToDate reads the classic branch protection's "strict" flag: nil
// when it can't be read (no admin scope) or the branch has no classic rule.
// failed is a read that may answer another time.
func (c *Client) classicUpToDate(ctx context.Context, owner, name, base string) (strict *bool, failed bool) {
	path := fmt.Sprintf("/repos/%s/%s/branches/%s/protection/required_status_checks", owner, name, base)
	slog.Debug("github request", "method", http.MethodGet, "url", path)
	prot, resp, err := c.restClient.Repositories.GetRequiredStatusChecks(ctx, owner, name, base)
	switch {
	case err == nil:
		c.recordRESTSuccess(ctx, http.MethodGet, path, resp)

		return new(prot.Strict), false
	case errors.Is(err, ghsdk.ErrBranchNotProtected):
	default:
		warnUnreadable(ctx, path, resp, err)
		slog.Debug("github branch protection unreadable, up-to-date rule stays unknown", "repo", owner+"/"+name, "branch", base, "error", err)
	}

	return nil, !definitive(err)
}
