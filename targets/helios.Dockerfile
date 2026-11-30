FROM debian:trixie-slim@sha256:a72b4433de1cf7d6bae0c4cee74d0547f58601a643b3375f070c51600d63b6b2

ARG TARGETARCH
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl jq \
 && rm -rf /var/lib/apt/lists/* \
 && case "$TARGETARCH" in \
      amd64) checksum=dd2746b11323f8f4a4e4613891b275148f34963bf4912cab79a34316a02a94b4 ;; \
      arm64) checksum=4662e03cdcaeb2962878bb40e37691e4052315de389a1ddf7fec6849d9cb730d ;; \
      *) echo "Unsupported Helios image architecture: $TARGETARCH" >&2; exit 1 ;; \
    esac \
 && curl --fail --silent --show-error --location --retry 2 \
      "https://github.com/a16z/helios/releases/download/0.12.0/helios_linux_$TARGETARCH.tar.gz" \
      --output /tmp/helios.tar.gz \
 && echo "$checksum  /tmp/helios.tar.gz" | sha256sum --check \
 && tar -xzf /tmp/helios.tar.gz -C /usr/local/bin helios \
 && rm /tmp/helios.tar.gz \
 && install -d -o 10001 -g 10001 /data

COPY --chmod=755 checkpoint-entrypoint.sh /usr/local/bin/checkpoint-entrypoint
ENV HOME=/data
USER 10001:10001
ENTRYPOINT ["/usr/local/bin/checkpoint-entrypoint", "helios"]
