package github

// ExpireDeployments ages every kept deployment answer past its TTL and every
// remembered refusal past its memory.
func (c *Client) ExpireDeployments() {
	c.deployments.Range(func(k, v any) bool {
		if held, ok := v.(deploymentsEntry); ok {
			held.at = held.at.Add(-2 * refusalMemory)
			c.deployments.Store(k, held)
		}

		return true
	})
}
