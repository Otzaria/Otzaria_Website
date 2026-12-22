// מצייר את icon.png: ספר הזהב של אוצריא (assets/logo-master.png) עם העט ותג הסנכרון
// של עורך הספרים. הרצה משורש הריפו: node desktop-lite/make-icon.cjs
const fs = require('fs')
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

  fs.writeFileSync(path.join(__dirname, 'icon.png'), canvas.toBuffer('image/png'))
}

main()
