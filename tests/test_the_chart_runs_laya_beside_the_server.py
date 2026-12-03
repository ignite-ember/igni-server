"""The chart can run Laya, igni's decision model, beside the server, and points the API at it.

Off by default: the API's `DECISIONS_URL` is then empty, or a service run
elsewhere. On, the release gets a decisions Deployment, its Service, a
model cache volume and the secret the API sends it, and only the API may
reach it.
"""

from __future__ import annotations

import pytest

from tests.test_the_helm_chart_deploys_igni import _HELM, _MINIMAL, _refuse, _render

pytestmark = pytest.mark.skipif(_HELM is None, reason='helm is not installed')

_ON = _MINIMAL + [
    '--set',
    'decisions.enabled=true',
    '--set',
    'decisions.image.repository=registry.example.com/igni/igni-decisions',
    '--set',
    'secrets.decisionsSecret=decisions-secret',
]


def _named(manifests: list[dict], kind: str, name: str) -> dict:
    return next(m for m in manifests if m['kind'] == kind and m['metadata']['name'] == name)


def _config(manifests: list[dict]) -> dict[str, str]:
    return _named(manifests, 'ConfigMap', 'igni-config')['data']


def test_it_is_off_by_default_and_the_api_has_no_service():
    rendered = _render(*_MINIMAL)

    assert not [m for m in rendered if m['metadata']['name'].endswith('-decisions')]
    assert _config(rendered)['DECISIONS_URL'] == ''


def test_a_service_run_elsewhere_is_named_to_the_api():
    rendered = _render(*_MINIMAL, '--set', 'decisions.url=http://laya.internal:8730')

    assert _config(rendered)['DECISIONS_URL'] == 'http://laya.internal:8730'


def test_enabled_it_runs_beside_the_api_and_the_api_is_pointed_at_it():
    rendered = _render(*_ON)
    deployment = _named(rendered, 'Deployment', 'igni-decisions')
    service = _named(rendered, 'Service', 'igni-decisions')
    container = deployment['spec']['template']['spec']['containers'][0]
    env = {e['name']: e for e in container['env']}

    assert container['image'].startswith('registry.example.com/igni/igni-decisions:')
    assert env['IGNI_DECISIONS_SECRET']['valueFrom']['secretKeyRef']['key'] == 'DECISIONS_SECRET'
    assert env['HF_HOME']['value'] == '/models'
    assert service['spec']['ports'][0]['port'] == 8730
    assert service['spec']['selector'] == deployment['spec']['selector']['matchLabels']
    assert _config(rendered)['DECISIONS_URL'] == 'http://igni-decisions:8730'
    assert _named(rendered, 'Secret', 'igni-secrets')['stringData']['DECISIONS_SECRET'] == 'decisions-secret'


def test_the_model_is_kept_on_a_volume():
    rendered = _render(*_ON)
    pod = _named(rendered, 'Deployment', 'igni-decisions')['spec']['template']['spec']
    claim = next(v for v in pod['volumes'] if v['name'] == 'models')['persistentVolumeClaim']['claimName']

    assert _named(rendered, 'PersistentVolumeClaim', claim)
    assert {'name': 'models', 'mountPath': '/models'} in pod['containers'][0]['volumeMounts']


def test_a_pre_seeded_claim_is_used_and_air_gapped_never_downloads():
    rendered = _render(
        *_ON,
        '--set',
        'decisions.modelCache.existingClaim=laya-seeded',
        '--set',
        'decisions.airGapped=true',
    )
    pod = _named(rendered, 'Deployment', 'igni-decisions')['spec']['template']['spec']
    env = {e['name']: e.get('value') for e in pod['containers'][0]['env']}

    assert next(v for v in pod['volumes'] if v['name'] == 'models')['persistentVolumeClaim'] == {
        'claimName': 'laya-seeded'
    }
    assert not [m for m in rendered if m['metadata']['name'] == 'igni-decisions-models']
    assert env['IGNI_AIR_GAPPED'] == '1'


def test_enabled_without_a_secret_refuses():
    message = _refuse(*_ON[:-2])

    assert 'secrets.decisionsSecret is required' in message, message


def test_enabled_without_an_image_refuses():
    message = _refuse(*_MINIMAL, '--set', 'decisions.enabled=true', '--set', 'secrets.decisionsSecret=s')

    assert 'decisions.image.repository is required' in message, message


def test_only_the_api_reaches_it():
    rendered = _render(
        *_ON,
        '--set',
        'networkPolicy.enabled=true',
        '--set',
        'networkPolicy.ingressFrom.namespaceSelector.kubernetes\\.io/metadata\\.name=ingress-nginx',
    )
    ingress = _named(rendered, 'NetworkPolicy', 'igni-decisions-ingress')['spec']
    egress = _named(rendered, 'NetworkPolicy', 'igni-api-to-decisions')['spec']

    assert ingress['podSelector']['matchLabels']['app.kubernetes.io/component'] == 'decisions'
    assert [
        peer['podSelector']['matchLabels']['app.kubernetes.io/component'] for peer in ingress['ingress'][0]['from']
    ] == ['api']
    assert ingress['ingress'][0]['ports'] == [{'port': 8730, 'protocol': 'TCP'}]
    assert egress['podSelector']['matchLabels']['app.kubernetes.io/component'] == 'api'
    assert egress['egress'][0]['ports'] == [{'port': 8730, 'protocol': 'TCP'}]
