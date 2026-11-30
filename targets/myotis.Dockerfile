FROM rust:1.99.1-bookworm@sha256:e6f2cff35d0f309acf8433b4f05878ed77092602c5065cc81801177da0bb3a9c AS build

ARG CARGO_BUILD_JOBS=2
ADD --checksum=sha256:c7e62a2d77aada6be10539d263dc6bb92d4b8df710374dcb62928d4f5d27db8a https://codeload.github.com/VesperBats/myotis/tar.gz/28e6eee8152f62500fba71d01d8544745240c58f /tmp/myotis.tar.gz
RUN mkdir -p /src && tar -xzf /tmp/myotis.tar.gz -C /src --strip-components=1
WORKDIR /src/rust
RUN --mount=type=cache,target=/usr/local/cargo/registry \
    cargo build --locked --release --package myotis-rpcd --jobs "$CARGO_BUILD_JOBS"

FROM debian:bookworm-slim@sha256:734a72b3d6142a71993b4bc580ca01d8ca687f77a2c422d96a961d3376b179bc
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl jq libssl3 \
 && rm -rf /var/lib/apt/lists/* \
 && install -d -o 10001 -g 10001 /data

COPY --from=build /src/rust/target/release/myotis-rpcd /usr/local/bin/myotis-rpcd
COPY --chmod=755 checkpoint-entrypoint.sh /usr/local/bin/checkpoint-entrypoint
ENV HOME=/data
USER 10001:10001
ENTRYPOINT ["/usr/local/bin/checkpoint-entrypoint", "myotis-rpcd"]
