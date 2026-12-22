// Minimal, dependency-free ZIP reader/writer used to personalise an add-on download.
// It copies every untouched entry byte-for-byte (no recompression), and only rewrites the
// entries the caller changes. Nested archives (.mcpack inside .mcaddon) are handled
// by recursion. ZIP64, encrypted and split archives are refused (add-ons never need them).

import { crc32, deflateRawSync, inflateRawSync } from 'node:zlib'

type Entry = {
  name: string
  method: number
  flags: number
  time: number
  date: number
  crc: number
  csize: number
  usize: number
  external: number
  raw: Buffer // compressed bytes exactly as stored
}

const SIG_EOCD = 0x06054b50
const SIG_CEN = 0x02014b50
const SIG_LOC = 0x04034b50
const MAX_ENTRIES = 5000
const MAX_UNCOMPRESSED = 64 * 1024 * 1024
const MAX_DEPTH = 3

function readEntries(buf: Buffer): Entry[] {
  let eocd = -1
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i--) {
    if (buf.readUInt32LE(i) === SIG_EOCD) {
      eocd = i
      break
    }
  }
  if (eocd < 0) throw new Error('not a zip file')
  const count = buf.readUInt16LE(eocd + 10)
  const cdSize = buf.readUInt32LE(eocd + 12)
  const cdOffset = buf.readUInt32LE(eocd + 16)
  if (count === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) throw new Error('zip64 not supported')
  if (count > MAX_ENTRIES) throw new Error('too many entries')

  const entries: Entry[] = []
  let p = cdOffset
  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(p) !== SIG_CEN) throw new Error('bad central directory')
    const flags = buf.readUInt16LE(p + 8)
    const method = buf.readUInt16LE(p + 10)
    const time = buf.readUInt16LE(p + 12)
    const date = buf.readUInt16LE(p + 14)
    const crc = buf.readUInt32LE(p + 16)
    const csize = buf.readUInt32LE(p + 20)
    const usize = buf.readUInt32LE(p + 24)
    const nameLen = buf.readUInt16LE(p + 28)
    const extraLen = buf.readUInt16LE(p + 30)
    const commentLen = buf.readUInt16LE(p + 32)
    const external = buf.readUInt32LE(p + 38)
    const localOffset = buf.readUInt32LE(p + 42)
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen)
    if (flags & 1) throw new Error('encrypted zip not supported')
    if (csize === 0xffffffff || usize === 0xffffffff) throw new Error('zip64 not supported')
    if (name.includes('..') || name.startsWith('/') || name.includes('\\')) throw new Error('unsafe entry name')
    if (buf.readUInt32LE(localOffset) !== SIG_LOC) throw new Error('bad local header')
    const lNameLen = buf.readUInt16LE(localOffset + 26)
    const lExtraLen = buf.readUInt16LE(localOffset + 28)
    const dataStart = localOffset + 30 + lNameLen + lExtraLen
    if (dataStart + csize > buf.length) throw new Error('truncated entry')
    entries.push({ name, method, flags, time, date, crc, csize, usize, external, raw: buf.subarray(dataStart, dataStart + csize) })
    p += 46 + nameLen + extraLen + commentLen
  }
  return entries
}

function inflateEntry(e: Entry): Buffer {
  if (e.usize > MAX_UNCOMPRESSED) throw new Error('entry too large')
  if (e.method === 0) return Buffer.from(e.raw)
  if (e.method === 8) return inflateRawSync(e.raw, { maxOutputLength: MAX_UNCOMPRESSED })
  throw new Error(`unsupported compression method ${e.method}`)
}

function writeZip(entries: Entry[]): Buffer {
  const parts: Buffer[] = []
  const central: Buffer[] = []
  let offset = 0
  for (const e of entries) {
    const name = Buffer.from(e.name, 'utf8')
    const flags = (e.flags & ~0x0008) | 0x0800 // no data descriptor, names are utf8
    const local = Buffer.alloc(30)
    local.writeUInt32LE(SIG_LOC, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(flags, 6)
    local.writeUInt16LE(e.method, 8)
    local.writeUInt16LE(e.time, 10)
    local.writeUInt16LE(e.date, 12)
    local.writeUInt32LE(e.crc >>> 0, 14)
    local.writeUInt32LE(e.csize, 18)
    local.writeUInt32LE(e.usize, 22)
    local.writeUInt16LE(name.length, 26)
    local.writeUInt16LE(0, 28)
    parts.push(local, name, e.raw)

    const cen = Buffer.alloc(46)
    cen.writeUInt32LE(SIG_CEN, 0)
    cen.writeUInt16LE(0x031e, 4)
    cen.writeUInt16LE(20, 6)
    cen.writeUInt16LE(flags, 8)
    cen.writeUInt16LE(e.method, 10)
    cen.writeUInt16LE(e.time, 12)
    cen.writeUInt16LE(e.date, 14)
    cen.writeUInt32LE(e.crc >>> 0, 16)
    cen.writeUInt32LE(e.csize, 20)
    cen.writeUInt32LE(e.usize, 24)
    cen.writeUInt16LE(name.length, 28)
    cen.writeUInt32LE(e.external, 38)
    cen.writeUInt32LE(offset, 42)
    central.push(cen, name)
    offset += 30 + name.length + e.raw.length
  }
  const cd = Buffer.concat(central)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(SIG_EOCD, 0)
  end.writeUInt16LE(entries.length, 8)
  end.writeUInt16LE(entries.length, 10)
  end.writeUInt32LE(cd.length, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...parts, cd, end])
}

function replaceData(e: Entry, data: Buffer): Entry {
  const deflated = deflateRawSync(data, { level: 9 })
  const useDeflate = deflated.length < data.length
  return {
    ...e,
    method: useDeflate ? 8 : 0,
    flags: 0,
    crc: crc32(data) >>> 0,
    csize: useDeflate ? deflated.length : data.length,
    usize: data.length,
    raw: useDeflate ? deflated : data,
  }
}

const NESTED = /\.(mcpack|mcaddon|zip)$/i

/**
 * Returns a new zip where every file whose path matches `match` has been passed through `edit`.
 * `edit` returns the new content, or null to leave the file alone.
 * `hits` is the number of files that were changed (including inside nested archives).
 */
export function patchZip(
  input: Buffer,
  match: (path: string) => boolean,
  edit: (path: string, content: Buffer) => Buffer | null,
  depth = 0,
): { output: Buffer; hits: number } {
  if (depth > MAX_DEPTH) throw new Error('archive nested too deeply')
  const entries = readEntries(input)
  let hits = 0
  const next = entries.map((e) => {
    if (e.name.endsWith('/')) return e
    if (match(e.name)) {
      const out = edit(e.name, inflateEntry(e))
      if (out) {
        hits++
        return replaceData(e, out)
      }
      return e
    }
    if (NESTED.test(e.name)) {
      try {
        const inner = patchZip(inflateEntry(e), match, edit, depth + 1)
        if (inner.hits > 0) {
          hits += inner.hits
          return replaceData(e, inner.output)
        }
      } catch {
        // not a readable archive: leave it exactly as it is
      }
    }
    return e
  })
  return { output: hits > 0 ? writeZip(next) : input, hits }
}
