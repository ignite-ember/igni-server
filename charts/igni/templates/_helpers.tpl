{{/*
Names and labels.

`fullname` follows the usual Helm convention: the release name alone when
the release is already called `igni`, so a customer does not end up with
`igni-igni-api`.
*/}}
{{- define "igni.name" -}}
{{- default .Chart.Name .Values.nameOverride | trunc 63 | trimSuffix "-" -}}
{{- end -}}

{{- define "igni.fullname" -}}
{{- if .Values.fullnameOverride -}}
{{- .Values.fullnameOverride | trunc 63 | trimSuffix "-" -}}
{{- else -}}
{{- $name := default .Chart.Name .Values.nameOverride -}}
{{- if contains $name .Release.Name -}}
{{- .Release.Name | trunc 63 | trimSuffix "-" -}}
{{- else -}}
{{- printf "%s-%s" .Release.Name $name | trunc 63 | trimSuffix "-" -}}
{{- end -}}
{{- end -}}
{{- end -}}

{{- define "igni.chart" -}}
{{- printf "%s-%s" .Chart.Name .Chart.Version | replace "+" "_" | trunc 63 | trimSuffix "-" -}}
{{- end -}}

{{- define "igni.labels" -}}
helm.sh/chart: {{ include "igni.chart" . }}
app.kubernetes.io/name: {{ include "igni.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/version: {{ .Chart.AppVersion | quote }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
app.kubernetes.io/part-of: igni
{{- with .Values.commonLabels }}
{{ toYaml . }}
{{- end }}
{{- end -}}

{{/*
Selector labels for one component. A Deployment's selector is immutable
after creation, so these must never gain a field that changes between
releases — no chart version, no image tag, no checksum.
*/}}
{{- define "igni.selectorLabels" -}}
app.kubernetes.io/name: {{ include "igni.name" .root }}
app.kubernetes.io/instance: {{ .root.Release.Name }}
app.kubernetes.io/component: {{ .component }}
{{- end -}}

{{- define "igni.serviceAccountName" -}}
{{- if .Values.serviceAccount.create -}}
{{- default (include "igni.fullname" .) .Values.serviceAccount.name -}}
{{- else -}}
{{- default "default" .Values.serviceAccount.name -}}
{{- end -}}
{{- end -}}

{{- define "igni.secretName" -}}
{{- if .Values.secrets.existingSecret -}}
{{- .Values.secrets.existingSecret -}}
{{- else -}}
{{- printf "%s-secrets" (include "igni.fullname" .) -}}
{{- end -}}
{{- end -}}

{{/*
PUBLIC_BASE_URL: the server's external address. Defaults to the ingress
host, because with the ingress enabled that is where `/.well-known` and
`/v1` are published.
*/}}
{{- define "igni.publicBaseUrl" -}}
{{- if .Values.urls.publicBase -}}
{{- .Values.urls.publicBase -}}
{{- else if and .Values.ingress.enabled .Values.ingress.host -}}
{{- printf "https://%s" .Values.ingress.host -}}
{{- end -}}
{{- end -}}

{{/*
One NetworkPolicy peer from `{namespaceSelector, podSelector}` label
maps: both in one peer, so a podSelector narrows the namespace rather
than widening to that label in every namespace.
*/}}
{{- define "igni.networkPolicyPeer" -}}
- namespaceSelector:
    matchLabels:
      {{- toYaml .namespaceSelector | nindent 6 }}
  {{- with .podSelector }}
  podSelector:
    matchLabels:
      {{- toYaml . | nindent 6 }}
  {{- end }}
{{- end -}}

{{- define "igni.configMapName" -}}
{{- printf "%s-config" (include "igni.fullname" .) -}}
{{- end -}}

{{/*
Image references.

Both refuse rather than default, and both refuse `latest`. A chart that
renders a plausible-but-wrong image reference is worse than one that will
not render: `docker-compose.prod.yml` shipped `ember/ember-api:latest`
for a while, which is an unqualified name and therefore Docker Hub — a
namespace that is not ours and that answers 401, so it could not even be
established who owned it.
*/}}
{{- define "igni.apiImage" -}}
{{- $repo := .Values.image.repository | default "" -}}
{{- if not $repo -}}
{{- fail "image.repository is required. Point it at the registry your cluster pulls from, e.g. registry.example.com/igni/igni-api, or ghcr.io/ignite-ember/igni-api where igni publishes releases — there is deliberately no default: an unqualified name resolves to Docker Hub, and an air-gapped cluster has to use its own registry." -}}
{{- end -}}
{{- $tag := .Values.image.tag | default .Chart.AppVersion -}}
{{- if eq (toString $tag) "latest" -}}
{{- fail "image.tag must not be `latest`. A `latest` tag cannot be rolled back to, and an unchanged tag gives Kubernetes no reason to roll pods on upgrade. Pin the tag you built." -}}
{{- end -}}
{{- printf "%s:%s" $repo (toString $tag) -}}
{{- end -}}

{{- define "igni.portalImage" -}}
{{- $repo := .Values.portalImage.repository | default "" -}}
{{- if not $repo -}}
{{- fail "portalImage.repository is required. Point it at the registry your cluster pulls from, e.g. registry.example.com/igni/igni-portal, or ghcr.io/ignite-ember/igni-portal." -}}
{{- end -}}
{{- $tag := .Values.portalImage.tag | default .Chart.AppVersion -}}
{{- if eq (toString $tag) "latest" -}}
{{- fail "portalImage.tag must not be `latest`. Pin the tag you built." -}}
{{- end -}}
{{- printf "%s:%s" $repo (toString $tag) -}}
{{- end -}}

{{- define "igni.decisionsImage" -}}
{{- $repo := .Values.decisions.image.repository | default "" -}}
{{- if not $repo -}}
{{- fail "decisions.image.repository is required with decisions.enabled. Point it at the registry your cluster pulls from, e.g. registry.example.com/igni/igni-decisions, or ghcr.io/ignite-ember/igni-decisions." -}}
{{- end -}}
{{- $tag := .Values.decisions.image.tag | default .Chart.AppVersion -}}
{{- if eq (toString $tag) "latest" -}}
{{- fail "decisions.image.tag must not be `latest`. Pin the tag you built." -}}
{{- end -}}
{{- printf "%s:%s" $repo (toString $tag) -}}
{{- end -}}

{{/* Where the API relays decisions: this release's service, one run elsewhere, or none. */}}
{{- define "igni.decisionsUrl" -}}
{{- if .Values.decisions.enabled -}}
{{- printf "http://%s-decisions:8730" (include "igni.fullname" .) -}}
{{- else -}}
{{- .Values.decisions.url | default "" -}}
{{- end -}}
{{- end -}}

{{/* Whether the decisions service's model cache is one ReadWriteOnce claim this chart makes. */}}
{{- define "igni.decisionsCacheIsOneWriter" -}}
{{- $cache := .Values.decisions.modelCache -}}
{{- if and (eq $cache.type "pvc") (not $cache.existingClaim) (ne $cache.accessMode "ReadWriteMany") -}}true{{- end -}}
{{- end -}}

{{/* A decisions setup that could not run as asked. */}}
{{- define "igni.validateDecisions" -}}
{{- $d := .Values.decisions -}}
{{- if and (include "igni.decisionsCacheIsOneWriter" .) (or (gt (int $d.replicaCount) 1) $d.autoscaling.enabled) -}}
{{- fail "decisions: more than one replica needs a model cache every pod can mount, and a ReadWriteOnce claim attaches to one node. Set decisions.modelCache.type=emptyDir (a cache per pod; with modelCache.prefetch), or decisions.modelCache.accessMode=ReadWriteMany on a storage class that offers it, or an existingClaim that is ReadWriteMany." -}}
{{- end -}}
{{- if and (eq $d.modelCache.type "emptyDir") $d.airGapped -}}
{{- fail "decisions: an air-gapped service loads the model from a volume you pre-seeded, and an emptyDir starts empty. Use decisions.modelCache.type=pvc with an existingClaim you filled." -}}
{{- end -}}
{{- if and $d.autoscaling.enabled (lt (int $d.autoscaling.maxReplicas) (int $d.autoscaling.minReplicas)) -}}
{{- fail "decisions.autoscaling.maxReplicas must be at least minReplicas." -}}
{{- end -}}
{{- end -}}

{{/*
Everything the chart refuses to guess.

Called from every template that needs the application to actually work,
so the message arrives at `helm install` rather than as a CrashLoopBackOff
somebody has to read logs to explain.
*/}}
{{- define "igni.validate" -}}
{{- if not .Values.postgres.host -}}
{{- fail "postgres.host is required. This chart deploys no database: bring your own Postgres and point at it." -}}
{{- end -}}
{{- if not .Values.redis.host -}}
{{- fail "redis.host is required. This chart deploys no Redis: bring your own and point at it." -}}
{{- end -}}
{{- if and .Values.secrets.create (not .Values.secrets.existingSecret) -}}
{{- if not .Values.secrets.secretEncryptionKey -}}
{{- fail "secrets.secretEncryptionKey is required. The server generates its own token-signing key and keeps it encrypted under this one, so without it nobody can sign in; the server refuses to start too. Generate one with: python -c 'from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())' — or set secrets.existingSecret and keep it out of your values file entirely." -}}
{{- end -}}
{{- if ne (len .Values.secrets.secretEncryptionKey) 44 -}}
{{- fail "secrets.secretEncryptionKey is not a Fernet key: one is exactly 44 characters of url-safe base64. Check for a truncated paste. The server refuses to start on this too." -}}
{{- end -}}
{{- end -}}
{{- if and (ne .Values.appEnv "dev") (not (hasPrefix "https://" (include "igni.publicBaseUrl" .))) -}}
{{- fail "urls.publicBase is required outside appEnv dev, and must be this server's https:// address (or enable the ingress, which supplies https://<ingress.host>). It is the issuer of every token, and services fetch the public signing keys from it; over plain HTTP those keys could be replaced in transit. The server refuses to start on this too." -}}
{{- end -}}
{{- if and (ne .Values.appEnv "prod") (ne .Values.appEnv "dev") -}}
{{- fail "appEnv must be `prod` or `dev`." -}}
{{- end -}}
{{- if and .Values.decisions.enabled .Values.secrets.create (not .Values.secrets.existingSecret) (not .Values.secrets.decisionsSecret) -}}
{{- fail "secrets.decisionsSecret is required with decisions.enabled: the secret igni server sends the decisions service, which refuses to start without one. Any long random string, e.g. python -c 'import secrets; print(secrets.token_urlsafe(32))' — or put DECISIONS_SECRET in secrets.existingSecret." -}}
{{- end -}}
{{- if .Values.decisions.enabled -}}
{{- include "igni.validateDecisions" . -}}
{{- end -}}
{{- if and .Values.ingress.enabled (not .Values.ingress.host) -}}
{{- fail "ingress.host is required when ingress.enabled is true." -}}
{{- end -}}
{{- end -}}

{{/*
The OpenTelemetry variables for one workload, from `otel`; none at all
while `otel.endpoint` is empty, so nothing is exported. Every workload
reports the same deployment environment: `appEnv` unless
`otel.resourceAttributes` names one. Call with
(dict "root" . "service" "<service.name>").
*/}}
{{- define "igni.otelEnv" -}}
{{- $otel := .root.Values.otel -}}
{{- if $otel.endpoint }}
- name: OTEL_EXPORTER_OTLP_ENDPOINT
  value: {{ $otel.endpoint | quote }}
- name: OTEL_EXPORTER_OTLP_PROTOCOL
  value: {{ $otel.protocol | quote }}
- name: OTEL_SERVICE_NAME
  value: {{ .service | quote }}
- name: OTEL_TRACES_EXPORTER
  value: {{ ternary "otlp" "none" $otel.traces | quote }}
- name: OTEL_METRICS_EXPORTER
  value: {{ ternary "otlp" "none" $otel.metrics | quote }}
- name: OTEL_LOGS_EXPORTER
  value: {{ ternary "otlp" "none" $otel.logs | quote }}
- name: OTEL_METRIC_EXPORT_INTERVAL
  value: {{ $otel.metricExportInterval | quote }}
{{- $resource := $otel.resourceAttributes | default "" }}
{{- if not (contains "deployment.environment" $resource) }}
{{- $resource = trimPrefix "," (printf "%s,deployment.environment.name=%s" $resource .root.Values.appEnv) }}
{{- end }}
- name: OTEL_RESOURCE_ATTRIBUTES
  value: {{ $resource | quote }}
{{- if $otel.headersSecret.name }}
- name: OTEL_EXPORTER_OTLP_HEADERS
  valueFrom:
    secretKeyRef:
      name: {{ $otel.headersSecret.name | quote }}
      key: {{ $otel.headersSecret.key | quote }}
{{- end }}
{{- end }}
{{- end -}}
