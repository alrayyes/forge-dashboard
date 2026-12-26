package forgejo

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/requestlog"
)

var errReleaseNotFound = errors.New("forgejo: release not found")

// GetReleaseDetails implements dashboard.ReleaseDetailer: owner/name's
// published release or pre-release at tag. A draft and a release with no
// publish date are not found, as they are on GitHub.
func (c *Client) GetReleaseDetails(ctx context.Context, owner, name, tag string) (dashboard.ReleaseDetails, error) {
	c = c.withContext(ctx)
	path := fmt.Sprintf("/repos/%s/%s/releases/tags/%s", owner, name, tag)
	slog.Debug("forgejo request", "method", http.MethodGet, "url", path)
	release, resp, err := c.sdk.GetReleaseByTag(owner, name, tag)
	if err != nil {
		return dashboard.ReleaseDetails{}, c.forgejoError(ctx, http.MethodGet, path, resp, err)
	}
	c.recordRequest(ctx, http.MethodGet, path, resp.StatusCode, requestlog.OutcomeSuccess)
	if release.IsDraft || release.PublishedAt.IsZero() {
		return dashboard.ReleaseDetails{}, &dashboard.ClientError{
			Kind: dashboard.ForgeErrorNotFound,
			Err:  fmt.Errorf("%w: %s/%s@%s", errReleaseNotFound, owner, name, tag),
		}
	}

	text, truncated := dashboard.CapText(release.Note, dashboard.MaxDetailsBodyRunes)

	var author *dashboard.Person
	if p := release.Publisher; p != nil && p.UserName != "" {
		author = &dashboard.Person{Login: p.UserName, AvatarURL: p.AvatarURL}
	}

	return dashboard.ReleaseDetails{
		Author: author,
		Tag:    release.TagName, Name: release.Title, URL: release.HTMLURL,
		PublishedAt: release.PublishedAt.UTC().Format(time.RFC3339), Prerelease: release.IsPrerelease,
		Notes: dashboard.DetailsBody{Text: text, Format: dashboard.FormatMarkdown, Truncated: truncated, Reactions: reactionsOf(nil)},
	}, nil
}
