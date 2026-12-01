/**
 * Home's reads, each on its own query so one failing endpoint costs one
 * section, never the page. The keys are the ones the other pages use, so a
 * visit to Team or Extensions first leaves Home nothing to fetch.
 */

import { keepPreviousData, useQuery } from '@tanstack/react-query'

import client from '../../api/client'
import type {
  ApiKey,
  AuditEventPage,
  DeploymentOrg,
  Erasure,
  HeldExtensionUpdate,
  InferenceStatus,
  LicenceOverview,
  OrgGroupList,
  OrgGroupMembershipList,
  OrgGroupSummary,
  OrgSpaceQuota,
  PlatformRunCaps,
  PlatformVmCaps,
  ProducerExport,
  RegisteredClient,
  TeamMemberList,
  UsageDataPoint,
  VmCredential,
  VmProfileRequest,
  VmProfilesOverview,
} from '../../types'
import { INFERENCE_STATUS_KEY } from '../inference/fleet'

export interface UsageResponse {
  data: UsageDataPoint[]
  total_tokens: number
  total_input_tokens: number
  total_output_tokens: number
  total_requests: number
}

export type UsageScope = 'personal' | 'team'

const get = <T>(path: string, params?: Record<string, unknown>) => client.get<T>(path, { params }).then((r) => r.data)

export const useUsage = (scope: UsageScope) =>
  useQuery({
    queryKey: ['usage', 30, scope],
    queryFn: () => get<UsageResponse>('/portal/usage', { days: 30, scope }),
    placeholderData: keepPreviousData,
  })

export const useTeam = (enabled: boolean) =>
  useQuery({ queryKey: ['team-members'], queryFn: () => get<TeamMemberList>('/portal/team'), enabled })

export const useMemberships = (enabled: boolean) =>
  useQuery({ queryKey: ['group-memberships'], queryFn: () => get<OrgGroupMembershipList>('/portal/group-memberships'), enabled })

/** Every group, unpaged: what a member's own group gives, and what the checklist counts. */
export const useAllGroups = (enabled: boolean) =>
  useQuery({ queryKey: ['groups', 'all'], queryFn: () => get<OrgGroupList>('/portal/groups'), enabled })

export const useMyGroup = (enabled: boolean) =>
  useQuery({ queryKey: ['me-group'], queryFn: () => get<OrgGroupSummary | null>('/portal/me/group'), enabled })

export const useInference = (enabled: boolean) =>
  useQuery({ queryKey: INFERENCE_STATUS_KEY, queryFn: () => get<InferenceStatus>('/portal/inference'), enabled })

export const useApiKeys = (enabled: boolean) =>
  useQuery({ queryKey: ['api-keys'], queryFn: () => get<{ keys: ApiKey[] }>('/portal/api-keys').then((d) => d.keys), enabled })

export const useProfileRequests = (orgId: string, enabled: boolean) =>
  useQuery({
    queryKey: ['vm-profile-requests', orgId],
    queryFn: () => get<{ requests: VmProfileRequest[] }>(`/portal/orgs/${orgId}/vm-profile-requests`).then((d) => d.requests),
    enabled: enabled && !!orgId,
  })

export const useProfiles = (orgId: string, enabled: boolean) =>
  useQuery({
    queryKey: ['vm-profiles', orgId],
    queryFn: () => get<VmProfilesOverview>(`/portal/orgs/${orgId}/vm-profiles`),
    enabled: enabled && !!orgId,
  })

export const useSpaceQuota = (orgId: string, enabled: boolean) =>
  useQuery({
    queryKey: ['space-quota', orgId],
    queryFn: () => get<OrgSpaceQuota>(`/portal/orgs/${orgId}/space-quota`),
    enabled: enabled && !!orgId,
  })

export const useCredentials = (enabled: boolean) =>
  useQuery({ queryKey: ['vm-credentials'], queryFn: () => get<{ credentials: VmCredential[] }>('/portal/vm-credentials').then((d) => d.credentials), enabled })

export const useExports = (orgId: string, enabled: boolean) =>
  useQuery({
    queryKey: ['exports', orgId],
    queryFn: () => get<{ exports: ProducerExport[] }>(`/portal/orgs/${orgId}/exports`).then((d) => d.exports),
    enabled: enabled && !!orgId,
  })

export const useErasures = (orgId: string, enabled: boolean) =>
  useQuery({
    queryKey: ['erasures', orgId],
    queryFn: () => get<{ erasures: Erasure[] }>(`/portal/orgs/${orgId}/erasures`),
    enabled: enabled && !!orgId,
  })

export const useAudit = (enabled: boolean) =>
  useQuery({ queryKey: ['audit-events', 'home'], queryFn: () => get<AuditEventPage>('/portal/audit-events', { limit: 8 }), enabled })

// Super admins only: everybody else is refused, so nobody else asks.

export const useClients = (enabled: boolean) =>
  useQuery({ queryKey: ['registered-clients'], queryFn: () => get<RegisteredClient[]>('/portal/clients'), enabled })

export const useHeldUpdates = (enabled: boolean) =>
  useQuery({ queryKey: ['held-updates'], queryFn: () => get<HeldExtensionUpdate[]>('/portal/held-updates'), enabled })

export const useLicence = (enabled: boolean) =>
  useQuery({ queryKey: ['licence'], queryFn: () => get<LicenceOverview>('/portal/licence'), enabled })

export const useDeploymentNotices = (enabled: boolean) =>
  useQuery({
    queryKey: ['deployment-notices'],
    queryFn: () => get<{ notices: string[] }>('/portal/deployment/notices'),
    enabled,
    staleTime: 60 * 60 * 1000,
  })

export const useDeploymentOrgs = (enabled: boolean) =>
  useQuery({ queryKey: ['deployment-organizations'], queryFn: () => get<DeploymentOrg[]>('/portal/deployment/organizations'), enabled })

export const useVmCaps = (enabled: boolean) => useQuery({ queryKey: ['vm-caps'], queryFn: () => get<PlatformVmCaps>('/portal/vm-caps'), enabled })

export const useRunCaps = (enabled: boolean) => useQuery({ queryKey: ['run-caps'], queryFn: () => get<PlatformRunCaps>('/portal/run-caps'), enabled })
