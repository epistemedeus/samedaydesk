import { getAddress, isAddress, zeroAddress, type Address } from 'viem'

export const REGISTRATION_TYPE = 'https://eips.ethereum.org/EIPS/eip-8004#registration-v1' as const

type Service = {
  name: string
  endpoint: string
  version?: string
  [extension: string]: unknown
}

type Registration = { agentId: number; agentRegistry: string }

export type RegistrationInput = {
  name: string
  description: string
  image: string
  services: readonly Service[]
  registrations: readonly Registration[]
  active?: boolean
  x402Support?: boolean
  supportedTrust?: readonly string[]
}

export type RegistrationManifest = RegistrationInput & { type: typeof REGISTRATION_TYPE }

export function requireAddress(value: unknown, label: string): Address {
  if (typeof value !== 'string' || !isAddress(value) || value.toLowerCase() === zeroAddress) {
    throw new TypeError(`${label} must be a nonzero EVM address`)
  }
  return getAddress(value)
}

export function agentRegistryReference(chainId: number, address: Address): string {
  if (!Number.isSafeInteger(chainId) || chainId < 1) throw new RangeError('Invalid EIP-155 chain ID')
  return `eip155:${chainId}:${requireAddress(address, 'Identity registry')}`
}

function object(value: unknown, label: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new TypeError(`${label} must be an object`)
  }
  return value as Record<string, unknown>
}

function text(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new TypeError(`${label} must be a nonempty string`)
  }
  return value
}

function items(value: unknown, label: string): unknown[] {
  if (!Array.isArray(value)) throw new TypeError(`${label} must be an array`)
  return Array.from(value)
}

function optionalBoolean(value: unknown, field: 'active' | 'x402Support') {
  if (value === undefined) return {}
  if (typeof value !== 'boolean') throw new TypeError(`${field} must be a boolean`)
  return { [field]: value }
}

function parseRegistration(value: unknown, invalidIdTokens: WeakSet<object>): Registration {
  const entry = object(value, 'Registration')
  if (invalidIdTokens.has(entry)) throw new RangeError('Registration agentId must use decimal integer JSON syntax')
  const { agentId, agentRegistry } = entry
  if (typeof agentId !== 'number' || !Number.isSafeInteger(agentId) || agentId < 0) {
    throw new RangeError('Registration agentId must be a nonnegative safe JSON integer')
  }
  const match = /^eip155:([1-9][0-9]*):(0x[0-9a-fA-F]{40})$/.exec(text(agentRegistry, 'Agent registry'))
  if (!match) throw new TypeError('Invalid ERC-8004 agent registry reference')
  return { agentId, agentRegistry: agentRegistryReference(Number(match[1]), requireAddress(match[2], 'Identity registry')) }
}

function parseDocument(json: string, invalidIdTokens: WeakSet<object>): unknown {
  return JSON.parse(json, function (this: object, key, value: unknown, context?: { source?: string }) {
    // Reject fractional tokens before Number rounding can turn them into agent IDs.
    if (key === 'agentId' && typeof value === 'number' && !/^(0|[1-9][0-9]*)$/.test(context?.source ?? '')) {
      invalidIdTokens.add(this)
    }
    return value
  })
}

export function parseRegistrationManifest(value: unknown): RegistrationManifest {
  const invalidIdTokens = new WeakSet<object>()
  const manifest = object(typeof value === 'string' ? parseDocument(value, invalidIdTokens) : value, 'Registration manifest')
  if (manifest.type !== REGISTRATION_TYPE) throw new TypeError('Unsupported ERC-8004 registration type')
  return {
    type: REGISTRATION_TYPE,
    name: text(manifest.name, 'Name'),
    description: text(manifest.description, 'Description'),
    image: text(manifest.image, 'Image'),
    services: items(manifest.services, 'Services').map(value => {
      const { name, endpoint, version, ...extension } = object(value, 'Service')
      return {
        ...extension,
        name: text(name, 'Service name'),
        endpoint: text(endpoint, 'Service endpoint'),
        ...(version === undefined ? {} : { version: text(version, 'Service version') }),
      }
    }),
    registrations: items(manifest.registrations, 'Registrations').map(entry => parseRegistration(entry, invalidIdTokens)),
    ...optionalBoolean(manifest.active, 'active'),
    ...optionalBoolean(manifest.x402Support, 'x402Support'),
    ...(manifest.supportedTrust === undefined ? {} : {
      supportedTrust: items(manifest.supportedTrust, 'Supported trust').map(value => text(value, 'Trust model')),
    }),
  }
}

export function createRegistrationManifest(input: RegistrationInput): RegistrationManifest {
  return parseRegistrationManifest({ ...input, type: REGISTRATION_TYPE })
}
