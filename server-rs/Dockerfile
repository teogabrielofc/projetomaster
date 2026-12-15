# Runtime image that ships the prebuilt Linux x86_64 release binary in bin/.
# Build the binary with:
#   cargo build --release
#   cp target/release/projeto-master-server bin/projeto-master-server-linux-amd64
FROM debian:trixie-slim

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates wget \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY bin/projeto-master-server-linux-amd64 /usr/local/bin/projeto-master-server
RUN chmod +x /usr/local/bin/projeto-master-server

ENV RUST_LOG=info
EXPOSE 3000 3010

CMD ["projeto-master-server"]
