import type { BackendKind } from '../../types'

/**
 * How a kind is addressed: a URL the admin pastes, one that may be left out
 * for the provider's own, or a cloud region (and project) the server builds
 * the URL from.
 */
export type AddressShape = 'url' | 'url-optional' | 'region' | 'project-region'

/** Everything the portal says and asks about one kind of backend, in one row. */
export interface KindForm {
  label: string
  /** A provider's service rather than the customer's own GPU node. */
  cloud: boolean
  address: AddressShape
  endpointPlaceholder: string
  endpointCaption: string
  regionPlaceholder: string
  /** Its provider says which models it offers, so they are picked from a list rather than typed. */
  lists: boolean
  /** What one model is called where it is typed: a model ID, or an Azure deployment's name. */
  modelIdLabel: string
  modelIdPlaceholder: string
  /** Where to find that ID. */
  modelIdHint: string
}

/** One row per kind: the single place the portal's knowledge of a kind lives. */
export const KINDS: Record<BackendKind, KindForm> = {
  openai: {
    label: 'Your own GPU server or an OpenAI-compatible API',
    cloud: false,
    address: 'url',
    endpointPlaceholder: 'http://gpu-rack-01.internal:8000/v1',
    endpointCaption: 'The OpenAI-compatible endpoint. We ask it which models it serves.',
    regionPlaceholder: '',
    lists: true,
    modelIdLabel: 'Model ID',
    modelIdPlaceholder: 'igni-1.0-27b',
    modelIdHint: 'Exactly as the server knows it, as its /models would list it.',
  },
  azure_openai: {
    label: 'Microsoft Foundry',
    cloud: true,
    address: 'url',
    endpointPlaceholder: 'https://my-resource.services.ai.azure.com/openai/v1',
    endpointCaption: "The resource's v1 endpoint, ending in /openai/v1: …services.ai.azure.com for Foundry, …openai.azure.com for Azure OpenAI. Every model deployed there is reached through it, Claude excepted.",
    regionPlaceholder: '',
    lists: false,
    modelIdLabel: 'Deployment name',
    modelIdPlaceholder: 'my-gpt5-deployment',
    modelIdHint: 'The name you gave the deployment in Azure AI Foundry, not the model\'s name.',
  },
  vertex_openai: {
    label: 'Google Vertex AI',
    cloud: true,
    address: 'project-region',
    endpointPlaceholder: '',
    endpointCaption: '',
    regionPlaceholder: 'europe-west4',
    lists: false,
    modelIdLabel: 'Model ID',
    modelIdPlaceholder: 'google/gemini-2.5-pro',
    modelIdHint: 'The publisher and model, as Vertex AI\'s Model Garden shows it.',
  },
  anthropic: {
    label: 'Anthropic (Claude)',
    cloud: true,
    address: 'url-optional',
    endpointPlaceholder: 'https://api.anthropic.com',
    endpointCaption: "Leave blank for Anthropic's own API, or give your gateway's address.",
    regionPlaceholder: '',
    lists: true,
    modelIdLabel: 'Model ID',
    modelIdPlaceholder: 'claude-opus-5-5',
    modelIdHint: 'As Anthropic or your gateway names it.',
  },
  bedrock: {
    label: 'AWS Bedrock (Claude)',
    cloud: true,
    address: 'region',
    endpointPlaceholder: '',
    endpointCaption: '',
    regionPlaceholder: 'eu-central-1',
    lists: true,
    modelIdLabel: 'Model ID or inference profile',
    modelIdPlaceholder: 'eu.anthropic.claude-opus-5-5-v1:0',
    modelIdHint: 'Most Claude models on Bedrock are called through an inference profile, such as eu.anthropic…',
  },
  vertex_anthropic: {
    label: 'Google Vertex AI (Claude)',
    cloud: true,
    address: 'project-region',
    endpointPlaceholder: '',
    endpointCaption: '',
    regionPlaceholder: 'us-east5',
    lists: false,
    modelIdLabel: 'Model ID',
    modelIdPlaceholder: 'claude-opus-5-5@20261101',
    modelIdHint: 'The model and its version, as Vertex AI\'s Model Garden shows it.',
  },
  azure_anthropic: {
    label: 'Microsoft Foundry (Claude)',
    cloud: true,
    address: 'url',
    endpointPlaceholder: 'https://my-resource.services.ai.azure.com/anthropic',
    endpointCaption: "The Foundry resource's Anthropic endpoint.",
    regionPlaceholder: '',
    lists: false,
    modelIdLabel: 'Deployment name',
    modelIdPlaceholder: 'my-claude-deployment',
    modelIdHint: 'The name you gave the deployment in Microsoft Foundry.',
  },
}

/** Whether *kind* is a cloud's service the server signs for, rather than the customer's own node. */
export function isCloud(kind: BackendKind): boolean {
  return KINDS[kind].cloud
}
