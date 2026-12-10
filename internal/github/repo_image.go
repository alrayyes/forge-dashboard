package github

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// rawMediaType asks the contents API for the file's bytes, not a JSON wrapper.
const rawMediaType = "application/vnd.github.raw+json"

var errRepoImageStatus = errors.New("github: repository file not served")

// ReadRepoImage implements dashboard.RepoFileReader: the bytes of path at ref
// in owner/name, read through the contents API with this client's token, which
// goes to the API host only. No redirect is followed, so the token can't be
// sent anywhere else, and a body over limit is refused.
func (c *Client) ReadRepoImage(ctx context.Context, owner, name, ref, path string, limit int) ([]byte, error) {
	segments := strings.Split(path, "/")
	for i, s := range segments {
		segments[i] = url.PathEscape(s)
	}
	api := "repos/" + url.PathEscape(owner) + "/" + url.PathEscape(name) + "/contents/" + strings.Join(segments, "/")
	req, err := c.restClient.NewRequest(http.MethodGet, api+"?ref="+url.QueryEscape(ref), nil)
	if err != nil {
		return nil, fmt.Errorf("read repository file: %w", err)
	}
	req = req.WithContext(withoutETagCache(ctx))
	req.Header.Set("Accept", rawMediaType)

	hc := c.restClient.Client()
	hc.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	resp, err := hc.Do(req)
	if err != nil {
		// The cause can carry the request address, so it is not wrapped in.
		return nil, fmt.Errorf("%w: the request failed", errRepoImageStatus)
	}
	defer func() { _ = resp.Body.Close() }()

	switch {
	case resp.StatusCode == http.StatusNotFound:
		return nil, &dashboard.ClientError{Kind: dashboard.ForgeErrorNotFound, Err: fmt.Errorf("%w: 404", errRepoImageStatus), UpstreamStatus: resp.StatusCode}
	case resp.StatusCode != http.StatusOK:
		return nil, fmt.Errorf("%w: status %d", errRepoImageStatus, resp.StatusCode)
	case resp.ContentLength > int64(limit):
		return nil, dashboard.ErrRepoFileTooLarge
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, int64(limit)+1))
	if err != nil {
		return nil, fmt.Errorf("%w: the body could not be read", errRepoImageStatus)
	}
	if len(data) > limit {
		return nil, dashboard.ErrRepoFileTooLarge
	}

	return data, nil
}
