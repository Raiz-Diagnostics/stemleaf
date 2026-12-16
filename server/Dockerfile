# Stemleaf: statistics tiles for Claude (MCP App server, Node + R). The notes below cover building the image and
# running it behind your own TLS and identity provider; docs/self-hosting.md has the full guide.
#
# Build from the repo root or from server/ (the build context is the server/ directory):
#   docker build -t stemleaf ./server
# Run:
#   docker run --rm -p 127.0.0.1:3030:3030 stemleaf
#
# Runtime environment (all optional):
#   PORT           TCP port the MCP server listens on. Default 3030 (also the EXPOSEd port).
#   HOST           Interface to bind. The container sets 0.0.0.0 so a reverse proxy (another container)
#                  can reach it; the server must honor it or bind all interfaces itself.
#   ALLOWED_HOSTS  Comma-separated hostnames accepted in the HTTP Host header, for example
#                  "stats.example.com". The SDK's express app rejects other Host values
#                  (DNS-rebinding protection). Behind a reverse proxy, set it to the public hostname
#                  because the proxy forwards the original Host header. Leave unset for local
#                  testing on localhost / 127.0.0.1.
#   RSCRIPT        Path to the Rscript binary. Set here to the Debian location so the server
#                  does not have to search PATH.
#
# Datasets are held in process memory only; the image writes nothing under /app at runtime,
# so it can run with a read-only root filesystem plus a tmpfs on /tmp (R uses /tmp for its
# session temp directory), for example `docker run --read-only --tmpfs /tmp ...`.

# BASE can point at a mirror of the same official image (for example public.ecr.aws/docker/library/node:22-bookworm-slim)
# when Docker Hub limits anonymous pulls.
ARG BASE=node:22-bookworm-slim
FROM ${BASE}

# R runtime: R 4.5 from CRAN's Debian repository for bookworm (suite "bookworm-cran40", which
# CRAN froze at R 4.5.3 when new releases moved to bookworm-cran46). Debian's own r-base-core
# is 4.2.2, whose density() grid differs from the JavaScript port (it follows R 4.4+), so
# Compare Densities curves drifted by about a part in a thousand.
# r-base-core only: no recommended packages (MASS, lattice, ...), which server/r/ does not use.
# CRAN publishes no r-cran-jsonlite .deb for this suite, so jsonlite (the one R package the
# analysis layer loads, server/r/common.R) is compiled from CRAN source. gnupg, dirmngr and
# build-essential are installed and purged in the same RUN layer, so the final image has no
# compiler and no gpg. The repository signing key (fingerprint below, from the instructions at
# https://cloud.r-project.org/bin/linux/debian/) is fetched from a keyserver, and the build
# fails if the fingerprint does not match or jsonlite does not load.
RUN set -eux; \
    apt-get update; \
    apt-get install -y --no-install-recommends ca-certificates gnupg dirmngr; \
    export GNUPGHOME="$(mktemp -d)"; \
    fpr=BA4EE5DE858FFFA7CFD8563908FC7B745769E9E4; \
    for ks in keyserver.ubuntu.com keys.openpgp.org hkp://keyserver.ubuntu.com:80; do \
      gpg --batch --keyserver "$ks" --recv-keys "$fpr" && break; \
    done; \
    gpg --batch --list-keys --with-colons "$fpr" | grep -q "^fpr:::::::::${fpr}:"; \
    gpg --batch --export "$fpr" > /usr/share/keyrings/cran-debian.gpg; \
    rm -rf "$GNUPGHOME"; unset GNUPGHOME; \
    echo "deb [signed-by=/usr/share/keyrings/cran-debian.gpg] https://cloud.r-project.org/bin/linux/debian bookworm-cran40/" \
      > /etc/apt/sources.list.d/cran.list; \
    apt-get update; \
    apt-get install -y --no-install-recommends r-base-core build-essential; \
    Rscript -e 'install.packages("jsonlite", repos = "https://cloud.r-project.org", Ncpus = 2)'; \
    apt-get purge -y --auto-remove build-essential gnupg dirmngr; \
    rm -rf /var/lib/apt/lists/* /tmp/* /root/.gnupg; \
    Rscript -e 'library(jsonlite); cat(R.version.string, "| jsonlite", as.character(packageVersion("jsonlite")), "ok\n")'

ENV NODE_ENV=production \
    PORT=3030 \
    HOST=0.0.0.0 \
    RSCRIPT=/usr/bin/Rscript

WORKDIR /app

# Install production dependencies first so the layer is cached across source changes.
COPY --chown=node:node package.json package-lock.json ./
RUN npm ci --omit=dev \
 && npm cache clean --force

# Application source: server.mjs, r/, ui/ and anything else the server reads at runtime.
# server/.dockerignore keeps node_modules and test artifacts out of the context.
COPY --chown=node:node . .

# Run as the unprivileged user the node image ships with (uid 1000).
USER node

EXPOSE 3030

# Liveness only: any HTTP response (even 405 or a Host-header 4xx) means the process is up.
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3030) + '/mcp').then(() => process.exit(0), () => process.exit(1))"

CMD ["node", "server.mjs"]
