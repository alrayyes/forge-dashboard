package github

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"strconv"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/apistats"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// errBillingNotRead is all a failed billing read says: nothing of the reply.
var errBillingNotRead = errors.New("read billing")

// usageReport is the part of a usage report that is read.
type usageReport struct {
	UsageItems []struct {
		Product        string  `json:"product"`
		SKU            string  `json:"sku"`
		UnitType       string  `json:"unitType"`
		RepositoryName string  `json:"repositoryName"`
		Quantity       float64 `json:"quantity"`
		DiscountAmount float64 `json:"discountAmount"`
	} `json:"usageItems"`
}

// ReadBillingUsage reads org's usage report for one month
// (GET /organizations/{org}/settings/billing/usage). It needs the
// installation's organization Administration read. A refusal is
// dashboard.ErrBillingRefused, and no report dashboard.ErrBillingUnavailable.
func (c *Client) ReadBillingUsage(ctx context.Context, org string, year int, month time.Month) ([]dashboard.BillingItem, error) {
	return c.readUsage(ctx, "organizations/"+url.PathEscape(org), year, month)
}

// ReadUserBillingUsage is ReadBillingUsage for a person's own account
// (GET /users/{username}/settings/billing/usage). GitHub answers only that
// person's user access token, and needs the Plan account permission read.
func (c *Client) ReadUserBillingUsage(ctx context.Context, login string, year int, month time.Month) ([]dashboard.BillingItem, error) {
	return c.readUsage(ctx, "users/"+url.PathEscape(login), year, month)
}

func (c *Client) readUsage(ctx context.Context, account string, year int, month time.Month) ([]dashboard.BillingItem, error) {
	query := url.Values{"year": {strconv.Itoa(year)}, "month": {strconv.Itoa(int(month))}}

	var report usageReport
	if status, err := c.readBilling(ctx, account+"/settings/billing/usage?"+query.Encode(), &report); err != nil {
		if status == http.StatusNotFound {
			return nil, dashboard.ErrBillingUnavailable
		}

		return nil, err
	}

	items := make([]dashboard.BillingItem, 0, len(report.UsageItems))
	for _, item := range report.UsageItems {
		items = append(items, dashboard.BillingItem{
			Product: item.Product, SKU: item.SKU, UnitType: item.UnitType, Repository: item.RepositoryName,
			Quantity: item.Quantity, DiscountUSD: item.DiscountAmount,
		})
	}

	return items, nil
}

// ReadOrganizationPlan reads the name of org's plan (GET /orgs/{org}). GitHub
// leaves it out without the organization plan permission, which is then "".
func (c *Client) ReadOrganizationPlan(ctx context.Context, org string) (string, error) {
	return c.readPlan(ctx, "orgs/"+url.PathEscape(org))
}

// ReadUserPlan reads the name of the signed-in person's plan (GET /user),
// which is "" where GitHub leaves it out.
func (c *Client) ReadUserPlan(ctx context.Context) (string, error) {
	return c.readPlan(ctx, "user")
}

func (c *Client) readPlan(ctx context.Context, path string) (string, error) {
	var body struct {
		Plan struct {
			Name string `json:"name"`
		} `json:"plan"`
	}
	if _, err := c.readBilling(ctx, path, &body); err != nil {
		return "", err
	}

	return body.Plan.Name, nil
}

// readBilling decodes a GET of path into out, and says the status of a failed
// one.
func (c *Client) readBilling(ctx context.Context, path string, out any) (int, error) {
	ctx = apistats.WithKind(ctx, apistats.KindDetails)

	req, err := c.restClient.NewRequest(http.MethodGet, path, nil)
	if err != nil {
		return 0, errBillingNotRead
	}

	resp, err := c.restClient.Do(ctx, req, out)
	if err == nil {
		return http.StatusOK, nil
	}

	status := statusOf(resp)
	if status == http.StatusForbidden && !throttled(err) {
		return status, dashboard.ErrBillingRefused
	}

	return status, fmt.Errorf("%w: status %d", errBillingNotRead, status)
}
