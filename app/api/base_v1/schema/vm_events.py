"""Pydantic schemas for a cloud VM lost without being saved, and for a scheduled wake held back
(`docs/service-identity.md` §12.6 and §12.7)."""

from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field

from app.security.producer import ProducerRef

#: Why Fleet lost the VM: out of memory; its node agent stopped without
#: saving it (a crash or a kill); the agent was stopped before it could save
#: it; the server restarted; the VM's own process exited.
KillReason = Literal['oom', 'agent_restart', 'agent_stop', 'node_restart', 'firecracker_exit']
#: Whose process the out-of-memory killer took: the node agent's or the VM's
#: because the server ran out of memory, or the VM's at its own memory limit.
OomVictim = Literal['node_agent', 'vm', 'vm_limit']
#: How the VM starts next: from the snapshot that holds it (nothing lost),
#: or a clean boot (files kept, running processes lost).
NextStart = Literal['snapshot', 'clean_boot']

#: The longest sentence of Fleet's kept.
MAX_MESSAGE = 1000


class VmKilledReport(BaseModel):
    """What the gateway reports of one VM Fleet lost without saving it."""

    #: Fleet's id of the event: a repeat changes nothing.
    event_id: str = Field(min_length=1, max_length=100, pattern=r'^[A-Za-z0-9_-]+$')
    kind: Literal['killed'] = 'killed'
    incarnation: str | None = Field(default=None, max_length=200)
    at: datetime
    reason: KillReason
    oom: OomVictim | None = None
    exit_code: int | None = None
    signal: int | None = None
    next_start: NextStart = 'clean_boot'
    processes_lost: bool = True
    node: str | None = Field(default=None, max_length=200)
    message: str | None = Field(default=None, max_length=MAX_MESSAGE)


class VmWakeRefusedReport(BaseModel):
    """What the gateway reports of one scheduled wake Fleet did not make; the VM stays as it was."""

    event_id: str = Field(min_length=1, max_length=100, pattern=r'^[A-Za-z0-9_-]+$')
    kind: Literal['wake_refused']
    #: The wake time that was not made.
    at: datetime
    reason: Literal['awake_quota']
    node: str | None = Field(default=None, max_length=200)
    message: str | None = Field(default=None, max_length=MAX_MESSAGE)


class VmKilledEventRecord(BaseModel):
    """One VM lost without being saved, with the sentence the portal and the producer are shown."""

    event_id: str
    org_id: str
    producer: ProducerRef
    incarnation: str | None = None
    at: datetime
    reason: KillReason
    oom: OomVictim | None = None
    exit_code: int | None = None
    signal: int | None = None
    next_start: NextStart
    processes_lost: bool
    #: Plain words: when and why it stopped, and what its next start keeps.
    summary: str
    recorded_at: datetime


class VmRefusedWakeRecord(BaseModel):
    """One scheduled wake held back, with the sentence the portal and the producer are shown."""

    event_id: str
    org_id: str
    producer: ProducerRef
    at: datetime
    reason: Literal['awake_quota']
    #: Plain words: which start was held back, why, and when it is made after all.
    summary: str
    recorded_at: datetime


class VmEventList(BaseModel):
    #: VMs lost without being saved.
    events: list[VmKilledEventRecord]
    #: Scheduled wakes held back by the awake-time allowance.
    refused_wakes: list[VmRefusedWakeRecord]
