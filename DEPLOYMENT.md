# REDESY deployment

This project has two separate Docker Compose deployments:

- `docker-compose.yml` with `.env.training` is for a controlled training/LAN host.
- `docker-compose.production.yml` with `.env.production` is for the final hosted service.

Each deployment uses different PostgreSQL and upload volumes. Never point the production service at training data or share its database credentials.

## Training host

On the Windows training host, confirm the LAN address in `.env.training` is current and reachable from trainee devices. Start the existing configuration:

```powershell
docker compose --env-file .env.training -f docker-compose.yml up --build -d
docker compose --env-file .env.training -f docker-compose.yml ps
```

Open `http://<training-host-LAN-IP>:<APP_PORT>` from a device on the same protected network. Restrict the host firewall to the training network. This mode uses HTTP, so do not expose it directly to the public internet or use real sensitive production records. SMTP and background workers are disabled by default.

## Final hosted deployment

Use a supported Linux server or managed container host with Docker Engine and the Docker Compose plugin. Configure a DNS name and HTTPS reverse proxy/load balancer (for example, Caddy, nginx, or the hosting provider's managed ingress). Terminate TLS there and proxy to `127.0.0.1:8080`; do not publish PostgreSQL or the API port publicly.

On the host:

1. Deploy a reviewed, version-controlled release of this repository. Do not use a working directory containing unreviewed changes.
2. Copy `.env.production.template` to `.env.production`; set unique, randomly generated database and JWT secrets, the public HTTPS origin, and the chosen host port. Keep the file readable only by the deployment account.
3. Set `FRONTEND_ORIGIN` to the exact public HTTPS origin, without a path. Enable SMTP or background workers only after their provider settings, operational ownership, and data handling are confirmed.
4. Validate the resolved Compose configuration without printing or sharing secrets:

   ```sh
   docker compose --env-file .env.production -f docker-compose.production.yml config -q
   ```

5. Build and start the services:

   ```sh
   docker compose --env-file .env.production -f docker-compose.production.yml up --build -d
   docker compose --env-file .env.production -f docker-compose.production.yml ps
   ```

6. Confirm `https://<public-host>/api/health` reports a healthy API with a connected database, then verify login, document upload/download, and the workflows needed for release.

The API container starts the application but intentionally does not bootstrap or seed the database. Before launch, initialize a new production database from a reviewed schema and migration bundle for the exact release, and create the initial administrator through an approved provisioning procedure. The repository currently has a demo-oriented `db:setup` script that seeds sample accounts; do not run it against a live database. Back up and rehearse restoration of PostgreSQL and uploads before importing real data.

## Operations and rollback

- Back up the database and `/app/uploads` together using a consistent maintenance procedure. Test restores in an isolated environment.
- Keep deployment secrets, database backups, and uploaded documents out of the repository and image build context.
- Review logs with `docker compose --env-file .env.production -f docker-compose.production.yml logs --tail=200 api web`.
- Roll back by redeploying the previous reviewed application release. Restore a database backup only under the approved recovery procedure; an older application release may not understand newer schema changes.
- The included containers do not provide TLS certificates, managed database service, automated off-site backups, monitoring, or high availability. Supply these through the hosting platform and its operational procedures.
- Authentication rate limits are stored in PostgreSQL so API replicas share counters. Login limits are keyed by source IP and IP/email pair; recovery limits use the IP plus IP/email or IP/reset-token pair. Counters expire automatically and do not permanently lock an account. The correct `TRUST_PROXY_HOPS` value is required for source-IP limits to identify clients accurately.
- Self-service password-recovery email is sent only when SMTP is enabled and fully configured. The API returns the same generic response whether the address exists or email delivery is unavailable; verify SMTP readiness operationally before relying on self-service recovery.
- Authentication rate limits are stored in PostgreSQL so API replicas share counters. Login limits are keyed by source IP and IP/email pair; recovery limits use the IP plus IP/email or IP/reset-token pair. Limits expire automatically and do not permanently lock accounts. The correct `TRUST_PROXY_HOPS` value is required for source-IP limits to identify clients accurately.

## Password recovery email

Keep SMTP disabled (`SMTP_ENABLED=false`) until the production mail service has been approved and tested through a non-production recipient. For an approved production service, set `SMTP_ENABLED=true` and configure `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASSWORD`, and `SMTP_FROM` as deployment secrets or protected environment values. Never put the password in source control, a checked-in environment template, a support ticket, or a log. `SMTP_FROM` must be an address the mail provider permits this account to send as.

Use implicit TLS on the provider's TLS port with `SMTP_SECURE=true`, or use the provider's STARTTLS port with `SMTP_SECURE=false`; the application requires STARTTLS in the latter mode and verifies the server certificate (TLS 1.2 or newer). Do not disable certificate verification to work around a mail-server error. The API verifies SMTP before sending. Recovery messages are queued asynchronously after a generic response, so HTTP success does not confirm delivery. Check the administrator-only email delivery readiness, provider delivery logs and server logs for the generic message `Password recovery email delivery failed.` without logging credentials, reset URLs or tokens.

If recovery mail does not arrive, confirm SMTP is enabled and all six settings are present; verify DNS resolution and outbound firewall access from the API host; confirm the provider account, sender authorization, port and TLS mode; then test with an approved non-production recipient. The API intentionally returns the same message for known and unknown accounts and does not indicate whether SMTP is ready. Reset links expire after 30 minutes and are single-use. Their token is carried in the URL fragment, is not sent in the HTTP request, and is cleared from the browser address/history when the reset form loads. Never ask a user to send a reset link or screenshot containing its token to support.

## Frontend security headers

The bundled Nginx configuration sends `nosniff`, referrer, permissions and clickjacking headers and starts CSP in `Content-Security-Policy-Report-Only`. Camera, microphone, display-capture, fullscreen and autoplay are allowed for the conferencing iframe; tighten those allowlists to the approved conferencing origin once that origin is fixed for the deployment. Review browser CSP reports against the actual deployment, including the approved font origins, configured API, PDF workers and self-hosted conferencing origin. Do not switch CSP to enforcement until violations have been reviewed and required application features have been confirmed. The included web listener is HTTP and does not set HSTS. Enable HSTS only at the verified public HTTPS ingress after confirming that all affected hosts are HTTPS-ready.

Meeting supporting-document uploads are checked against an extension/MIME allowlist and a format signature or package structure, with a bounded size and server-generated storage name. This is file-type validation, not malware scanning. No antivirus scanner or quarantine service is present in the repository. Before accepting sensitive production uploads, add an approved scanning service that stores files in quarantine, scans them asynchronously, and only makes clean files downloadable; define fail-closed behavior, retention and incident handling with ICT/security. Do not treat the current checks as a malware verdict.
