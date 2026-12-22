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

// errCodeScanningNotRead is all a failed read says: nothing of the reply.
var errCodeScanningNotRead = errors.New("read code scanning alerts")

// codeScanningItem is the part of a code scanning alert that is read. It has no
// field for the code, the path or the message, so a reply that carried them
// would drop them here.
type codeScanningItem struct {
	Number    int       `json:"number"`
	CreatedAt time.Time `json:"created_at"`
	HTMLURL   string    `json:"html_url"`
	Rule      struct {
		ID          string `json:"id"`
		Description string `json:"description"`
		// Severity is error, warning or note. SecurityLevel is the rule's
		// security severity, which only a security rule has.
		Severity      string `json:"severity"`
		SecurityLevel string `json:"security_severity_level"`
	} `json:"rule"`
}

// ReadCodeScanningAlerts implements dashboard.CodeScanningAlertReader from the
// repository's open code scanning alerts. The reply is kept out of the ETag
// cache, which stores bodies in the database. See readLive for what a refusal
// or a failure answers.
func (c *Client) ReadCodeScanningAlerts(ctx context.Context, owner, name string) ([]dashboard.CodeScanningAlert, error) {
	return readLive(ctx, &c.advisories.codeScanning, c.advisoryKey(owner, name), owner+"/"+name, errCodeScanningNotRead, "code scanning alerts",
		func(ctx context.Context) ([]dashboard.CodeScanningAlert, int, error) {
			return c.readCodeScanningPages(ctx, owner, name)
		})
}

// readCodeScanningPages reads every page of open alerts. status is that of the
// reply that failed, or 0 when none came.
func (c *Client) readCodeScanningPages(ctx context.Context, owner, name string) ([]dashboard.CodeScanningAlert, int, error) {
	ctx = withoutETagCache(apistats.WithKind(ctx, apistats.KindAdvisories))
	query := url.Values{"state": {"open"}, "per_page": {strconv.Itoa(perPage)}}
	path := "repos/" + url.PathEscape(owner) + "/" + url.PathEscape(name) + "/code-scanning/alerts?"

	out := []dashboard.CodeScanningAlert{}
	for range maxAlertPages {
		req, err := c.restClient.NewRequest(http.MethodGet, path+query.Encode(), nil)
		if err != nil {
			return nil, 0, fmt.Errorf("list code scanning alerts: %w", err)
		}
		var page []codeScanningItem
		resp, err := c.restClient.Do(ctx, req, &page)
		if err != nil {
			return nil, statusOf(resp), fmt.Errorf("list code scanning alerts: %w", err)
		}
		for _, a := range page {
			out = append(out, codeScanningAlertOf(owner+"/"+name, a))
		}
		switch {
		case resp.After != "":
			query.Set("after", resp.After)
		case resp.NextPage != 0:
			query.Set("page", strconv.Itoa(resp.NextPage))
		default:
			return out, resp.StatusCode, nil
		}
	}

	return out, 0, nil
}

func codeScanningAlertOf(repo string, a codeScanningItem) dashboard.CodeScanningAlert {
	rule := a.Rule.Description
	if rule == "" {
		rule = a.Rule.ID
	}

	return dashboard.CodeScanningAlert{
		Forge: dashboard.ForgeGitHub, Repo: repo, Number: a.Number, Rule: rule,
		Severity: codeScanningSeverity(a.Rule.SecurityLevel, a.Rule.Severity), CreatedAt: a.CreatedAt, URL: a.HTMLURL,
	}
}

// codeScanningSeverity is the security severity where the rule has one, else
// the dashboard's level for GitHub's error, warning or note.
func codeScanningSeverity(security, level string) dashboard.AdvisorySeverity {
	if s := alertSeverity(security); s != "" {
		return s
	}
	switch level {
	case "error":
		return dashboard.SeverityHigh
	case "warning":
		return dashboard.SeverityMedium
	case "note":
		return dashboard.SeverityLow
	default:
		return ""
	}
}

// forgetCodeScanningAlerts makes the next read of a repo ask again.
func (c *Client) forgetCodeScanningAlerts(owner, name string) {
	forgetLive(&c.advisories.codeScanning, c.advisoryKey(owner, name))
}
