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


def _pod(rendered: list[dict]) -> dict:
    return _named(rendered, 'Deployment', 'igni-decisions')['spec']['template']['spec']


def _env(container: dict) -> dict[str, str | None]:
    return {e['name']: e.get('value') for e in container['env']}


def test_by_default_one_replica_one_worker_on_one_claim_rolled_by_recreate():
    rendered = _render(*_ON)
    deployment = _named(rendered, 'Deployment', 'igni-decisions')

    assert deployment['spec']['replicas'] == 1
    assert deployment['spec']['strategy'] == {'type': 'Recreate'}
    assert _named(rendered, 'PersistentVolumeClaim', 'igni-decisions-models')['spec']['accessModes'] == [
        'ReadWriteOnce'
    ]
    env = _env(_pod(rendered)['containers'][0])
    assert env['IGNI_DECISIONS_WORKERS'] == '1'
    assert 'IGNI_DECISIONS_APPROVALS_ONLY' not in env
    assert 'initContainers' not in _pod(rendered)
    assert not [m for m in rendered if m['kind'] in ('PodDisruptionBudget', 'HorizontalPodAutoscaler')]


def test_several_replicas_on_one_read_write_once_claim_are_refused():
    message = _refuse(*_ON, '--set', 'decisions.replicaCount=3')

    assert 'more than one replica needs a model cache every pod can mount' in message, message


def test_several_replicas_each_get_their_own_cache_and_roll_one_at_a_time():
    rendered = _render(
        *_ON,
        '--set',
        'decisions.replicaCount=3',
        '--set',
        'decisions.modelCache.type=emptyDir',
        '--set',
        'decisions.modelCache.prefetch=true',
    )
    deployment = _named(rendered, 'Deployment', 'igni-decisions')
    pod = _pod(rendered)

    assert deployment['spec']['replicas'] == 3
    assert 'strategy' not in deployment['spec']
    models = next(v for v in pod['volumes'] if v['name'] == 'models')
    assert models == {'name': 'models', 'emptyDir': {'sizeLimit': '5Gi'}}
    assert not [m for m in rendered if m['kind'] == 'PersistentVolumeClaim' and 'decisions' in m['metadata']['name']]
    (prefetch,) = pod['initContainers']
    assert prefetch['command'] == ['python', '-m', 'igni_core.prefetch_models']
    assert prefetch['image'] == pod['containers'][0]['image']
    assert {'name': 'models', 'mountPath': '/models'} in prefetch['volumeMounts']
    assert _env(prefetch)['HF_HOME'] == '/models'


def test_several_replicas_may_share_a_read_write_many_claim():
    rendered = _render(
        *_ON, '--set', 'decisions.replicaCount=2', '--set', 'decisions.modelCache.accessMode=ReadWriteMany'
    )

    assert _named(rendered, 'PersistentVolumeClaim', 'igni-decisions-models')['spec']['accessModes'] == [
        'ReadWriteMany'
    ]
    assert 'strategy' not in _named(rendered, 'Deployment', 'igni-decisions')['spec']


def test_workers_and_approvals_only_reach_the_service_and_its_prefetch():
    rendered = _render(
        *_ON,
        '--set',
        'decisions.workers=4',
        '--set',
        'decisions.approvalsOnly=true',
        '--set',
        'decisions.modelCache.prefetch=true',
    )
    pod = _pod(rendered)

    assert _env(pod['containers'][0])['IGNI_DECISIONS_WORKERS'] == '4'
    assert _env(pod['containers'][0])['IGNI_DECISIONS_APPROVALS_ONLY'] == '1'
    assert _env(pod['initContainers'][0])['IGNI_DECISIONS_APPROVALS_ONLY'] == '1'


def test_the_guard_and_extensions_pools_are_named_to_the_api():
    rendered = _render(
        *_ON,
        '--set',
        'decisions.approvalsOnly=true',
        '--set',
        'decisions.extensionsUrl=http://laya-extensions:8730',
    )
    config = _config(rendered)

    assert config['DECISIONS_URL'] == 'http://igni-decisions:8730'
    assert config['DECISIONS_GUARD_URL'] == ''
    assert config['DECISIONS_EXTENSIONS_URL'] == 'http://laya-extensions:8730'


def test_off_the_split_urls_are_empty_so_both_follow_decisions_url():
    config = _config(_render(*_MINIMAL))

    assert (config['DECISIONS_GUARD_URL'], config['DECISIONS_EXTENSIONS_URL']) == ('', '')


def test_a_disruption_budget_and_a_cpu_autoscaler_on_request():
    rendered = _render(
        *_ON,
        '--set',
        'decisions.modelCache.type=emptyDir',
        '--set',
        'decisions.podDisruptionBudget.enabled=true',
        '--set',
        'decisions.autoscaling.enabled=true',
        '--set',
        'decisions.autoscaling.maxReplicas=6',
    )
    deployment = _named(rendered, 'Deployment', 'igni-decisions')
    budget = _named(rendered, 'PodDisruptionBudget', 'igni-decisions')['spec']
    scaler = _named(rendered, 'HorizontalPodAutoscaler', 'igni-decisions')['spec']

    assert budget['minAvailable'] == 1
    assert budget['selector']['matchLabels'] == deployment['spec']['selector']['matchLabels']
    assert 'replicas' not in deployment['spec']
    assert scaler['scaleTargetRef']['name'] == 'igni-decisions'
    assert (scaler['minReplicas'], scaler['maxReplicas']) == (1, 6)
    assert scaler['metrics'][0]['resource']['target']['averageUtilization'] == 70


def test_an_autoscaler_on_one_read_write_once_claim_is_refused():
    message = _refuse(*_ON, '--set', 'decisions.autoscaling.enabled=true')

    assert 'more than one replica' in message, message


def test_an_autoscaler_whose_maximum_is_below_its_minimum_is_refused():
    message = _refuse(
        *_ON,
        '--set',
        'decisions.modelCache.type=emptyDir',
        '--set',
        'decisions.autoscaling.enabled=true',
        '--set',
        'decisions.autoscaling.minReplicas=3',
        '--set',
        'decisions.autoscaling.maxReplicas=2',
    )

    assert 'maxReplicas must be at least minReplicas' in message, message


def test_an_air_gapped_service_on_an_empty_dir_is_refused():
    message = _refuse(*_ON, '--set', 'decisions.modelCache.type=emptyDir', '--set', 'decisions.airGapped=true')

    assert 'an emptyDir starts empty' in message, message
