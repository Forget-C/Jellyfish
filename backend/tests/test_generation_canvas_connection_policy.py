"""Public canvas connection policy."""
from app.services.generation_canvas.catalog import canvas_catalog


def test_only_check_basis_releases_without_adoption():
    policies = canvas_catalog().connection_policies
    assert policies
    for policy in policies:
        assert policy.connect == 'candidate' and policy.cancel == 'keep_connection'
        assert policy.disconnect == ('release' if policy.target_port == 'check_basis' else 'protect')
        assert policy.source_type != 'direction.criterion' and policy.target_port != 'acceptance_basis'
