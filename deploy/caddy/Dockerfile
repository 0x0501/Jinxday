# Caddy with the Cloudflare DNS module, so it can get certificates via DNS-01
# (works even when the domain is proxied through Cloudflare).
FROM caddy:2-builder AS builder
RUN xcaddy build --with github.com/caddy-dns/cloudflare

FROM caddy:2
COPY --from=builder /usr/bin/caddy /usr/bin/caddy
COPY Caddyfile /etc/caddy/Caddyfile
