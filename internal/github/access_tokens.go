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

const maxAccessTokenPages = 20

// errAccessTokensNotRead is all a failed read says: nothing of the reply.
var errAccessTokensNotRead = errors.New("read access tokens")

// accessTokenGrant is the part of an approved fine-grained token that is read.
type accessTokenGrant struct {
	TokenID   int64  `json:"token_id"`
	TokenName string `json:"token_name"`
	Owner     struct {
		Login string `json:"login"`
	} `json:"owner"`
	ExpiresAt *time.Time `json:"token_expires_at"`
}

// ReadAccessTokens reads the fine-grained tokens org has approved that expire
// (GET /orgs/{org}/personal-access-tokens). It needs the installation's
// organization "Personal access tokens" read. A list too long to read in full
// is an error, since a token missing from it would read as removed. The reply
// is kept out of the ETag cache, which stores bodies in the database.
func (c *Client) ReadAccessTokens(ctx context.Context, org string) ([]dashboard.AccessToken, error) {
	ctx = withoutETagCache(apistats.WithKind(ctx, apistats.KindAdvisories))
	query := url.Values{"per_page": {strconv.Itoa(perPage)}}
	path := "orgs/" + url.PathEscape(org) + "/personal-access-tokens?"

	out := []dashboard.AccessToken{}
	for range maxAccessTokenPages {
		req, err := c.restClient.NewRequest(http.MethodGet, path+query.Encode(), nil)
		if err != nil {
			return nil, errAccessTokensNotRead
		}
		var page []accessTokenGrant
		resp, err := c.restClient.Do(ctx, req, &page)
		if err != nil {
			return nil, fmt.Errorf("%w: status %d", errAccessTokensNotRead, statusOf(resp))
		}
		for _, g := range page {
			if g.ExpiresAt == nil {
				continue
			}
			out = append(out, dashboard.AccessToken{
				Org: org, ID: g.TokenID, Name: g.TokenName, Owner: g.Owner.Login, ExpiresAt: g.ExpiresAt.UTC(),
			})
		}
		if resp.NextPage == 0 {
			return out, nil
		}
		query.Set("page", strconv.Itoa(resp.NextPage))
	}

	return nil, fmt.Errorf("%w: too many", errAccessTokensNotRead)
}
