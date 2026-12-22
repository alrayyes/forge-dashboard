package github

// ExpireBehindRefusals ages every remembered refused comparison past its
// memory.
func (c *Client) ExpireBehindRefusals() {
	c.deployedBehind.Range(func(k, v any) bool {
		if held, ok := v.(behindEntry); ok {
			held.refusedAt = held.refusedAt.Add(-2 * refusalMemory)
			c.deployedBehind.Store(k, held)
		}

		return true
	})
}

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
