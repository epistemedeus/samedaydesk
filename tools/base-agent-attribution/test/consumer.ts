import { createPublicClient, http, type Hex } from 'viem'
import { base, baseSepolia } from 'viem/chains'
import {
  agentRegistryReference,
  appendBuilderCode,
  createRegistryReader,
  createRegistrationManifest,
  getRegistryProfile,
  type RegistrationManifest,
} from '@samedaydesk/base-agent-attribution'

export const calldata: Hex = appendBuilderCode(base.id, '0x12345678', ['baseapp'])
const profile = getRegistryProfile(baseSepolia.id)
export const manifest: RegistrationManifest = createRegistrationManifest({
  name: 'Example agent',
  description: 'Returns a sample response.',
  image: 'https://example.invalid/agent.png',
  services: [{ name: 'web', endpoint: 'https://example.invalid' }],
  registrations: [{ agentId: 19, agentRegistry: agentRegistryReference(profile.chainId, profile.identity) }],
})
const client = createPublicClient({ chain: baseSepolia, transport: http(), ccipRead: false })
export const reader = createRegistryReader(client, { chainId: baseSepolia.id })
