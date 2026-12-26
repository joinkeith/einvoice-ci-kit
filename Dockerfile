# syntax=docker/dockerfile:1
# Zero-network, zero-external-dependency offline compliance runner (Node 22 Alpine).
# Build: docker build -t einvoice-ci-kit:1.4.1 .
# Run offline:
#   docker run --rm --network=none -v "$PWD:/workspace:ro" einvoice-ci-kit:1.4.1 --format html /workspace/examples/01-einvoice-xrechnung/valid-xrechnung-302.xml
#   docker run --rm --network=none -v "$PWD:/workspace:ro" --entrypoint nacha-lint einvoice-ci-kit:1.4.1 /workspace/examples/07-us-nacha-ach/valid-nacha.ach

FROM node:22-alpine

LABEL org.opencontainers.image.title="einvoice-ci-kit" \
      org.opencontainers.image.description="Zero-dependency 8-in-1 EU & US financial compliance CLI suite (SARIF 2.1.0 & printable HTML audit reports)" \
      org.opencontainers.image.version="1.4.1" \
      org.opencontainers.image.licenses="MIT" \
      org.opencontainers.image.source="https://github.com/joinkeith/einvoice-ci-kit" \
      org.opencontainers.image.url="https://einvoice.joinkeith.com/"

WORKDIR /app

# Copy only runtime files with explicit node ownership and world-readable/traversable permissions
COPY --chown=node:node package.json action.yml LICENSE README.md ./
COPY --chown=node:node bin/ ./bin/
COPY --chown=node:node src/ ./src/

RUN chmod -R a+rX /app/package.json /app/action.yml /app/LICENSE /app/README.md /app/src /app/bin \
 && chmod 755 /app/bin/*.mjs \
 && ln -sf /app/bin/kosit-zugferd-lint.mjs /usr/local/bin/kosit-zugferd-lint \
 && ln -sf /app/bin/kosit-zugferd-lint.mjs /usr/local/bin/einvoice-lint \
 && ln -sf /app/bin/datev-lint.mjs /usr/local/bin/datev-lint \
 && ln -sf /app/bin/camt053-lint.mjs /usr/local/bin/camt053-lint \
 && ln -sf /app/bin/fec-lint.mjs /usr/local/bin/fec-lint \
 && ln -sf /app/bin/qrbill-lint.mjs /usr/local/bin/qrbill-lint \
 && ln -sf /app/bin/cbam-lint.mjs /usr/local/bin/cbam-lint \
 && ln -sf /app/bin/nacha-lint.mjs /usr/local/bin/nacha-lint \
 && ln -sf /app/bin/iris-lint.mjs /usr/local/bin/iris-lint \
 && ln -sf /app/bin/qbo-ofxlint.mjs /usr/local/bin/qbo-ofxlint

ENV NODE_ENV=production \
    NO_UPDATE_NOTIFIER=1

USER node
WORKDIR /workspace

ENTRYPOINT ["einvoice-lint"]
CMD ["--help"]
