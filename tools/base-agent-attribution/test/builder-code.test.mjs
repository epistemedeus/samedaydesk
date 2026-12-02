import assert from 'node:assert/strict'
import test from 'node:test'
import { concatHex, encodeFunctionData, parseAbi } from 'viem'
import {
  BASE_BUILDER_CODE_PROFILE, appendBuilderCode, decodeBuilderCode, encodeBuilderCodeSuffix,
} from '@samedaydesk/base-agent-attribution'

const chainId = 8453
const marker = '80218021802180218021802180218021'
const fixture = `0x626173656170700700${marker}`

test('matches the official Base schema 0 example and decodes a standalone suffix', () => {
  assert.equal(encodeBuilderCodeSuffix(chainId, ['baseapp']), fixture)
  assert.deepEqual(decodeBuilderCode(chainId, fixture), {
    ...BASE_BUILDER_CODE_PROFILE, calldata: '0x', codes: ['baseapp'],
  })
})

test('round trips ABI-encoded calldata and multiple codes without changing calldata bytes', () => {
  const calldata = encodeFunctionData({ abi: parseAbi(['function sample(uint256)']), functionName: 'sample', args: [19n] })
  const mixedCase = `0x${calldata.slice(2).toUpperCase()}`
  const tagged = appendBuilderCode(chainId, mixedCase, ['bc_b7k3p9da', 'morpho'])
  assert.deepEqual(decodeBuilderCode(chainId, tagged), {
    ...BASE_BUILDER_CODE_PROFILE, calldata: mixedCase, codes: ['bc_b7k3p9da', 'morpho'],
  })
  assert.equal(decodeBuilderCode(chainId, calldata), undefined)
  assert.equal(decodeBuilderCode(chainId, `0x${marker}abcd`), undefined)
  assert.deepEqual(decodeBuilderCode(chainId, tagged.toUpperCase().replace(/^0X/, '0x')).codes, ['bc_b7k3p9da', 'morpho'])
})

test('enforces the one-byte limit and refuses invalid code lists', () => {
  const codesAtLimit = [...Array(7).fill('a'.repeat(32)), 'b'.repeat(24)]
  assert.deepEqual(decodeBuilderCode(chainId, encodeBuilderCodeSuffix(chainId, codesAtLimit)).codes, codesAtLimit)
  for (const codes of [[], [''], ['a'.repeat(33)], ['contains,comma'], ['é'], ['abc\0'], [' x'], ['x\n'], ['A'], ['a-b'], Array(1)]) {
    assert.throws(() => encodeBuilderCodeSuffix(chainId, codes), TypeError)
  }
  assert.throws(() => encodeBuilderCodeSuffix(chainId, [...codesAtLimit, 'b']), /255-byte/)
})

test('refuses an existing marker before appending and repeated suffixes when decoding', () => {
  for (const data of [fixture, `0x${marker}`, `0xff${marker}`]) {
    assert.throws(() => appendBuilderCode(chainId, data, ['other']), /already ends/)
  }
  assert.throws(() => decodeBuilderCode(chainId, concatHex([fixture, fixture])), /repeated/)
})

test('refuses malformed and unsupported ERC-8021 suffixes', () => {
  for (const data of ['0x1', '0xxyz0', 'ff', null]) {
    assert.throws(() => decodeBuilderCode(chainId, data), /hexadecimal/)
    assert.throws(() => appendBuilderCode(chainId, data, ['baseapp']), /hexadecimal/)
  }
  for (const data of [
    `0x${marker}`, `0x00${marker}`, `0x0000${marker}`, `0x610200${marker}`,
    `0xff0100${marker}`, `0x61000100${marker}`,
    `0x612c2c620400${marker}`, `0x610102${marker}`,
  ]) {
    assert.throws(() => decodeBuilderCode(chainId, data), /ERC-8021|Builder Codes/)
  }
})

test('refuses an unsupported chain even when bytes could be decoded', () => {
  for (const wrongChain of [1, 84532, '8453']) {
    assert.throws(() => encodeBuilderCodeSuffix(wrongChain, ['baseapp']), /Base Mainnet/)
    assert.throws(() => appendBuilderCode(wrongChain, '0x12', ['baseapp']), /Base Mainnet/)
    assert.throws(() => decodeBuilderCode(wrongChain, fixture), /Base Mainnet/)
  }
})
