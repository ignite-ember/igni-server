/**
 * Home's reads, each on its own query so one failing endpoint costs one
 * section, never the page. The keys are the ones the other pages use, so a
 * visit to Team or Extensions first leaves Home nothing to fetch.
 */

import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { isAxiosError } from 'axios'

import client from '../../api/client'
import type {
  ApiKey,
  AuditEventPage,
  DeploymentOrg,
  Erasure,
  HeldExtensionUpdate,
  InferenceStatus,
  LicenceOverview,
  LicenceSeatsResponse,
  ModelUsageResponse,
  OrgGroupList,
  OrgGroupMembershipList,
  OrgAwakeTime,
  OrgGroupSummary,
  OrgSpaceQuota,
  OrganisationExtensionList,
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
  /** Input the prompt cache served; null when no provider reported its cache. Absent from an older server. */
  total_cache_read_tokens?: number | null
  /** Input the prompt cache stored; null when no provider reported a write. */
  total_cache_write_tokens?: number | null
  /** The input of the requests whose provider reported its cache: what `total_cache_read_tokens` is a share of. */
  total_cache_reported_input_tokens?: number | null
}

export type UsageScope = 'personal' | 'team'

const get = <T>(path: string, params?: Record<string, unknown>) => client.get<T>(path, { params }).then((r) => r.data)

/** What an optional read gives when this server is older than the endpoint: the section says so. */
export const UNAVAILABLE = 'unavailable' as const
export type Optional<T> = T | typeof UNAVAILABLE

/**
 * A read of an endpoint newer servers have and older ones do not: a 404, or
 * an answer without the field the section needs, is `UNAVAILABLE` rather than
 * an error, so the section explains itself calmly instead of offering a retry
 * that cannot help. Anything else that fails is still an error.
 */
export async function getOptional<T>(path: string, has: (data: unknown) => boolean, params?: Record<string, unknown>): Promise<Optional<T>> {
  try {
    const data = await get<unknown>(path, params)
    return has(data) ? (data as T) : UNAVAILABLE
  } catch (err) {
    if (isAxiosError(err) && err.response?.status === 404) return UNAVAILABLE
    throw err
  }
}

const isObject = (d: unknown): d is Record<string, unknown> => typeof d === 'object' && d !== null

export const useModelUsage = (scope: UsageScope, enabled: boolean) =>
  useQuery({
    queryKey: ['usage-models', 30, scope],
    queryFn: () =>
      getOptional<ModelUsageResponse>('/portal/usage/models', (d) => isObject(d) && Array.isArray(d.models), { days: 30, scope, limit: 5 }),
    placeholderData: keepPreviousData,
    enabled,
  })

/** One model's use by the whole organisation over 30 days: org admins only. */
export const useOneModelUsage = (model: string, enabled: boolean) =>
  useQuery({
    queryKey: ['usage-models', 30, 'team', model],
    queryFn: () =>
      getOptional<ModelUsageResponse>('/portal/usage/models', (d) => isObject(d) && Array.isArray(d.models), {
        days: 30,
        scope: 'team',
        limit: 1,
        model,
      }),
    enabled,
  })

/** Super admins only, like the licence it is joined with. */
export const useLicenceSeats = (enabled: boolean) =>
  useQuery({
    queryKey: ['licence-seats'],
    queryFn: () => getOptional<LicenceSeatsResponse>('/portal/licence/seats', (d) => isObject(d) && Array.isArray(d.modules)),
    enabled,
  })

export const useAwakeTime = (orgId: string, enabled: boolean) =>
  useQuery({
    queryKey: ['awake-time', orgId],
    queryFn: () => getOptional<OrgAwakeTime>(`/portal/orgs/${orgId}/awake-time`, (d) => isObject(d) && typeof d.used_vm_seconds === 'number'),
    enabled: enabled && !!orgId,
  })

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

/** What the server offers and this organisation approved; an older server without the route is `UNAVAILABLE`. */
export const useOrgExtensions = (orgId: string, enabled: boolean) =>
  useQuery({
    queryKey: ['org-extensions', orgId],
    queryFn: () =>
      getOptional<OrganisationExtensionList>(`/portal/orgs/${orgId}/extensions`, (d) => isObject(d) && Array.isArray(d.extensions)),
    enabled: enabled && !!orgId,
  })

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
