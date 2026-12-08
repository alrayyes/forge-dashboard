package github

import (
	"context"
	"errors"
	"fmt"
	"net/url"
	"sort"
	"strconv"

	"github.com/alrayyes/forge-dashboard/internal/apistats"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// alertCVSS is a score and its vector. GitHub sends a score of 0 and a null
// vector for a version it has none for.
type alertCVSS struct {
	Score        float64 `json:"score"`
	VectorString string  `json:"vector_string"`
}

// alertCVSSVersions is the score per CVSS version.
type alertCVSSVersions struct {
	V3 *alertCVSS `json:"cvss_v3"`
	V4 *alertCVSS `json:"cvss_v4"`
}

// alertListItem is one Dependabot alert as GET /repos/{owner}/{repo}/dependabot/alerts
// sends it. It is read with a struct of our own rather than go-github's, which
// has no field for the dependency's relationship (direct or transitive).
type alertListItem struct {
	Number     int    `json:"number"`
	State      string `json:"state"`
	HTMLURL    string `json:"html_url"`
	CreatedAt  string `json:"created_at"`
	Dependency struct {
		Package struct {
			Ecosystem string `json:"ecosystem"`
			Name      string `json:"name"`
		} `json:"package"`
		ManifestPath string `json:"manifest_path"`
		Scope        string `json:"scope"`
		Relationship string `json:"relationship"`
	} `json:"dependency"`
	SecurityAdvisory struct {
		GHSAID         string             `json:"ghsa_id"`
		CVEID          string             `json:"cve_id"`
		Summary        string             `json:"summary"`
		Description    string             `json:"description"`
		Severity       string             `json:"severity"`
		CVSS           *alertCVSS         `json:"cvss"`
		CVSSSeverities *alertCVSSVersions `json:"cvss_severities"`
		CWEs           []struct {
			CWEID string `json:"cwe_id"`
			Name  string `json:"name"`
		} `json:"cwes"`
		EPSS *struct {
			Percentage float64 `json:"percentage"`
			Percentile float64 `json:"percentile"`
		} `json:"epss"`
		References []struct {
			URL string `json:"url"`
		} `json:"references"`
	} `json:"security_advisory"`
	SecurityVulnerability struct {
		VulnerableVersionRange string `json:"vulnerable_version_range"`
		FirstPatchedVersion    *struct {
			Identifier string `json:"identifier"`
		} `json:"first_patched_version"`
	} `json:"security_vulnerability"`
}

// ListAdvisories implements dashboard.AdvisoryLister: every open Dependabot
// alert of the repo with the fields GitHub's alert page shows, for the
// advisories dialog. The read that fills a row's count keeps this list too, and
// the list is reused for the TTL, so an open costs no read until it has aged or
// the caller asks for a fresh one (dashboard.WithFreshAdvisories). A fresh read
// that fails or is rate limited answers with the last good list, marked so.
// An answer GitHub refused (alerts off, a token without the permission), a
// rate limit, any other failure and a repo with more alerts than maxAlertPages
// hold are an unknown list with the cause, never an empty one.
func (c *Client) ListAdvisories(ctx context.Context, owner, name string) (dashboard.AdvisoryList, error) {
	list, err := c.advisories.lists.Serve(ctx, c.advisoryKey(owner, name), func(ctx context.Context) (dashboard.AdvisoryList, error) {
		ctx = apistats.WithKind(ctx, apistats.KindAdvisories)
		_, list, _, err := c.readAlerts(ctx, owner, name, "")
		if err != nil {
			return unknownAdvisoryList(listFailureReason(err)), nil
		}

		return list, nil
	})
	if err != nil {
		return list, fmt.Errorf("list advisories for %s/%s: %w", owner, name, err)
	}

	return list, nil
}

func unknownAdvisoryList(reason dashboard.AdvisoryReason) dashboard.AdvisoryList {
	return dashboard.AdvisoryList{State: dashboard.AdvisoriesUnknown, Reason: reason, Advisories: []dashboard.AdvisoryItem{}}
}

// readAlertPage reads one page of open alerts and the cursor of the next, empty
// on the last page.
func (c *Client) readAlertPage(ctx context.Context, owner, name, after string) ([]alertListItem, string, error) {
	query := url.Values{"state": {"open"}, "per_page": {strconv.Itoa(perPage)}}
	if after != "" {
		query.Set("after", after)
	}
	req, err := c.restClient.NewRequest("GET", "repos/"+url.PathEscape(owner)+"/"+url.PathEscape(name)+"/dependabot/alerts?"+query.Encode(), nil)
	if err != nil {
		return nil, "", fmt.Errorf("list dependabot alerts: %w", err)
	}
	var alerts []alertListItem
	resp, err := c.restClient.Do(ctx, req, &alerts)
	if err != nil {
		warnUnreadable(ctx, "/repos/"+owner+"/"+name+"/dependabot/alerts", resp, err)

		return nil, "", fmt.Errorf("list dependabot alerts: %w", err)
	}

	return alerts, resp.After, nil
}

// listFailureReason names the cause of a failed alerts read in the words the
// row's own advisories use.
func listFailureReason(err error) dashboard.AdvisoryReason {
	if errors.Is(err, errAdvisoriesThrottled) {
		return dashboard.ReasonThrottled
	}

	return dashboard.ReasonFailed
}

func advisoryItemOf(a *alertListItem) dashboard.AdvisoryItem {
	adv, vuln := &a.SecurityAdvisory, &a.SecurityVulnerability
	item := dashboard.AdvisoryItem{
		Number: a.Number, State: a.State, Severity: dashboard.AdvisorySeverity(adv.Severity), Summary: adv.Summary,
		GHSAID: adv.GHSAID, CVEID: adv.CVEID,
		Package: a.Dependency.Package.Name, Ecosystem: a.Dependency.Package.Ecosystem,
		Scope: a.Dependency.Scope, Relationship: a.Dependency.Relationship, ManifestPath: a.Dependency.ManifestPath,
		OpenedAt: a.CreatedAt, VulnerableVersions: vuln.VulnerableVersionRange,
		Description: adv.Description, URL: a.HTMLURL,
	}
	if vuln.FirstPatchedVersion != nil {
		item.PatchedVersion = vuln.FirstPatchedVersion.Identifier
	}
	if c := scoredCVSS(adv.CVSS, adv.CVSSSeverities); c != nil {
		item.CVSS = &dashboard.AdvisoryCVSS{Score: c.Score, Vector: c.VectorString}
	}
	for _, w := range adv.CWEs {
		item.Weaknesses = append(item.Weaknesses, dashboard.AdvisoryWeakness{ID: w.CWEID, Name: w.Name})
	}
	for _, r := range adv.References {
		item.References = append(item.References, r.URL)
	}
	if adv.EPSS != nil {
		item.EPSS = &dashboard.AdvisoryEPSS{Percentage: adv.EPSS.Percentage, Percentile: adv.EPSS.Percentile}
	}

	return item
}

// scoredCVSS picks the first score that has a vector: the advisory's own, then
// version 3 and 4. An advisory scored only under version 4 has an empty one.
// With no vector at all, the first non-zero score stands.
func scoredCVSS(top *alertCVSS, versions *alertCVSSVersions) *alertCVSS {
	candidates := []*alertCVSS{top}
	if versions != nil {
		candidates = append(candidates, versions.V3, versions.V4)
	}
	for _, c := range candidates {
		if c != nil && c.VectorString != "" {
			return c
		}
	}
	// No vector anywhere: keep a score GitHub did state.
	for _, c := range candidates {
		if c != nil && c.Score > 0 {
			return c
		}
	}

	return nil
}

// sortAdvisories puts the most severe first and, among equals, the newest. The
// timestamps are RFC 3339 in UTC, so comparing them as text orders them.
func sortAdvisories(list []dashboard.AdvisoryItem) {
	sort.SliceStable(list, func(i, j int) bool {
		if ri, rj := list[i].Severity.Rank(), list[j].Severity.Rank(); ri != rj {
			return ri > rj
		}

		return list[i].OpenedAt > list[j].OpenedAt
	})
}
