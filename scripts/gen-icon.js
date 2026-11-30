// Generates resources/icon.png (1024x1024) without any image dependencies.
// macOS builds need at least 512x512; all measurements below are designed on a
// 256 grid and scaled by K.
// Simple viewfinder-style icon: gradient rounded square + corner brackets + lens ring.
const zlib = require('zlib')
const fs = require('fs')
const path = require('path')

function crc32(buf) {
  let table = crc32.table
  if (!table) {
    table = crc32.table = new Int32Array(256)
    for (let n = 0; n < 256; n++) {
      let c = n
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
      table[n] = c
    }
  }
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) c = table[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function chunk(type, data) {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length)
  const typeBuf = Buffer.from(type, 'ascii')
  const crcBuf = Buffer.alloc(4)
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])))
  return Buffer.concat([len, typeBuf, data, crcBuf])
}

function encodePNG(width, height, rgba) {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 6 // color type RGBA
  const raw = Buffer.alloc((width * 4 + 1) * height)
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0 // filter: none
    rgba.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4)
  }
  const idat = zlib.deflateSync(raw, { level: 9 })
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))])
}

const S = 1024
const K = S / 256 // scale from the 256px design grid
const rgba = Buffer.alloc(S * S * 4)

function setPx(x, y, r, g, b, a) {
  if (x < 0 || y < 0 || x >= S || y >= S) return
  const i = (y * S + x) * 4
  // simple "source over" blend
  const na = a / 255
  const oa = rgba[i + 3] / 255
  const outA = na + oa * (1 - na)
  if (outA <= 0) return
  rgba[i] = Math.round((r * na + rgba[i] * oa * (1 - na)) / outA)
  rgba[i + 1] = Math.round((g * na + rgba[i + 1] * oa * (1 - na)) / outA)
  rgba[i + 2] = Math.round((b * na + rgba[i + 2] * oa * (1 - na)) / outA)
  rgba[i + 3] = Math.round(outA * 255)
}

const CORNER = 52 * K
function insideRoundedSquare(x, y, margin) {
  const lo = margin
  const hi = S - 1 - margin
  const r = CORNER - margin > 0 ? CORNER - margin : 0
  if (x < lo || x > hi || y < lo || y > hi) return false
  const cx = x < lo + r ? lo + r : x > hi - r ? hi - r : x
  const cy = y < lo + r ? lo + r : y > hi - r ? hi - r : y
  const dx = x - cx
  const dy = y - cy
  return dx * dx + dy * dy <= r * r
}

// background gradient (indigo -> violet, diagonal)
for (let y = 0; y < S; y++) {
  for (let x = 0; x < S; x++) {
    if (!insideRoundedSquare(x, y, 8 * K)) continue
    const t = (x + y) / (2 * S)
    const r = Math.round(0x63 + (0x8b - 0x63) * t)
    const g = Math.round(0x66 + (0x5c - 0x66) * t)
    const b = Math.round(0xf1 + (0xf6 - 0xf1) * t)
    setPx(x, y, r, g, b, 255)
  }
}

// viewfinder corner brackets
const B = 14 * K // thickness
const L = 58 * K // arm length
const M = 42 * K // inset from edge
function bracket(px, py, dirX, dirY) {
  for (let i = 0; i < L; i++) {
    for (let w = 0; w < B; w++) {
      setPx(px + dirX * i, py + dirY * w, 255, 255, 255, 235)
      setPx(px + dirX * w, py + dirY * i, 255, 255, 255, 235)
    }
  }
}
bracket(M, M, 1, 1)
bracket(S - 1 - M, M, -1, 1)
bracket(M, S - 1 - M, 1, -1)
bracket(S - 1 - M, S - 1 - M, -1, -1)

// lens ring + center dot
const C = (S - 1) / 2
for (let y = 0; y < S; y++) {
  for (let x = 0; x < S; x++) {
    const d = Math.sqrt((x - C) * (x - C) + (y - C) * (y - C))
    if (d >= 34 * K && d <= 46 * K) setPx(x, y, 255, 255, 255, 240)
    if (d <= 18 * K) setPx(x, y, 255, 255, 255, 240)
  }
}

const outDir = path.join(__dirname, '..', 'resources')
fs.mkdirSync(outDir, { recursive: true })
fs.writeFileSync(path.join(outDir, 'icon.png'), encodePNG(S, S, rgba))
console.log('resources/icon.png generated')
