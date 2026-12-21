package settings

import "github.com/alrayyes/forge-dashboard/internal/apistats"

// StatsCredentials lists the forge-API counter labels this user's credentials
// are counted under, so a request for the counters can show a user only the
// rows their own credentials made. Each GitHub App installation and the Forgejo
// account is listed.
func (c Credentials) StatsCredentials() []apistats.CredentialRef {
	var refs []apistats.CredentialRef
	for _, id := range c.GitHubAppInstallationIDs {
		refs = append(refs, apistats.CredentialRef{Forge: "github", Credential: apistats.AppCredential(id)})
	}
	if c.ForgejoURL != "" && c.ForgejoAccount != "" {
		refs = append(refs, apistats.CredentialRef{Forge: "forgejo", Credential: apistats.AccountCredential(c.ForgejoAccount)})
	}

	return refs
}
