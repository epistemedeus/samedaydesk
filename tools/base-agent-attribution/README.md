# Base agent attribution SDK

Prepare and inspect ERC-8021 Builder Code calldata locally. Generate ERC-8004 registration JSON and inspect an agent's Identity, Reputation and Validation records through a caller-provided Viem public client.

Run the standalone package from `tools/base-agent-attribution` on Node.js 22 or later. Install its pinned dependencies with `npm ci --ignore-scripts --workspaces=false`, then run `npm test`. The package's ESM and TypeScript declaration exports are emitted into `dist/` by `npm run build`.

## Builder Codes

```ts
import { base } from 'viem/chains'
import { appendBuilderCode, decodeBuilderCode } from '@samedaydesk/base-agent-attribution'

const calldata = appendBuilderCode(base.id, '0x12345678', ['baseapp'])
const attribution = decodeBuilderCode(base.id, calldata)
// attribution contains the original calldata, codes, chain ID, schema ID and registry.
```

Supply codes issued for your integration. The Base Mainnet profile uses chain `8453`, the Base registry `0x000000BC7E6457e610fe52Dcc0ca5b3ce59C8E80` and ERC-8021 schema `0`. Each code is 1 to 32 lowercase ASCII letters, digits or underscores. The comma-separated list fits into 255 bytes. `encodeBuilderCodeSuffix` returns only the suffix when a caller needs that value separately.

Unmarked calldata decodes to `undefined`. A complete trailing marker triggers strict parsing. Appending rejects any existing trailing marker, including unsupported schemas or malformed payloads. Use one attribution path per calldata value. Builder Codes are attribution metadata. Confirm the destination contract accepts trailing calldata before using the resulting bytes in your integration. [ERC-8021 draft](https://github.com/ethereum/ERCs/pull/1209) · [Base Builder Codes guide](https://docs.base.org/specifications/builder-codes/overview) · [Base code format](https://github.com/base/builder-codes#valid-code-format)

## ERC-8004 registration and registry reads

```ts
import { createPublicClient, http } from 'viem'
import { baseSepolia } from 'viem/chains'
import {
  agentRegistryReference,
  createRegistrationManifest,
  createRegistryReader,
  getRegistryProfile,
} from '@samedaydesk/base-agent-attribution'

const { chainId, identity } = getRegistryProfile(baseSepolia.id)
const exampleAgentId = 19
const manifest = createRegistrationManifest({
  name: 'Example agent',
  description: 'Returns a sample response.',
  image: 'https://example.invalid/agent.png',
  services: [{ name: 'web', endpoint: 'https://example.invalid' }],
  registrations: [{ agentId: exampleAgentId, agentRegistry: agentRegistryReference(chainId, identity) }],
})
const json = JSON.stringify(manifest, null, 2)

const client = createPublicClient({ chain: baseSepolia, transport: http(), ccipRead: false })
const reader = createRegistryReader(client, { chainId })
// For an existing agent, call reader.readIdentity(agentId) with its bigint token ID.
```

`createRegistrationManifest` produces `registration-v1` JSON fields and accepts an empty registrations list during authoring. Supply actual references and optional availability and trust declarations when preparing a file. `parseRegistrationManifest` accepts JSON text or an already parsed object and validates the supported fields. Registration IDs use safe JSON integers. The registry reader uses `bigint` for onchain IDs.

- `readIdentity(agentId)` returns the token URI and the chain-scoped identity reference. `readRegistration(agentId, loadDocument)` also resolves the manifest using your loader and checks that the document lists the exact chain, Identity registry and agent ID. The caller owns URI policy, response limits and retrieval. Return JSON text to preserve validation of the original numeric tokens. Treat resolved metadata as agent-supplied content.
- `readFeedback(agentId, reviewerAddress, feedbackIndex)` returns one reviewer record, including the signed value, decimal scale, tags and revocation. Indices start at one. The SDK reads one record at a time so callers can select the reviewer and bound the work. [Upstream summary call gas limit report](https://github.com/erc-8004/erc-8004-contracts/issues/103)
- `readValidation(agentId, requestHash)` requires an explicit `validation: { address, version: '2.0.0' }` option for a registry you have identified on the selected chain. It reads the draft contract's status fields and checks the agent ID. The status tuple can contain a response of zero for a pending request or a submitted response. Treat it as raw data.

The Base Mainnet and Base Sepolia presets use the Identity and Reputation addresses in the reference deployment list and require contract version `2.0.0`. The reader verifies the RPC chain and contract version before contract data reads, and checks that Reputation and Validation link to the configured Identity registry. Supply a trusted RPC endpoint for your application. The reference deployment list gives Identity and Reputation for Base. [ERC-8004 registration and read interfaces](https://eips.ethereum.org/EIPS/eip-8004) · [Registry deployments and reference contracts](https://github.com/erc-8004/erc-8004-contracts) · [Viem readContract](https://viem.sh/docs/contract/readContract)

The tests use local calldata vectors and Viem's custom transport with fixture responses. The package exposes local data preparation and read-only contract calls. [Base integration example](https://github.com/base/skills/blob/master/skills/build-on-base/references/builder-codes/overview.md) · [Pinned Ox codec implementation](https://github.com/wevm/ox/blob/ox%400.14.33/src/erc8021/Attribution.ts)
