/**
 * 送信道具。调用 post 时创建贴图和网格，返回的函数只更新可见性、缩放和摆动角度。
 * 道具类型由收件箱的 jobs 和 news 决定，未读红点由独立的 unread 控制。
 */
import * as T from 'three'

// 用离屏画布绘制封蜡、报头和栏线，再转成纹理。画面只表达报告类型，真实内容留给阅读页。
function print(news: boolean) {
  const canvas = document.createElement('canvas')
  canvas.width = 640
  canvas.height = 400
  const ctx = canvas.getContext('2d')!
  const paper = ctx.createLinearGradient(0, 0, 70, 400)
  paper.addColorStop(0, news ? '#fffdf2' : '#fff2c6')
  paper.addColorStop(1, news ? '#e3dfce' : '#f1ab58')
  ctx.fillStyle = paper
  ctx.fillRect(0, 0, 640, 400)
  if (news) {
    ctx.fillStyle = '#223b40'
    ctx.fillRect(24, 16, 592, 12)
    ctx.font = '900 106px Georgia, serif'
    ctx.textAlign = 'center'
    ctx.fillText('DAILY', 320, 123)
    ctx.fillRect(26, 142, 588, 9)
    ctx.fillRect(26, 157, 588, 4)
    ctx.fillStyle = '#408279'
    ctx.fillRect(29, 180, 205, 130)
    ctx.fillStyle = '#ffe1a1'
    ctx.beginPath()
    ctx.arc(166, 220, 25, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = '#214144'
    ctx.beginPath()
    ctx.moveTo(29, 278)
    ctx.lineTo(96, 215)
    ctx.lineTo(168, 288)
    ctx.lineTo(234, 247)
    ctx.lineTo(234, 310)
    ctx.lineTo(29, 310)
    ctx.fill()
    for (let i = 0; i < 3; i++) {
      for (let j = i ? 0 : 6; j < 9; j++) {
        ctx.fillStyle = j === 0 ? '#24363a' : '#667373'
        ctx.fillRect(
          [29, 254, 444][i],
          180 + j * 23,
          (i ? 166 : 205) - (j % 4 === 3 ? 48 : 0),
          j === 0 ? 16 : 10,
        )
      }
    }
  } else {
    ctx.strokeStyle = '#b76535'
    ctx.lineWidth = 10
    ctx.beginPath()
    ctx.moveTo(0, 400)
    ctx.lineTo(320, 135)
    ctx.lineTo(640, 400)
    ctx.stroke()
    ctx.beginPath()
    ctx.moveTo(0, 0)
    ctx.lineTo(320, 241)
    ctx.lineTo(640, 0)
    ctx.fillStyle = '#fff1bd'
    ctx.fill()
    ctx.stroke()
    for (let i = 0; i < 16; i++) {
      ctx.fillStyle = i % 2 ? '#dd5a43' : '#457878'
      ctx.fillRect(10 + i * 40, 369, 25, 15)
    }
    for (const [size, paint] of [
      [91, '#9f3225'],
      [83, '#ea4738'],
      [69, '#c3312b'],
    ] as const) {
      ctx.beginPath()
      ctx.arc(320, 218, size, 0, Math.PI * 2)
      ctx.fillStyle = paint
      ctx.fill()
    }
    ctx.fillStyle = '#ffe9ad'
    for (const [x, y, r] of [
      [320, 237, 28],
      [282, 211, 12],
      [306, 187, 13],
      [336, 187, 13],
      [358, 211, 12],
    ]) {
      ctx.beginPath()
      ctx.arc(x, y, r, 0, Math.PI * 2)
      ctx.fill()
    }
  }
  ctx.strokeStyle = news ? '#626860' : '#ae5a25'
  ctx.lineWidth = 12
  ctx.strokeRect(0, 0, 640, 400)
  const map = new T.CanvasTexture(canvas)
  map.colorSpace = T.SRGBColorSpace
  return map
}

// 平面网格原点在中心。把上沿移到 y = 0，再让两角稍微后卷，就能绕咬住的上沿摆动。
function sheet(news: boolean) {
  const material = new T.MeshBasicMaterial({ map: print(news), side: T.DoubleSide })
  const geometry = new T.PlaneGeometry(1, 1, 32, 8)
  const p = geometry.attributes.position
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i),
      y = p.getY(i) - 0.5
    p.setXYZ(
      i,
      x * 1.28,
      y * 0.8 - 0.074 * x * x,
      -0.36 * x * x + 0.04 * Math.sin(y * 4) - y * 0.12,
    )
  }
  geometry.computeVertexNormals()
  const paper = new T.Mesh(geometry, material)
  if (news) {
    const pages = new T.Mesh(
      geometry,
      new T.MeshBasicMaterial({ color: '#c1bdab', side: T.DoubleSide }),
    )
    pages.position.set(0.022, -0.038, -0.027)
    pages.rotation.z = 0.041
    paper.add(pages)
  }
  return paper
}

export function post(head: T.Group, tag: T.Group, biteDepth: number) {
  // 把咬合点挂在头上、红点挂在吊牌上。继承各自父节点的变换，省去每帧手动同步世界坐标。
  const bite = new T.Group()
  bite.position.set(0, -0.36, biteDepth)
  head.add(bite)
  const envelope = sheet(false),
    newspaper = sheet(true)
  bite.add(envelope, newspaper)

  const dot = new T.Mesh(
    new T.SphereGeometry(0.082, 20, 14),
    new T.MeshBasicMaterial({ color: '#ff3b32' }),
  )
  const rim = new T.Mesh(
    new T.TorusGeometry(0.083, 0.017, 10, 24),
    new T.MeshBasicMaterial({ color: '#fff7da' }),
  )
  dot.position.set(0.101, 0.025, 0.09)
  dot.add(rim)
  tag.add(dot)
  return (kind: string, unread: boolean, t: number, amount: number, bounce: number) => {
    dot.visible = unread
    dot.scale.setScalar(1 + 0.09 * Math.sin(t * 4))
    bite.visible = amount > 0.04
    if (!bite.visible) return
    envelope.visible = kind === 'jobs'
    newspaper.visible = kind === 'news'
    bite.scale.setScalar(amount * (newspaper.visible ? 1.08 : 1))
    bite.rotation.z = (newspaper.visible ? -0.13 : 0.1) + 0.044 * Math.sin(t * 3)
    bite.rotation.x = -0.07 + 0.13 * bounce
  }
}
