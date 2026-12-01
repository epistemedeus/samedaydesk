import { Attribution } from 'ox/erc8021'
import { concatHex, hexToNumber, size, slice, type Hex } from 'viem'
import { base } from 'viem/chains'

export const BASE_BUILDER_CODE_PROFILE = Object.freeze({
  chainId: base.id,
  schemaId: 0,
  registry: '0x000000BC7E6457e610fe52Dcc0ca5b3ce59C8E80',
} as const)

const marker = Attribution.ercSuffix.slice(2)

function requireBase(chainId: number) {
  if (chainId !== BASE_BUILDER_CODE_PROFILE.chainId) {
    throw new RangeError('The Base Builder Code profile requires Base Mainnet (8453)')
  }
}

function requireBytes(data: Hex) {
  if (typeof data !== 'string' || !/^0x(?:[0-9a-fA-F]{2})*$/.test(data)) {
    throw new TypeError('Calldata must be 0x-prefixed whole hexadecimal bytes')
  }
}

function requireCodes(codes: readonly string[]) {
  if (!Array.isArray(codes) || codes.length === 0) throw new TypeError('Supply at least one Builder Code')
  for (const code of codes) {
    if (typeof code !== 'string' || code.length < 1 || code.length > 32 || /[^a-z0-9_]/.test(code)) {
      throw new TypeError('Builder Codes require 1 to 32 lowercase letters, digits, or underscores')
    }
  }
  if (codes.join(',').length > 255) throw new RangeError('Builder Codes exceed the 255-byte schema limit')
}

function hasMarker(data: Hex) {
  return data.toLowerCase().endsWith(marker)
}

export function encodeBuilderCodeSuffix(chainId: number, codes: readonly string[]): Hex {
  requireBase(chainId)
  requireCodes(codes)
  return Attribution.toDataSuffix({ codes })
}

export function appendBuilderCode(chainId: number, calldata: Hex, codes: readonly string[]): Hex {
  requireBase(chainId)
  requireBytes(calldata)
  if (hasMarker(calldata)) throw new TypeError('Calldata already ends in an ERC-8021 marker')
  return concatHex([calldata, encodeBuilderCodeSuffix(chainId, codes)])
}

export function decodeBuilderCode(chainId: number, calldata: Hex) {
  requireBase(chainId)
  requireBytes(calldata)
  if (!hasMarker(calldata)) return undefined

  const schemaOffset = size(calldata) - Attribution.ercSuffixSize - 1
  if (schemaOffset < 1) throw new TypeError('Truncated ERC-8021 suffix')
  const schemaId = hexToNumber(slice(calldata, schemaOffset, schemaOffset + 1))
  if (schemaId !== BASE_BUILDER_CODE_PROFILE.schemaId) {
    throw new RangeError(`Unsupported ERC-8021 schema ${schemaId}`)
  }
  const lengthOffset = schemaOffset - 1
  const codesLength = hexToNumber(slice(calldata, lengthOffset, schemaOffset))
  const suffixStart = lengthOffset - codesLength
  if (codesLength === 0 || suffixStart < 0) throw new TypeError('Invalid ERC-8021 codes length')

  const suffix = slice(calldata, suffixStart).toLowerCase() as Hex
  const decoded = Attribution.fromData(suffix)
  if (decoded?.id !== 0) throw new TypeError('Invalid ERC-8021 Builder Code suffix')
  requireCodes(decoded.codes)
  if (Attribution.toDataSuffix({ codes: decoded.codes }) !== suffix) {
    throw new TypeError('Invalid ERC-8021 Builder Code bytes')
  }
  const data = suffixStart === 0 ? '0x' : slice(calldata, 0, suffixStart)
  if (hasMarker(data)) throw new TypeError('Calldata contains repeated ERC-8021 suffixes')

  return { ...BASE_BUILDER_CODE_PROFILE, codes: decoded.codes, calldata: data }
}
