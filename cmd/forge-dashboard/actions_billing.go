package main

import (
	"context"
	"fmt"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/apistats"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/alrayyes/forge-dashboard/internal/requestlog"
)

// actionsBilling reads an organization's billing with the installation's own
// token, counted and logged as the installation's other requests are.
type actionsBilling struct {
	baseURL  string
	recorder requestlog.Recorder
	stats    *apistats.Counters
}

func (b actionsBilling) client(appID int64, privateKeyPEM string, installationID int64) (*github.Client, error) {
	client, err := github.NewAppClient(appID, installationID, []byte(privateKeyPEM), b.baseURL, b.recorder)
	if err != nil {
		return nil, fmt.Errorf("billing: %w", err)
	}
	client.SetStats(b.stats, apistats.AppCredential(installationID))

	return client, nil
}

// ReadBilling reads org's usage report for one month.
func (b actionsBilling) ReadBilling(ctx context.Context, appID int64, privateKeyPEM string, installationID int64, org string, year int, month time.Month) ([]dashboard.BillingItem, error) {
	client, err := b.client(appID, privateKeyPEM, installationID)
	if err != nil {
		return nil, err
	}

	return client.ReadBillingUsage(ctx, org, year, month) //nolint:wrapcheck // the API reads its sentinels
}

// ReadPlan reads the name of org's plan.
func (b actionsBilling) ReadPlan(ctx context.Context, appID int64, privateKeyPEM string, installationID int64, org string) (string, error) {
	client, err := b.client(appID, privateKeyPEM, installationID)
	if err != nil {
		return "", err
	}

	return client.ReadOrganizationPlan(ctx, org) //nolint:wrapcheck // the API reads its sentinels
}
