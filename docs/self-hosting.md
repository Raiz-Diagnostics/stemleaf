# Self-hosting the HTTP server

There is no public Stemleaf server, and the authors do not host anyone else's data. If a group wants to share one
installation (so that claude.ai or Claude Desktop can use it without each person installing anything),
it has to run its own. For one person on one computer, use the stdio route in the README instead: nothing listens on
the network and the data stays on that machine.

Read `DISCLAIMER.md` and "Security and data handling" in the README before exposing the server to other people. In
particular: do not put protected health information or identifiable patient data on a server you have not secured and
cleared for it yourself.

## What you are running

One Node process (`server/server.mjs`) that answers MCP requests on `POST /mcp`, starts an `Rscript` child process for
each analysis, and keeps every loaded table in its own memory. It writes nothing to disk and does not log table
values (logs carry ids, row counts and byte counts). There is **no server-side persistence of tables**: a restart or a
redeploy clears all tables and gene sets, and users reload their data. Keep your own copies (the tiles export a CSV and
a workspace file).

Other routes: `GET /health` (no token; reports the table count, the R version, whether authentication is on, the
Stemleaf version, build id and date, and the tool names), `GET /`
(a one-line text), `GET /ui/<tile>` (a tile's frame without data) and, when authentication is on, the two
`/.well-known/oauth-protected-resource` metadata URLs. `GET` and `DELETE` on `/mcp` return 405.

## The container image

`server/Dockerfile` builds from `node:22-bookworm-slim`, adds R 4.5 from CRAN's Debian repository and compiles
`jsonlite` (the one R package the analysis layer loads), installs the production npm dependencies with `npm ci
--omit=dev`, and runs as the unprivileged `node` user on port 3030. The build context is the `server/` directory:

```bash
docker build -t stemleaf ./server
docker run --rm -p 127.0.0.1:3030:3030 stemleaf
```

The `127.0.0.1:` in front keeps the port on this machine. The image binds `0.0.0.0` inside the container, with no
authentication and no `Host` check until `AUTH_ISSUER` and `ALLOWED_HOSTS` are set, so do not publish the port on
other interfaces before they are.

Check it works: `curl http://127.0.0.1:3030/health` should answer with `"ok": true` and an R version. From a clone
(the image does not carry the check scripts), `cd server && npm ci && node check.mjs http://127.0.0.1:3030/mcp` runs
the tile checks against it.

R 4.4 or newer matters: the density grid of `density()` changed in R 4.4 and the JavaScript port follows the newer one.
The image writes nothing under `/app` at run time, so it can run with a read-only root file system and a tmpfs on
`/tmp` (R uses `/tmp` for its session directory). The image's health check requests `/mcp` and accepts any HTTP
answer.

The image does not install the optional R package `haven`; that is harmless, because loading a file by `path` is
refused over HTTP.

To run without Docker: Node 20 or newer, R 4.4 or newer with `jsonlite`, `cd server && npm ci --omit=dev && node server.mjs`.

## Environment variables

All are optional. They are read in `server/server.mjs`, `server/lib/auth.mjs`, `server/lib/r.mjs`,
`server/lib/datasets.mjs`, `server/lib/gene_sets.mjs`, `server/lib/autosave.mjs`, `server/lib/local-share.mjs` and
`server/lib/ui.mjs`.

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `3030` | TCP port. |
| `HOST` | `127.0.0.1` (the image sets `0.0.0.0`) | Interface to bind. |
| `ALLOWED_HOSTS` | unset | Comma-separated host names accepted in the HTTP `Host` header (DNS-rebinding protection). Unset on a loopback `HOST`, only localhost names are accepted; unset on any other `HOST`, the header is not checked. Set it to the public host name. |
| `RSCRIPT` | `Rscript` on `PATH` (on Windows, also the default folders of R 4.5.2 and 4.5.1 under `C:\Program Files\R`) | Path to `Rscript`. The image sets `/usr/bin/Rscript`. With another R version on Windows, set it. |
| `NODE_ENV` | unset (the image sets `production`) | In `production`, R error text is logged but not returned to callers (it can contain server paths). |
| `AUTH_ISSUER` | unset | The OAuth/OIDC issuer URL. Unset means no authentication. See below. |
| `AUTH_AUDIENCE` | unset | The client id that access tokens must carry as `aud` or `client_id`. Optional, but set it. |
| `AUTH_JWKS_URL` | `<issuer>/.well-known/jwks.json` | Where to fetch the signing keys. |
| `AUTH_SERVERS` | the issuer | Comma-separated authorization server URLs advertised to clients in the protected-resource metadata. |
| `STEMLEAF_MAX_TABLES` | `1000` single-user, `200` per user with sign-in | Tables kept per user. Beyond it the table unused the longest is dropped; the tool result says which, and warns from 90% full. |
| `STEMLEAF_MEMORY_MB` | half of the memory the process can use | Memory for tables, all users together. The server works it out at startup from the smallest of the Node heap limit, the container limit and the machine's memory, and logs it. One user gets all of it on a single-user server and half when users sign in. A cell costs about 8 bytes (numbers, nothing missing), 22 (numbers with missing values) or 32 (text). To keep more, give the container more memory or start Node with a larger `--max-old-space-size`. |
| `STEMLEAF_MAX_OWNER_CELLS`, `STEMLEAF_MAX_TOTAL_CELLS` | none | Optional hard limits on cells per user and for all users together, on top of the memory budget. |
| `STEMLEAF_R_CONCURRENCY` | `4` | `Rscript` processes running at once. |
| `STEMLEAF_R_QUEUE` | `64` | Analyses allowed to wait; beyond it a call is refused with "the server is busy". |
| `STEMLEAF_MAX_GENE_SET_COLLECTIONS` | `20` | Gene-set collections per user. |
| `STEMLEAF_MAX_OWNER_MEMBERSHIPS` | `4000000` | Set-member pairs per user. |
| `STEMLEAF_MAX_TOTAL_MEMBERSHIPS` | `20000000` | Set-member pairs for all users. |
| `STEMLEAF_AUTOSAVE` | on in local (stdio) mode, never on an HTTP server | `0` turns off the autosave of changed tables to `Documents/stemleaf/autosave/`. A server reached over HTTP does not autosave: it would be storing users' data. |
| `STEMLEAF_AUTOSAVE_DIR` | `Documents/stemleaf/autosave/` | Local mode: another folder for the autosave files. |
| `STEMLEAF_LOCAL_SHARE` | on in local mode | `0` turns off the sharing of one table store between copies of the local server on one machine. |
| `STEMLEAF_LOCAL_PIPE` | a per-user pipe or socket | Local mode: another path for the pipe (Windows) or socket the copies use to reach each other. |
| `STEMLEAF_DEV` | unset | `1` re-reads the frame files on every request. Development only. |

Used by the test suites only: `STEMLEAF_AUTOSAVE_DELAY_MS`, `STEMLEAF_URL`, `PLAYWRIGHT_MODULE`,
`PLAYWRIGHT_CHROMIUM`, `HOME_SHOTS`, `JOURNAL_SHOT`, `WORKBENCH_SHOTS` and `SAVE_PNG`.

Fixed limits that are not variables (see the table in the README): a table up to 5 MB, 200,000 rows, 30,000 columns and
10,000,000 cells; a formula up to 4,000 characters; an HTTP body up to 6 MB; a journal of up to 12 sections. Memory is
the thing to size: all tables of all users live in the Node process and each analysis starts an R process. The
worked example below starts with 1 vCPU and 2 GB.

## Authentication

Without `AUTH_ISSUER`, every request is accepted and every caller is one shared owner named `local`. That is right on
your own laptop and wrong on a network. **Do not bind a server without authentication to a non-loopback address**; the
server does not refuse to start in that configuration.

With `AUTH_ISSUER` set, the server acts as an OAuth 2.1 resource server (`server/lib/auth.mjs`). It never issues
tokens. Every request to `/mcp` needs an `Authorization: Bearer <access token>` header; the server checks:

- the signature, against the keys at `AUTH_JWKS_URL` (a JSON Web Key Set), and `iss` equal to `AUTH_ISSUER`, and the
  expiry;
- if `AUTH_AUDIENCE` is set, that `aud` contains it or `client_id` equals it;
- if the token has a `token_use` claim, that it equals `access` (this is Amazon Cognito's marker; other providers
  simply do not send it);
- the token's `sub` becomes the owner of the tables: `list_datasets`, `load_table` and every tile see only the caller's
  own tables.

A missing or bad token gets a 401 with a `WWW-Authenticate` header that points at
`<public origin>/.well-known/oauth-protected-resource` (RFC 9728). That document lists `AUTH_SERVERS` (default: the
issuer) so that a client such as Claude can discover where to sign in. The public origin is built from the request's
`X-Forwarded-Proto` and `X-Forwarded-Host` (or `Host`) headers, so put the server behind a reverse proxy that sets
them, and set `ALLOWED_HOSTS`.

So any identity provider that issues JWT access tokens with a JWKS endpoint can work: you set the issuer, the audience
and, if the provider keeps its keys elsewhere, the JWKS URL. What the repository has tested is a small local token
issuer (`server/test-auth.mjs`, which signs tokens with a throwaway key and checks the 401, the metadata, a call with a
token, and that two users cannot see each other's tables) and Amazon Cognito (the worked example). Nothing here tests
another provider; try yours with a real sign-in before you rely on it.

What is deliberately missing (see `docs/security-review.md`): no per-user rate limit, no refusal to start without
authentication on a non-loopback host, `/health` is public and shows the table count, version and tool names, and
the audience check is optional.

To connect, add the server in Claude as a custom connector: the server's public `https://<host>/mcp` URL, and the
client id and secret of an OAuth client at your identity provider. On a Team or Enterprise plan an owner adds it for
the organization; on an individual plan you add it for yourself. Use TLS; Claude requires an https URL with a public
dotted host name. Do not register a server that runs without authentication at a public address.

## Worked example: AWS App Runner and Amazon Cognito

One workable setup: a managed container service with an OAuth identity provider. All names, ids and addresses below
are placeholders; replace them with your own. It is one possible arrangement, not a recommendation.

1. **Image.** Build `server/` with Docker (or CodeBuild) and push it to a private ECR repository, for example
   `<account-id>.dkr.ecr.<region>.amazonaws.com/stemleaf:<tag>`.
2. **Cognito.** Create a user pool with self-sign-up off, a password policy (for example 12 or more
   characters with upper case, lower case and a digit), and administrators creating each user. Add a hosted UI domain. Create an app
   client that is confidential (with a secret), allows the authorization code flow only, allows the scopes `openid`,
   `email` and `profile`, uses the Cognito identity provider only, enables "prevent user existence errors", and has
   an access-token lifetime of 60 minutes and a refresh-token lifetime of 30 days. Its callback URLs are Claude's OAuth
   callbacks as given in Anthropic's documentation for custom connectors (check the current list there). Cognito
   does not do dynamic client registration, so the client id and secret are entered by hand when you register the
   connector.
3. **App Runner service.** One instance (tables live in the memory of the instance that received them, so a second
   instance would not see them), 1 vCPU and 2 GB to start, port 3030, health check on `/health` over HTTP or TCP,
   automatic deployments off. Environment variables:

   ```text
   NODE_ENV=production
   PORT=3030
   HOST=0.0.0.0
   AUTH_ISSUER=https://cognito-idp.<region>.amazonaws.com/<user-pool-id>
   AUTH_AUDIENCE=<app-client-id>
   ALLOWED_HOSTS=<service-host-name>
   ```

   The client secret is not an environment variable of the service; it only goes into the connector settings.
   When you first set `ALLOWED_HOSTS`, confirm that App Runner's health probe still passes: a probe that sends a
   different `Host` value would be rejected and the deployment rolled back.
4. **Connector.** Add a custom connector in Claude with the URL `https://<service-host-name>/mcp` and the Cognito app
   client id and secret. Each person then
   connects once, signs in at the Cognito page with the password an administrator set for them, and chooses their own.
5. **Operate.** A redeploy restarts the service and clears every table in memory, so tell users to reload. App Runner
   bills provisioned memory while the service runs, so it can be paused when idle. Set a retention period on the log
   group, and consider requiring multi-factor authentication in the user pool before adding people outside your core
   team.

The sign-in flow ends at your identity provider, not at Stemleaf: the server only verifies the tokens it is given.
