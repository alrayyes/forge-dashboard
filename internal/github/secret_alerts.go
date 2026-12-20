package github

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/advisorycache"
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

// secretEntry is one repo's last answer. generation moves when a delivery says
// its alerts changed, so a read begun before that is not kept as fresh.
type secretEntry struct {
	alerts     []dashboard.SecretAlert
	generation uint64
}

// ReadSecretAlerts implements dashboard.SecretAlertReader from the
// repository's open secret scanning alerts, always asked for with
// hide_secret=true. The reply is kept out of the ETag cache, which stores
// bodies in the database. GitHub answers 401, 403 or 404 where the permission
// isn't granted or secret scanning is off or unavailable; that repo then has no
// alerts. Any other failure answers with the last read and an error that says
// nothing of the reply.
func (c *Client) ReadSecretAlerts(ctx context.Context, owner, name string) ([]dashboard.SecretAlert, error) {
	key := c.advisoryKey(owner, name)
	last, fresh, _ := c.advisories.secrets.Get(key)
	if fresh {
		return slices.Clone(last.alerts), nil
	}

	alerts, status, err := c.readSecretAlertPages(ctx, owner, name)
	if err != nil && ctx.Err() != nil {
		// The caller gave up, which says nothing about the repo: remember
		// nothing, so the next read asks.
		return slices.Clone(last.alerts), fmt.Errorf("%w of %s/%s: %w", errSecretAlertsNotRead, owner, name, ctx.Err())
	}
	ttl := advisorycache.TTL
	switch {
	case err == nil:
	case status == http.StatusUnauthorized, status == http.StatusForbidden && !throttled(err), status == http.StatusNotFound:
		alerts, err = []dashboard.SecretAlert{}, nil
	default:
		slog.WarnContext(ctx, "secret scanning alerts not read",
			slog.String("repo", owner+"/"+name), slog.Int("status", status))
		alerts, ttl = last.alerts, advisorycache.Retry
		err = fmt.Errorf("%w of %s/%s", errSecretAlertsNotRead, owner, name)
	}

	c.advisories.secrets.Update(key, func(now secretEntry, _ bool) (secretEntry, time.Duration) {
		if now.generation != last.generation {
			return now, 0
		}

		return secretEntry{alerts: alerts, generation: last.generation}, ttl
	})

	return slices.Clone(alerts), err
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

// forgetSecretAlerts makes the next read of a repo ask again, and stops a read
// already running from passing for the newer answer.
func (c *Client) forgetSecretAlerts(owner, name string) {
	c.advisories.secrets.Update(c.advisoryKey(owner, name), func(e secretEntry, _ bool) (secretEntry, time.Duration) {
		e.generation++

		return e, 0
	})
}
