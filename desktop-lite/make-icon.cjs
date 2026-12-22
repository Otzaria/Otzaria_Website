// מצייר את icon.ico: ספר הזהב של אוצריא (assets/logo-master.png) עם העט ותג הסנכרון
// של עורך הספרים. הרצה משורש הריפו: node desktop-lite/make-icon.cjs
const fs = require('fs')
const zlib = require('zlib')
const path = require('path')
const { createCanvas, loadImage } = require('@napi-rs/canvas')

const SIZE = 1024
const canvas = createCanvas(SIZE, SIZE)
const ctx = canvas.getContext('2d')

function gradient(x0, y0, x1, y1, stops) {
  const fill = ctx.createLinearGradient(x0, y0, x1, y1)
  stops.forEach((color, i) => fill.addColorStop(i / (stops.length - 1), color))
  return fill
}
function shadow(on) {
  ctx.shadowColor = on ? 'rgba(30, 18, 6, 0.55)' : 'transparent'
  ctx.shadowBlur = on ? 30 : 0
  ctx.shadowOffsetY = on ? 14 : 0
}
function shape(fill, draw) {
  ctx.beginPath()
  draw()
  ctx.fillStyle = fill
  ctx.fill()
}
function polygon(fill, points) {
  shape(fill, () => {
    points.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)))
    ctx.closePath()
  })
}

// תיבה מלאה: בלי השקיפות שסביב הלוגו במקור
function visibleBounds(image) {
  const probe = createCanvas(image.width, image.height)
  const probeCtx = probe.getContext('2d')
  probeCtx.drawImage(image, 0, 0)
  const { data } = probeCtx.getImageData(0, 0, image.width, image.height)
  let left = image.width, top = image.height, right = 0, bottom = 0
  for (let y = 0; y < image.height; y++) {
    for (let x = 0; x < image.width; x++) {
      if (data[(y * image.width + x) * 4 + 3] < 24) continue
      left = Math.min(left, x); right = Math.max(right, x)
      top = Math.min(top, y); bottom = Math.max(bottom, y)
    }
  }
  return [left, top, right - left + 1, bottom - top + 1]
}

// PNG עם לוח של עד 256 צבעים: קטן פי כמה מ-32 ביט, וכך קובץ ההפעלה נשאר זעיר
function quantize(pixels) {
  let boxes = [pixels]
  const widest = box => {
    let best = { range: 0, channel: 0 }
    for (let c = 0; c < 4; c++) {
      let min = 255, max = 0
      for (const p of box) { min = Math.min(min, p[c]); max = Math.max(max, p[c]) }
      if (max - min > best.range) best = { range: max - min, channel: c }
    }
    return best
  }
  const measure = box => ({ box, ...widest(box) })
  boxes = [measure(pixels)]
  while (boxes.length < 256) {
    // מפצלים את הקבוצה שבה הפיזור כפול מספר הפיקסלים הגדול ביותר
    boxes.sort((a, b) => b.range * Math.sqrt(b.box.length) - a.range * Math.sqrt(a.box.length))
    const { box, range, channel } = boxes[0]
    if (!range) break
    box.sort((a, b) => a[channel] - b[channel])
    const middle = box.length >> 1
    boxes.splice(0, 1, measure(box.slice(0, middle)), measure(box.slice(middle)))
  }
  return boxes.map(({ box }) => [0, 1, 2, 3].map(c => Math.round(box.reduce((sum, p) => sum + p[c], 0) / box.length)))
}

function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type), data])
  const out = Buffer.alloc(body.length + 8)
  out.writeUInt32BE(data.length, 0)
  body.copy(out, 4)
  out.writeUInt32BE(zlib.crc32(body), body.length + 4)
  return out
}

function indexedPng(source) {
  const size = source.width
  const { data } = source.getContext('2d').getImageData(0, 0, size, size)
  const pixels = []
  for (let i = 0; i < data.length; i += 4) pixels.push(data[i + 3] ? [...data.subarray(i, i + 4)] : [0, 0, 0, 0])
  const palette = quantize([...pixels])
  const distance = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2 + (a[3] - b[3]) ** 2
  const rows = Buffer.alloc(size * (size + 1))
  pixels.forEach((p, i) => {
    let best = 0
    for (let k = 1; k < palette.length; k++) if (distance(p, palette[k]) < distance(p, palette[best])) best = k
    rows[Math.floor(i / size) * (size + 1) + 1 + (i % size)] = best
  })
  const header = Buffer.alloc(13)
  header.writeUInt32BE(size, 0)
  header.writeUInt32BE(size, 4)
  header.set([8, 3, 0, 0, 0], 8)
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
    chunk('PLTE', Buffer.from(palette.flatMap(c => c.slice(0, 3)))),
    chunk('tRNS', Buffer.from(palette.map(c => c[3]))),
    chunk('IDAT', zlib.deflateSync(rows, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

// קובץ ICO שמכיל תמונות PNG בכמה גדלים
function ico(source, sizes) {
  const images = sizes.map(size => {
    const small = createCanvas(size, size)
    const smallCtx = small.getContext('2d')
    smallCtx.imageSmoothingQuality = 'high'
    smallCtx.drawImage(source, 0, 0, size, size)
    return indexedPng(small)
  })
  const head = Buffer.alloc(6 + 16 * sizes.length)
  head.writeUInt16LE(1, 2)
  head.writeUInt16LE(sizes.length, 4)
  let offset = head.length
  sizes.forEach((size, i) => {
    const at = 6 + 16 * i
    head.set([size % 256, size % 256], at) // 256 נכתב כ-0
    head.writeUInt16LE(1, at + 4)
    head.writeUInt16LE(8, at + 6)
    head.writeUInt32LE(images[i].length, at + 8)
    head.writeUInt32LE(offset, at + 12)
    offset += images[i].length
  })
  return Buffer.concat([head, ...images])
}

async function main() {
  const logo = await loadImage(path.join(__dirname, '..', 'assets', 'logo-master.png'))

  // רקע חום כהה, כדי שהזהב והלבן של הלוגו יבלטו
  shape(gradient(64, 64, 960, 960, ['#6b4a2b', '#2e1d0e']), () => ctx.roundRect(32, 32, 960, 960, 214))
  ctx.clip() // הצללים והעט לא חורגים מהריבוע

  const [sx, sy, sw, sh] = visibleBounds(logo)
  const width = 840
  const height = width * sh / sw
  shadow(true)
  ctx.drawImage(logo, sx, sy, sw, sh, (SIZE - width) / 2, 96, width, height)

  // עט זהב בפינה השמאלית התחתונה, מצביע אל הספר
  ctx.save()
  ctx.translate(262, 772)
  ctx.rotate(Math.PI / 4)
  shape('#2e1d0e', () => ctx.roundRect(-78, -222, 156, 380, 50))
  polygon('#2e1d0e', [[-78, 130], [78, 130], [0, 262]])
  shadow(false)
  shape(gradient(-56, 0, 56, 0, ['#ffe7a3', '#d9a93f', '#9c6f1c']), () => ctx.rect(-56, -130, 112, 260))
  shape('#f4ead6', () => ctx.roundRect(-56, -200, 112, 70, [34, 34, 0, 0]))
  polygon('#f3d9a4', [[-56, 130], [56, 130], [0, 232]])
  polygon('#2e1d0e', [[-20, 195], [20, 195], [0, 232]])
  ctx.restore()

  // תג הסנכרון
  shadow(true)
  shape('#2e1d0e', () => ctx.arc(784, 784, 184, 0, Math.PI * 2))
  shadow(false)
  shape(gradient(640, 640, 928, 928, ['#ffe39a', '#c8922c']), () => ctx.arc(784, 784, 158, 0, Math.PI * 2))
  ctx.strokeStyle = '#2e1d0e'
  ctx.fillStyle = '#2e1d0e'
  ctx.lineWidth = 36
  ctx.lineCap = 'round'
  for (const turn of [0, Math.PI]) {
    ctx.save()
    ctx.translate(784, 784)
    ctx.rotate(turn)
    ctx.beginPath()
    ctx.arc(0, 0, 82, Math.PI * 1.08, Math.PI * 1.82)
    ctx.stroke()
    polygon('#2e1d0e', [[99, -88], [89, -14], [24, -53]])
    ctx.restore()
  }

  fs.writeFileSync(path.join(__dirname, 'icon.ico'), ico(canvas, [16, 32, 48, 256]))
}

main()
