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
	ghsdk "github.com/google/go-github/v75/github"
)

// errSecretAlertsNotRead is all a failed read says: nothing of the reply.
var errSecretAlertsNotRead = errors.New("read secret scanning alerts")

// secretAlertItem is the part of a secret scanning alert that is read. It has
// no field for the secret, so a reply that carried one would drop it here.
type secretAlertItem struct {
	Number      int       `json:"number"`
	CreatedAt   time.Time `json:"created_at"`
	HTMLURL     string    `json:"html_url"`
	Type        string    `json:"secret_type"`
	DisplayName string    `json:"secret_type_display_name"`
	Validity    string    `json:"validity"`
}

// ReadSecretAlerts implements dashboard.SecretAlertReader from the
// repository's open secret scanning alerts, always asked for with
// hide_secret=true. The reply is kept out of the ETag cache, which stores
// bodies in the database. See readLive for what a refusal or a failure answers.
func (c *Client) ReadSecretAlerts(ctx context.Context, owner, name string) ([]dashboard.SecretAlert, error) {
	return readLive(ctx, &c.advisories.secrets, c.advisoryKey(owner, name), owner+"/"+name, errSecretAlertsNotRead, "secret scanning alerts",
		func(ctx context.Context) ([]dashboard.SecretAlert, int, error) {
			return c.readSecretAlertPages(ctx, owner, name)
		})
}

// readSecretAlertPages reads every page of open alerts. status is that of the
// reply that failed, or 0 when none came.
func (c *Client) readSecretAlertPages(ctx context.Context, owner, name string) ([]dashboard.SecretAlert, int, error) {
	ctx = withoutETagCache(apistats.WithKind(ctx, apistats.KindAdvisories))
	query := url.Values{"state": {"open"}, "hide_secret": {"true"}, "per_page": {strconv.Itoa(perPage)}}
	path := "repos/" + url.PathEscape(owner) + "/" + url.PathEscape(name) + "/secret-scanning/alerts?"

	out := []dashboard.SecretAlert{}
	for range maxAlertPages {
		req, err := c.restClient.NewRequest(http.MethodGet, path+query.Encode(), nil)
		if err != nil {
			return nil, 0, fmt.Errorf("list secret scanning alerts: %w", err)
		}
		var page []secretAlertItem
		resp, err := c.restClient.Do(ctx, req, &page)
		if err != nil {
			return nil, statusOf(resp), fmt.Errorf("list secret scanning alerts: %w", err)
		}
		for _, a := range page {
			out = append(out, secretAlertOf(owner+"/"+name, a))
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

func statusOf(resp *ghsdk.Response) int {
	if resp == nil || resp.Response == nil {
		return 0
	}

	return resp.StatusCode
}

func secretAlertOf(repo string, a secretAlertItem) dashboard.SecretAlert {
	validity := dashboard.SecretUnknown
	switch a.Validity {
	case "active":
		validity = dashboard.SecretActive
	case "inactive":
		validity = dashboard.SecretInactive
	}
	name := a.DisplayName
	if name == "" {
		name = a.Type
	}

	return dashboard.SecretAlert{
		Forge: dashboard.ForgeGitHub, Repo: repo, Number: a.Number,
		SecretType: name, Validity: validity, CreatedAt: a.CreatedAt, URL: a.HTMLURL,
	}
}

// forgetSecretAlerts makes the next read of a repo ask again.
func (c *Client) forgetSecretAlerts(owner, name string) {
	forgetLive(&c.advisories.secrets, c.advisoryKey(owner, name))
}
