package dashboard

import (
	"errors"
	"strings"
)

// ErrBillingRefused is what a billing read answers when GitHub refuses it.
var ErrBillingRefused = errors.New("billing read refused")

// ErrBillingUnavailable is what a usage read answers when GitHub has no report
// for the account, as for one not on the enhanced billing platform.
var ErrBillingUnavailable = errors.New("no billing usage report")

// BillingItem is the part of one line of GitHub's usage report that counts
// towards the included use.
type BillingItem struct {
	Product  string
	SKU      string
	UnitType string
	// Repository is the repository's name, with or without its owner.
	Repository  string
	Quantity    float64
	DiscountUSD float64
}

// IncludedActionsUSD is what an account's plan includes each month, and
// false for a plan with no published amount of its own. An organization inside
// an enterprise is one: the enterprise's amount is shared.
// https://docs.github.com/en/billing/concepts/product-billing/github-actions
func IncludedActionsUSD(plan string) (float64, bool) {
	switch strings.ToLower(plan) {
	case "free":
		return 12, true
	case "pro", "team":
		return 18, true
	}

	return 0, false
}

// UsedActionsAllowance adds up what account's items took from the included
// use: the discounted amount of Actions and Copilot sandbox compute on
// repositories that public doesn't know to be public. It also adds up those
// items' minutes, the paid ones included. public is asked by "owner/name".
func UsedActionsAllowance(account string, items []BillingItem, public func(fullName string) bool) (usd, minutes float64) {
	for _, item := range items {
		if !usesAllowance(item) {
			continue
		}

		repo := item.Repository
		if repo != "" && !strings.Contains(repo, "/") {
			repo = account + "/" + repo
		}
		if repo != "" && public(strings.ToLower(repo)) {
			continue
		}

		usd += item.DiscountUSD
		if strings.EqualFold(item.UnitType, "minutes") {
			minutes += item.Quantity
		}
	}

	return usd, minutes
}

// usesAllowance reports whether an item is compute that shares the included
// amount. Storage has an allowance of its own, and a self-hosted runner is not
// GitHub's compute.
func usesAllowance(item BillingItem) bool {
	sku := strings.ToLower(item.SKU)
	sku = strings.NewReplacer("-", "_", " ", "_").Replace(sku)
	if strings.Contains(sku, "storage") || strings.Contains(sku, "snapshot") || strings.Contains(sku, "self_hosted") {
		return false
	}

	return strings.EqualFold(item.Product, "actions") || strings.EqualFold(item.Product, "sandbox")
}
