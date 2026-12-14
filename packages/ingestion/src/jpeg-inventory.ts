type Component = { readonly table: number; readonly bands: number[] }

function quantizers(body: Buffer, tables: Set<number>) {
  if (!body.length || body.length % 65 !== 0) return false
  for (let i = 0; i < body.length; i += 65) {
    const id = body.readUInt8(i)
    if (id > 3 || body.subarray(i + 1, i + 65).includes(0)) return false
    tables.add(id)
  }
  return true
}

function huffman(body: Buffer, tables: Set<number>) {
  if (!body.length) return false
  let i = 0
  while (i < body.length) {
    if (body.length - i < 17) return false
    const id = body.readUInt8(i++)
    if (id & 0xec) return false
    let symbols = 0
    let slots = 1
    for (let depth = 0; depth < 16; depth++) {
      const n = body.readUInt8(i++)
      slots = slots * 2 - n
      if (slots <= 0) return false
      symbols += n
    }
    if (!symbols || symbols > 256 || i + symbols > body.length) return false
    const values = body.subarray(i, i + symbols)
    if (values.some((value) => (id < 16 ? value > 11 : (value & 15) > 10))) return false
    tables.add(id)
    i += symbols
  }
  return true
}

function scanEnd(bytes: Buffer, start: number, interval: number) {
  let data = false
  let restart = 0
  for (let i = start; i < bytes.length; i++) {
    if (bytes[i] !== 255) {
      data = true
      continue
    }
    const marker = i
    while (bytes[i] === 255) i++
    const code = bytes[i]
    if (code === undefined) return -1
    if (code === 0 && i === marker + 1) data = true
    else if (code >= 208 && code <= 215) {
      if (!interval || !data || code !== 208 + (restart++ % 8)) return -1
      data = false
    } else return data ? marker : -1
  }
  return -1
}

export function jpegInventory(input: Uint8Array) {
  if (input.length > 1_048_576) return "over-limit"
  if (input[0] !== 255 || input[1] !== 216) return "unsupported"
  const bytes = Buffer.from(input)
  const components = new Map<number, Component>()
  const quant = new Set<number>()
  const codes = new Set<number>()
  let dimensions: { width: number; height: number } | undefined
  let progressive = false
  let interval = 0
  let offset = 2
  for (let markers = 0; markers < 256; markers++) {
    if (bytes[offset] !== 255) return "unsupported"
    while (bytes[offset] === 255) offset++
    const code = bytes[offset++]
    if (code === 217) {
      if (!dimensions || offset !== bytes.length) return "unsupported"
      for (const { bands } of components.values()) if (bands.includes(-1)) return "unsupported"
      return dimensions
    }
    if (code === undefined || offset + 2 > bytes.length) return "unsupported"
    const length = bytes.readUInt16BE(offset)
    if (length < 2 || offset + length > bytes.length) return "unsupported"
    const body = bytes.subarray(offset + 2, offset + length)
    offset += length
    if ((code >= 224 && code <= 239) || code === 254) continue
    if (code === 219 && quantizers(body, quant)) continue
    if (code === 196 && huffman(body, codes)) continue
    if (code === 221 && body.length === 2) {
      interval = body.readUInt16BE(0)
      continue
    }
    if (code === 192 || code === 194) {
      if (dimensions || body[0] !== 8 || body.length < 6) return "unsupported"
      const height = body.readUInt16BE(1)
      const width = body.readUInt16BE(3)
      const count = body.readUInt8(5)
      if (!width || !height || ![1, 3].includes(count) || body.length !== 6 + count * 3)
        return "unsupported"
      if (width > 4096 || height > 4096 || width * height > 4_194_304) return "over-limit"
      progressive = code === 194
      dimensions = { width, height }
      let blocks = 0
      for (let i = 6; i < body.length; i += 3) {
        const id = body.readUInt8(i)
        const sampling = body.readUInt8(i + 1)
        const x = sampling >> 4
        const y = sampling & 15
        const table = body.readUInt8(i + 2)
        blocks += x * y
        if (!x || !y || x > 4 || y > 4 || blocks > 10 || table > 3 || components.has(id))
          return "unsupported"
        components.set(id, { table, bands: Array<number>(64).fill(-1) })
      }
      continue
    }
    if (code !== 218 || !dimensions) return "unsupported"
    const count = body[0]
    if (!count || count > components.size || body.length !== 4 + count * 2) return "unsupported"
    const low = body.readUInt8(body.length - 3)
    const high = body.readUInt8(body.length - 2)
    const shift = body.readUInt8(body.length - 1)
    const previous = shift >> 4
    const next = shift & 15
    if (progressive) {
      if (low > high || high > 63 || (low ? count !== 1 : high !== 0)) return "unsupported"
      if (previous > 13 || next > 13 || (previous && previous !== next + 1)) return "unsupported"
    } else if (low || high !== 63 || shift) return "unsupported"
    for (let i = 1; i <= count * 2; i += 2) {
      const component = components.get(body.readUInt8(i))
      if (!component || !quant.has(component.table)) return "unsupported"
      const selector = body.readUInt8(i + 1)
      const dc = selector >> 4
      const ac = selector & 15
      if (dc > 3 || ac > 3 || (!progressive && (dc > 1 || ac > 1))) return "unsupported"
      if (low || previous ? dc !== 0 : !codes.has(dc)) return "unsupported"
      if (high ? !codes.has(ac + 16) : ac !== 0) return "unsupported"
      if (low && component.bands[0] === -1) return "unsupported"
      for (let k = low; k <= high; k++) {
        if (component.bands[k] !== (previous || -1)) return "unsupported"
        component.bands[k] = next
      }
    }
    offset = scanEnd(bytes, offset, interval)
    if (offset < 0) return "unsupported"
  }
  return "over-limit"
}
