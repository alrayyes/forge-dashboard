# When sign-in says to wait

The sign-in and registration pages answer anyone, so the server limits how fast
one address can use them. If you reach the limit, the login page says how long
to wait. A forge sign-in that hits it returns to the login page with a
"rate limited" message, and that attempt is over. Start it again after the wait.

## The limit

Sign-in, registration and the forge sign-in buttons share one allowance per
address: 10 requests at once, then one more every 6 seconds. A sign-in takes two
requests, so someone with an address of their own doesn't reach it. Connecting a
forge from a signed-in browser isn't counted.

The limit is on the address, not the account. Sign-in names no user, and a
limit per account would let a stranger lock you out. There is no account lockout
and no CAPTCHA.

## Behind a reverse proxy

Behind a proxy, every visitor arrives from the proxy's address. The server then
reads the visitor's address from the `X-Forwarded-For` header the proxy adds,
and believes it only from the proxies listed in `TRUSTED_PROXIES`. By default
that list is the private address ranges, where a proxy in front of this service
usually sits.

- **The proxy must send the header.** Most do. Some need a setting that adds it.
- **If the header is missing,** every visitor shares one bucket of 20 at once,
  then one every 6 seconds. A flood can then delay your sign-in, and the server
  logs a warning once.
- **Running `docker run -p 8080:8080` with the defaults is this case.** The
  container sees the Docker gateway address, which is trusted, and no header.
  Put a proxy that forwards the client address in front, or, when the real
  client address does reach the service, set `TRUSTED_PROXIES=none` so each
  visitor counts by its own address.

An IPv6 client counts by its /64 network.

## One address can't fill the server

A passkey sign-in stays open for five minutes, and a forge sign-in for ten.
The server holds a limited number of each, and one address can't use them up.
Its next forge attempt replaces its own oldest one, never anyone else's.
