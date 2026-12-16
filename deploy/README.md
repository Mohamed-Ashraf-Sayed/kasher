# Deployment on the VERO VPS

The compose stack is isolated from the host's other applications. WordPress serves the storefront at `/`, the till runs at `/cashier/`, and the API uses `/api/`. PostgreSQL and MariaDB are private to this compose network. Only Nginx-facing loopback ports are published.

1. Point the domain's A record at the server and allow HTTP/HTTPS in the firewall.
2. Copy `.env.example` to `.env`, use unique random secrets, and keep `.env` off GitHub.
3. Start with `docker compose --env-file deploy/.env -f deploy/vero.compose.yml up -d --build`.
4. Seed the new cashier database once with `docker compose --env-file deploy/.env -f deploy/vero.compose.yml exec api npx tsx apps/api/prisma/seed.ts`.
5. Install WooCommerce, then activate the VERO theme and plugin with WP-CLI. Set a unique WordPress administrator password.
6. Install a host Nginx site from `nginx-vero.conf`, obtain a Let's Encrypt certificate with Certbot, then enable the HTTPS server block.
7. Configure a WooCommerce REST key in the cashier integration settings and confirm the first stock import before accepting public orders.

The seed is for a fresh demonstration database. It creates sample products and orders. Production shop inventory and customers must be imported from the shop's own records. Do not run the seed against an existing database.
