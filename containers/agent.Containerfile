# The sandbox every agent turn runs in. No credentials, no host mounts: the
# harness adds /work and /out at run time. The tag is a hash of this file.
FROM docker.io/library/debian:trixie-slim
RUN apt-get update \
 && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
      bash git jq sqlite3 bats shellcheck curl make ca-certificates openssl \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /work
