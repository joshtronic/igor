# Default-deny egress proxy for agent containers. Only CONNECT to port 443,
# only to hosts in the filter file (mounted at /etc/tinyproxy/igor/filter).
FROM docker.io/library/debian:trixie-slim
RUN apt-get update \
 && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends tinyproxy-bin \
 && rm -rf /var/lib/apt/lists/* \
 && mkdir -p /etc/tinyproxy /run/tinyproxy
RUN printf '%s\n' \
  'User nobody' 'Group nogroup' \
  'Port 8888' 'Listen 0.0.0.0' 'Timeout 600' \
  'LogLevel Info' \
  'ConnectPort 443' \
  'Filter "/etc/tinyproxy/igor/filter"' \
  'FilterType ere' 'FilterExtended Yes' 'FilterURLs No' 'FilterDefaultDeny Yes' \
  'DisableViaHeader Yes' \
  > /etc/tinyproxy/tinyproxy.conf
EXPOSE 8888
ENTRYPOINT ["tinyproxy", "-d", "-c", "/etc/tinyproxy/tinyproxy.conf"]
