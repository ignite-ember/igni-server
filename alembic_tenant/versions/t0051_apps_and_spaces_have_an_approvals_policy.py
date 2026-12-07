"""Apps and spaces have an approvals policy

`org_apps.approvals` (`ask`, `rules`, `sandbox`; an org admin's) with
`org_apps.approvals_guard_wait_s`, and `app_spaces.approvals` (the app's,
null for its app's): how the tool calls in their VMs are approved without a
client (igni-core `docs/design/sandbox-approvals.md`). Every app asks, as
before, until an admin changes it.

Revision ID: t0051_approvals
Revises: t0050_layer_rebuild
Create Date: 2026-12-07

"""

from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op

revision: str = 't0051_approvals'
down_revision: Union[str, Sequence[str], None] = 't0050_layer_rebuild'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column('org_apps', sa.Column('approvals', sa.Text(), nullable=False, server_default='ask'))
    op.add_column('org_apps', sa.Column('approvals_guard_wait_s', sa.Integer(), nullable=True, server_default='300'))
    op.add_column('app_spaces', sa.Column('approvals', sa.Text(), nullable=True))
    op.create_check_constraint('ck_org_apps_approvals', 'org_apps', "approvals IN ('ask', 'rules', 'sandbox')")
    op.create_check_constraint(
        'ck_org_apps_approvals_guard_wait_s', 'org_apps', 'approvals_guard_wait_s BETWEEN 0 AND 86400'
    )
    op.create_check_constraint('ck_app_spaces_approvals', 'app_spaces', "approvals IN ('ask', 'rules', 'sandbox')")


def downgrade() -> None:
    op.drop_constraint('ck_app_spaces_approvals', 'app_spaces', type_='check')
    op.drop_constraint('ck_org_apps_approvals_guard_wait_s', 'org_apps', type_='check')
    op.drop_constraint('ck_org_apps_approvals', 'org_apps', type_='check')
    op.drop_column('app_spaces', 'approvals')
    op.drop_column('org_apps', 'approvals_guard_wait_s')
    op.drop_column('org_apps', 'approvals')
