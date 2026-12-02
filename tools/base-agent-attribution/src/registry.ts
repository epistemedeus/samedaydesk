import { isAddressEqual, parseAbi, type Address, type Hex, type PublicClient } from 'viem'
import { base, baseSepolia } from 'viem/chains'
import { agentRegistryReference, parseRegistrationManifest, requireAddress } from './registration.js'

export const ERC8004_REGISTRY_VERSION = '2.0.0' as const

const profiles = Object.freeze({
  [base.id]: Object.freeze({
    chainId: base.id,
    version: ERC8004_REGISTRY_VERSION,
    identity: '0x8004A169FB4a3325136EB29fA0ceB6D2e539a432',
    reputation: '0x8004BAa17C55a88189AE136b182e5fdA19dE9b63',
  }),
  [baseSepolia.id]: Object.freeze({
    chainId: baseSepolia.id,
    version: ERC8004_REGISTRY_VERSION,
    identity: '0x8004A818BFB912233c491871b3d84c89A494BD9e',
    reputation: '0x8004B663056A597Dffe9eCcC1965A193B7388713',
  }),
} as const)

export type BaseRegistryChainId = keyof typeof profiles

export function getRegistryProfile(chainId: number) {
  if (chainId !== base.id && chainId !== baseSepolia.id) {
    throw new RangeError('ERC-8004 profile requires Base Mainnet (8453) or Base Sepolia (84532)')
  }
  return profiles[chainId]
}

const versionAbi = parseAbi(['function getVersion() view returns (string)'])
const linkAbi = parseAbi(['function getIdentityRegistry() view returns (address)'])
const identityAbi = parseAbi(['function tokenURI(uint256 agentId) view returns (string)'])
const reputationAbi = parseAbi([
  'function readFeedback(uint256 agentId, address clientAddress, uint64 feedbackIndex) view returns (int128 value, uint8 valueDecimals, string tag1, string tag2, bool isRevoked)',
])
const validationAbi = parseAbi([
  'function getValidationStatus(bytes32 requestHash) view returns (address validatorAddress, uint256 agentId, uint8 response, bytes32 responseHash, string tag, uint256 lastUpdate)',
])

type RegistryClient = Pick<PublicClient, 'chain' | 'getChainId' | 'readContract'>
type RegistryOptions = {
  chainId: BaseRegistryChainId
  validation?: { address: Address; version: typeof ERC8004_REGISTRY_VERSION }
}

function requireUint(value: bigint, bits: number, minimum: bigint, field: string) {
  if (typeof value !== 'bigint' || value < minimum || value >= (1n << BigInt(bits))) {
    throw new RangeError(`Invalid ${field}`)
  }
}

export function createRegistryReader(client: RegistryClient, options: RegistryOptions) {
  const profile = getRegistryProfile(options.chainId)
  const agentRegistry = agentRegistryReference(profile.chainId, profile.identity)
  const validation = options.validation && {
    address: requireAddress(options.validation.address, 'Validation registry'),
    version: options.validation.version,
  }
  if (validation && validation.version !== ERC8004_REGISTRY_VERSION) {
    throw new RangeError('Unsupported ERC-8004 Validation registry version')
  }
  if (client.chain && client.chain.id !== profile.chainId) {
    throw new RangeError(`Configured Viem chain differs from ERC-8004 chain ${profile.chainId}`)
  }

  async function verifyRegistry(address: Address, version: string, checkLink: boolean) {
    if (await client.getChainId() !== profile.chainId) {
      throw new RangeError(`RPC chain differs from ERC-8004 chain ${profile.chainId}`)
    }
    const actual = await client.readContract({ address, abi: versionAbi, functionName: 'getVersion' })
    if (actual !== version) throw new RangeError(`Unsupported ERC-8004 registry version ${actual}`)
    if (checkLink) {
      const linked = await client.readContract({ address, abi: linkAbi, functionName: 'getIdentityRegistry' })
      if (!isAddressEqual(linked, profile.identity)) throw new RangeError('Registry points to a different Identity registry')
    }
  }

  async function readIdentity(agentId: bigint) {
    requireUint(agentId, 256, 0n, 'ERC-8004 agent ID')
    await verifyRegistry(profile.identity, profile.version, false)
    const uri = await client.readContract({
      address: profile.identity, abi: identityAbi, functionName: 'tokenURI', args: [agentId],
    })
    if (!uri.trim()) throw new TypeError('Identity registry returned an empty agent URI')
    return { ...profile, agentId, agentRegistry, uri }
  }

  return {
    readIdentity,

    async readRegistration(agentId: bigint, loadDocument: (uri: string) => Promise<unknown>) {
      const identity = await readIdentity(agentId)
      const manifest = parseRegistrationManifest(await loadDocument(identity.uri))
      if (!manifest.registrations.some(entry => entry.agentRegistry === agentRegistry && BigInt(entry.agentId) === agentId)) {
        throw new RangeError('Registration manifest does not identify the requested onchain agent')
      }
      return { ...identity, manifest }
    },

    async readFeedback(agentId: bigint, reviewer: Address, index: bigint) {
      requireUint(agentId, 256, 0n, 'ERC-8004 agent ID')
      requireUint(index, 64, 1n, 'ERC-8004 feedback index')
      const clientAddress = requireAddress(reviewer, 'Feedback reviewer')
      await verifyRegistry(profile.reputation, profile.version, true)
      const [value, valueDecimals, tag1, tag2, isRevoked] = await client.readContract({
        address: profile.reputation, abi: reputationAbi, functionName: 'readFeedback', args: [agentId, clientAddress, index],
      })
      return { ...profile, agentId, clientAddress, index, value, valueDecimals, tag1, tag2, isRevoked }
    },

    async readValidation(agentId: bigint, requestHash: Hex) {
      requireUint(agentId, 256, 0n, 'ERC-8004 agent ID')
      if (typeof requestHash !== 'string' || !/^0x[0-9a-fA-F]{64}$/.test(requestHash)) {
        throw new TypeError('Validation request hash must be 32 hexadecimal bytes')
      }
      if (!validation) throw new RangeError('Supply a Validation registry address and version for this chain')
      await verifyRegistry(validation.address, validation.version, true)
      const [validator, registeredAgentId, response, responseHash, tag, lastUpdate] = await client.readContract({
        address: validation.address, abi: validationAbi, functionName: 'getValidationStatus', args: [requestHash],
      })
      if (registeredAgentId !== agentId) throw new RangeError('Validation request belongs to a different agent')
      const validatorAddress = requireAddress(validator, 'Validation request validator')
      return { ...profile, validation, agentId, requestHash, validatorAddress, response, responseHash, tag, lastUpdate }
    },
  }
}
