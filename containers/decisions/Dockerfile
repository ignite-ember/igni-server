# igni decisions — Laya, the decision model, served beside igni server.
#
# `python -m igni_core.decisions_server` from igni-core[decisions,otel] at the
# pinned version; igni server relays cloud igni's calls to it
# (`/v1/decisions`, DECISIONS_URL + DECISIONS_SECRET). The model itself
# (~1.6 GB) is not in the image: it downloads into HF_HOME on first use,
# a volume, or is pre-seeded there for an air-gapped install
# (docs/site-src/running-the-decision-model.md). The `otel` extra exports
# its traces, metrics and logs once OTEL_EXPORTER_OTLP_ENDPOINT names the
# operator's collector, and nothing before (docs/observability.md §5).
#
# 3.12, because igni-core declares `>=3.12,<3.13`. CPU torch, installed
# first from PyTorch's CPU index, so the CUDA wheels never land here; that
# index has wheels for linux/amd64 and linux/arm64, and the release builds
# both (`docker buildx build --platform linux/amd64,linux/arm64`).
#
# IGNI_CORE_VERSION is this image's own pin, not the server's version: bump
# it here when a new igni-core should serve Laya (the next release ships
# it), build one yourself with `--build-arg IGNI_CORE_VERSION=<version>`, or
# have a release run install another with its `decisions_igni_core_version`
# input (docs/site-src/running-the-decision-model.md, "Which igni-core the image runs").
FROM python:3.12-slim-trixie

ARG IGNI_CORE_VERSION=1.0.21

RUN apt-get update \
 && apt-get install -y --no-install-recommends --only-upgrade zlib1g \
 && rm -rf /var/lib/apt/lists/*

RUN pip install --no-cache-dir --index-url https://download.pytorch.org/whl/cpu torch \
 && pip install --no-cache-dir "igni-core[decisions,otel]==${IGNI_CORE_VERSION}"

# Numeric and non-root, as the server image: Kubernetes' runAsNonRoot
# needs a uid it can prove is not 0. The model cache is a volume's mount
# target, so it is created and owned by that user.
RUN groupadd --system --gid 10001 igni \
 && useradd --system --uid 10001 --gid igni --home-dir /models --shell /usr/sbin/nologin igni \
 && mkdir -p /models \
 && chown 10001:igni /models

ENV HF_HOME=/models \
    PYTHONUNBUFFERED=1

USER 10001

LABEL org.opencontainers.image.title="igni decisions" \
      org.opencontainers.image.description="igni decisions — Laya, served beside igni server for cloud igni" \
      org.opencontainers.image.source="https://github.com/ignite-ember/igni-server" \
      org.opencontainers.image.licenses="Apache-2.0" \
      org.opencontainers.image.vendor="Ignite Ember" \
      dev.igni.igni-core.version="${IGNI_CORE_VERSION}"

EXPOSE 8730

# IGNI_DECISIONS_SECRET is required; the service refuses to start without it.
CMD ["python", "-m", "igni_core.decisions_server", "--host", "0.0.0.0", "--port", "8730"]
