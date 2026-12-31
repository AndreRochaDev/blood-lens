# Pinned Linux build environment for blood-lens.
# Blood on Windows is experimental, so development and tests run here.
FROM ubuntu:24.04

ARG BLOOD_VERSION=0.0.28

RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl git clang libclang-rt-18-dev lld llvm-18 python3 python3-venv sqlite3 tmux \
 && rm -rf /var/lib/apt/lists/*

# Same steps as Blood's documented manual install: keep `blood` and `std-store` together, verify SHA-256.
RUN set -eu; \
    case "$(uname -m)" in x86_64) host=linux-x86_64 ;; aarch64) host=linux-arm64 ;; *) exit 1 ;; esac; \
    base="https://github.com/anomalyco/blood/releases/download/v${BLOOD_VERSION}"; \
    archive="blood-${BLOOD_VERSION}-${host}.tar.gz"; \
    cd /tmp; \
    curl -fsSLO "$base/$archive"; \
    curl -fsSL "$base/SHA256SUMS.txt" | grep "  $archive\$" | sha256sum -c -; \
    mkdir -p /opt/blood; \
    tar -xzf "$archive" -C /opt/blood; \
    rm "$archive"; \
    test -s /opt/blood/std-store/sysroot.k2

# Real clients for the transport tests: OpenTelemetry SDK exporters, the MCP SDK, and raw HTTP/2 for zstd.
RUN python3 -m venv /opt/clients \
 && /opt/clients/bin/pip install --no-cache-dir \
      opentelemetry-sdk==1.46.2 opentelemetry-exporter-otlp-proto-grpc==1.46.2 \
      opentelemetry-exporter-otlp-proto-http==1.46.2 grpcio==1.86.1 mcp==2.4.1 h2==4.4.1 zstandard==0.26.0

# A real browser for dev/page_check.py. The path keeps it apart from the caches that tests move.
ENV PLAYWRIGHT_BROWSERS_PATH=/opt/browsers
RUN /opt/clients/bin/pip install --no-cache-dir playwright==1.66.1 \
 && /opt/clients/bin/playwright install --with-deps --only-shell chromium \
 && rm -rf /var/lib/apt/lists/*

ENV PATH="/opt/clients/bin:/opt/blood:${PATH}"
WORKDIR /work
CMD ["bash"]
