# igni decisions — Laya, the decision model, served beside igni server.
#
# `python -m igni_core.decisions_server` from igni-core[decisions] at the
# pinned version; igni server relays cloud igni's calls to it
# (`/v1/decisions`, DECISIONS_URL + DECISIONS_SECRET). The model itself
# (~1.6 GB) is not in the image: it downloads into HF_HOME on first use,
# a volume, or is pre-seeded there for an air-gapped install
# (docs/decisions.md).
#
# 3.12, because igni-core declares `>=3.12,<3.13`. CPU torch, installed
# first from PyTorch's CPU index, so the CUDA wheels never land here.
FROM python:3.12-slim-trixie

ARG IGNI_CORE_VERSION=1.0.16

RUN apt-get update \
 && apt-get install -y --no-install-recommends --only-upgrade zlib1g \
 && rm -rf /var/lib/apt/lists/*

RUN pip install --no-cache-dir --index-url https://download.pytorch.org/whl/cpu torch \
 && pip install --no-cache-dir "igni-core[decisions]==${IGNI_CORE_VERSION}"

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
      org.opencontainers.image.vendor="Ignite Ember"

EXPOSE 8730

# IGNI_DECISIONS_SECRET is required; the service refuses to start without it.
CMD ["python", "-m", "igni_core.decisions_server", "--host", "0.0.0.0", "--port", "8730"]
