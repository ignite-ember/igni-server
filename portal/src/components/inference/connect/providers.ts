import type { BackendKind } from '../../../types'
import type { NodeDraft } from '../nodeDraft'

/** The choices on the add page's first step, kept in `?kind=`. */
export type ProviderId =
  | 'own'
  | 'openai'
  | 'anthropic'
  | 'bedrock'
  | 'vertex_anthropic'
  | 'vertex_openai'
  | 'azure_openai'
  | 'azure_anthropic'

/** One tile on the first step: a kind of connection, or OpenAI, which is the OpenAI-compatible kind at OpenAI's address. */
export interface Provider {
  id: ProviderId
  kind: BackendKind
  title: string
  description: string
  /** A fixed address the page fills in rather than asks for. */
  baseUrl?: string
  /** An own server's key is optional; OpenAI's is not. */
  keyRequired?: boolean
}

/** Every provider, in the order the tiles show them. */
export const PROVIDERS: readonly Provider[] = [
  {
    id: 'own',
    kind: 'openai',
    title: 'Your own server',
    description: 'vLLM, SGLang, LM Studio, Ollama or any OpenAI-compatible API, at an address you give.',
  },
  {
    id: 'openai',
    kind: 'openai',
    title: 'OpenAI',
    description: 'GPT models on OpenAI’s own API, with an API key.',
    baseUrl: 'https://api.openai.com/v1',
    keyRequired: true,
  },
  {
    id: 'anthropic',
    kind: 'anthropic',
    title: 'Anthropic',
    description: 'Claude on Anthropic’s API, or through your own gateway.',
  },
  {
    id: 'bedrock',
    kind: 'bedrock',
    title: 'AWS Bedrock',
    description: 'Claude in your AWS account.',
  },
  {
    id: 'vertex_anthropic',
    kind: 'vertex_anthropic',
    title: 'Google Vertex AI · Claude',
    description: 'Claude in your Google Cloud project.',
  },
  {
    id: 'vertex_openai',
    kind: 'vertex_openai',
    title: 'Google Vertex AI · Gemini and others',
    description: 'Gemini and the other Model Garden models in your Google Cloud project.',
  },
  {
    id: 'azure_openai',
    kind: 'azure_openai',
    title: 'Microsoft Foundry · GPT and others',
    description: 'GPT, DeepSeek, Grok, Llama, Mistral or any other model deployed in your Foundry or Azure OpenAI resource.',
  },
  {
    id: 'azure_anthropic',
    kind: 'azure_anthropic',
    title: 'Microsoft Foundry · Claude',
    description: 'Claude deployed in your Foundry resource.',
  },
]

/** The provider a `?kind=` value names, or none. */
export function providerOf(id: string | null): Provider | undefined {
  return PROVIDERS.find((provider) => provider.id === id)
}

/** A name for the connection from where it is, so the last step rarely needs typing. */
export function suggestedName(provider: Provider, draft: NodeDraft): string {
  const region = draft.region.trim()
  switch (provider.id) {
    case 'own':
      return nameOf(hostLabel(draft.baseUrl) ?? 'my-server')
    case 'openai':
      return 'openai'
    case 'anthropic':
      return nameOf((draft.baseUrl.trim() && hostLabel(draft.baseUrl)) || 'anthropic')
    case 'bedrock':
      return nameOf(region ? `bedrock-${region}` : 'bedrock')
    case 'vertex_anthropic':
    case 'vertex_openai':
      return nameOf(region ? `vertex-${region}` : 'vertex')
    case 'azure_openai':
    case 'azure_anthropic':
      return nameOf(hostLabel(draft.baseUrl) ?? 'azure')
  }
}

/** The characters a connection's name may have: letters, digits, dots, dashes and underscores. */
export const NAME_PATTERN = /^[A-Za-z0-9._-]+$/

/** *text* as a name the server takes: lower case, anything else a dash. */
function nameOf(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || 'connection'
}

/** The first label of a URL's host, "gpu-01" for http://gpu-01.internal:8000/v1; none for one that does not parse. */
/** Host labels that say nothing about which server it is. */
const GENERIC_LABELS = new Set(['host', 'www', 'api', 'internal', 'local', 'lan', 'svc', 'cluster'])

export function hostLabel(url: string): string | null {
  try {
    const { hostname, port } = new URL(url.trim())
    const label = hostname.split('.').find((part) => part && !GENERIC_LABELS.has(part.toLowerCase())) ?? hostname.split('.')[0]
    if (!label) return null
    return label.toLowerCase() === 'localhost' && port ? `${label}-${port}` : label
  } catch {
    return null
  }
}
