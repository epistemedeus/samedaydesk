import assert from 'node:assert/strict'
import test from 'node:test'
import { createPublicClient, custom, decodeFunctionData, encodeFunctionResult, parseAbi, zeroAddress } from 'viem'
import { base, baseSepolia } from 'viem/chains'
import {
  REGISTRATION_TYPE, agentRegistryReference, createRegistrationManifest, createRegistryReader,
  getRegistryProfile, parseRegistrationManifest,
} from '@samedaydesk/base-agent-attribution'

const profile = getRegistryProfile(84532)
const identity = profile.identity
const reputation = profile.reputation
const validation = '0x0000000000000000000000000000000000000001'
const reviewer = '0x0000000000000000000000000000000000000002'
const agentId = 19n
const requestHash = `0x${'ab'.repeat(32)}`
const responseHash = `0x${'cd'.repeat(32)}`
const uri = 'https://example.invalid/registration.json'
const registration = {
  agentId: Number(agentId), agentRegistry: agentRegistryReference(profile.chainId, identity),
}
const manifestInput = {
  name: 'Example agent', description: 'Example service for automated tests.', image: 'ipfs://example',
  services: [{ name: 'OASF', endpoint: 'ipfs://skills', version: '0.8', skills: ['example'] }, { name: 'email', endpoint: 'test@example.invalid' }],
  registrations: [registration], supportedTrust: ['reputation', 'crypto-economic'], x402Support: false,
}
const abi = parseAbi([
  'function getVersion() pure returns (string)',
  'function getIdentityRegistry() view returns (address)',
  'function tokenURI(uint256) view returns (string)',
  'function readFeedback(uint256,address,uint64) view returns (int128,uint8,string,string,bool)',
  'function getValidationStatus(bytes32) view returns (address,uint256,uint8,bytes32,string,uint256)',
])

function makeFixture({ chain = baseSepolia, actualChain = 84532, version = '2.0.0', linkedIdentity = identity,
  validationAgentId = agentId, validator = reviewer } = {}) {
  const calls = []
  const client = createPublicClient({
    chain,
    ccipRead: false,
    transport: custom({ async request({ method, params }) {
      calls.push({ method, params })
      if (method === 'eth_chainId') return `0x${actualChain.toString(16)}`
      assert.equal(method, 'eth_call')
      const { data, to } = params[0]
      const { functionName, args } = decodeFunctionData({ abi, data })
      switch (functionName) {
        case 'getVersion':
          assert.ok([identity, reputation, validation].some(address => address.toLowerCase() === to.toLowerCase()))
          return encodeFunctionResult({ abi, functionName, result: version })
        case 'getIdentityRegistry':
          assert.ok([reputation, validation].some(address => address.toLowerCase() === to.toLowerCase()))
          return encodeFunctionResult({ abi, functionName, result: linkedIdentity })
        case 'tokenURI':
          assert.equal(to.toLowerCase(), identity.toLowerCase())
          assert.deepEqual(args, [agentId])
          return encodeFunctionResult({ abi, functionName, result: uri })
        case 'readFeedback':
          assert.equal(to.toLowerCase(), reputation.toLowerCase())
          assert.deepEqual(args, [agentId, reviewer, 1n])
          return encodeFunctionResult({ abi, functionName, result: [-257n, 2, 'quality', '', true] })
        case 'getValidationStatus':
          assert.equal(to.toLowerCase(), validation.toLowerCase())
          assert.deepEqual(args, [requestHash])
          return encodeFunctionResult({ abi, functionName, result: [validator, validationAgentId, 0, responseHash, 'fixture', 200n] })
        default: assert.fail(`Unexpected function ${functionName}`)
      }
    } }, { retryCount: 0 }),
  })
  return { client, calls }
}

function configuredReader(client) {
  return createRegistryReader(client, { chainId: profile.chainId, validation: { address: validation, version: '2.0.0' } })
}

test('generates and reads a registration-v1 JSON document', () => {
  const manifest = createRegistrationManifest(manifestInput)
  assert.equal(manifest.type, REGISTRATION_TYPE)
  assert.deepEqual(parseRegistrationManifest(JSON.stringify(manifest)), manifest)
  assert.deepEqual(parseRegistrationManifest({ ...manifest, registrations: [{
    ...registration, agentRegistry: registration.agentRegistry.toLowerCase(),
  }] }), manifest)
  const extended = { ...manifest, services: [{ ...manifest.services[0], extension: { agentId: 1.5 } }] }
  assert.deepEqual(parseRegistrationManifest(JSON.stringify(extended)), extended)
  assert.deepEqual(createRegistrationManifest({ ...manifestInput, registrations: [] }).registrations, [])
})

test('refuses bad manifest versions, unsafe numbers, invalid references and malformed fields', () => {
  const manifest = createRegistrationManifest(manifestInput)
  for (const invalid of [
    { ...manifest, type: 'registration-v2' },
    { ...manifest, registrations: [{ ...registration, agentId: Number.MAX_SAFE_INTEGER + 1 }] },
    { ...manifest, registrations: [{ ...registration, agentRegistry: `eip155:084532:${identity}` }] },
    { ...manifest, registrations: [{ ...registration, agentRegistry: `eip155:84532:${zeroAddress}` }] },
    { ...manifest, services: Array(1) },
    { ...manifest, x402Support: 'false' },
  ]) assert.throws(() => parseRegistrationManifest(invalid))
  const json = JSON.stringify(manifest)
  assert.throws(() => parseRegistrationManifest(json.replace('"agentId":19', '"agentId":19.0000000000000001')), /integer JSON syntax/)
  assert.throws(() => parseRegistrationManifest('{'), SyntaxError)
})

test('resolves the Identity URI and binds the document to chain, registry and agent ID', async () => {
  const { client } = makeFixture()
  const reader = configuredReader(client)
  const manifest = createRegistrationManifest(manifestInput)
  const result = await reader.readRegistration(agentId, async requested => {
    assert.equal(requested, uri)
    return JSON.stringify(manifest)
  })
  assert.deepEqual(result, { ...profile, agentRegistry: registration.agentRegistry, agentId, uri, manifest })
  for (const wrong of [
    { ...registration, agentId: 20 },
    { ...registration, agentRegistry: agentRegistryReference(8453, identity) },
    { ...registration, agentRegistry: agentRegistryReference(84532, validation) },
  ]) {
    await assert.rejects(reader.readRegistration(agentId, async () => ({ ...manifest, registrations: [wrong] })), /requested onchain agent/)
  }
})

test('reads indexed signed feedback and a Validation response through read-only Viem actions', async () => {
  const { client, calls } = makeFixture()
  const reader = configuredReader(client)
  assert.deepEqual(await reader.readFeedback(agentId, reviewer, 1n), {
    ...profile, agentId, clientAddress: reviewer, index: 1n, value: -257n, valueDecimals: 2,
    tag1: 'quality', tag2: '', isRevoked: true,
  })
  assert.deepEqual(await reader.readValidation(agentId, requestHash), {
    ...profile, validation: { address: validation, version: '2.0.0' }, agentId, requestHash,
    validatorAddress: reviewer, response: 0, responseHash, tag: 'fixture', lastUpdate: 200n,
  })
  assert.deepEqual(calls.map(call => call.method), ['eth_chainId', 'eth_call', 'eth_call', 'eth_call', 'eth_chainId', 'eth_call', 'eth_call', 'eth_call'])
})

test('refuses wrong configured and actual chains before a contract read', async () => {
  assert.throws(() => getRegistryProfile(1), /Base/)
  assert.equal(getRegistryProfile(8453).identity, '0x8004A169FB4a3325136EB29fA0ceB6D2e539a432')
  const configuredWrong = makeFixture({ chain: base })
  assert.throws(() => configuredReader(configuredWrong.client), /Configured Viem chain/)
  assert.deepEqual(configuredWrong.calls, [])
  const wrongRpc = makeFixture({ actualChain: 8453 })
  await assert.rejects(configuredReader(wrongRpc.client).readIdentity(agentId), /RPC chain differs/)
  assert.deepEqual(wrongRpc.calls.map(call => call.method), ['eth_chainId'])
})

test('fails closed on registry version, linkage, wrong validation agent and missing validator', async () => {
  const outdated = makeFixture({ version: '1.0.0' })
  await assert.rejects(configuredReader(outdated.client).readIdentity(agentId), /version 1.0.0/)
  assert.equal(outdated.calls.length, 2)
  const unlinked = makeFixture({ linkedIdentity: validation })
  await assert.rejects(configuredReader(unlinked.client).readFeedback(agentId, reviewer, 1n), /different Identity/)
  await assert.rejects(configuredReader(unlinked.client).readValidation(agentId, requestHash), /different Identity/)
  const wrongAgent = makeFixture({ validationAgentId: 20n })
  await assert.rejects(configuredReader(wrongAgent.client).readValidation(agentId, requestHash), /different agent/)
  const noValidator = makeFixture({ validator: zeroAddress })
  await assert.rejects(configuredReader(noValidator.client).readValidation(agentId, requestHash), /validator must be a nonzero/)
})

test('refuses malformed reader arguments before any RPC and requires an explicit Validation profile', async () => {
  const { client, calls } = makeFixture()
  assert.throws(() => createRegistryReader(client, { chainId: 84532, validation: { address: validation, version: '1.0.0' } }), /version/)
  const reader = createRegistryReader(client, { chainId: 84532 })
  for (const invalidId of [-1n, 1n << 256n, 19]) await assert.rejects(reader.readIdentity(invalidId), /agent ID/)
  for (const invalidIndex of [0n, 1n << 64n]) await assert.rejects(reader.readFeedback(agentId, reviewer, invalidIndex), /feedback index/)
  await assert.rejects(reader.readFeedback(agentId, zeroAddress, 1n), /reviewer/)
  await assert.rejects(reader.readValidation(agentId, '0x12'), /32 hexadecimal bytes/)
  await assert.rejects(reader.readValidation(agentId, requestHash), /Supply a Validation registry/)
  assert.deepEqual(calls, [])
})
