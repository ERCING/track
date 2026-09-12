/**
 * 标记形状预览：与 Canvas 上的绘制规则保持一致（圆 / 方块 / 等边三角）。
 */
export default function ShapeSwatch({ shape = 'circle', color = '#cccccc', size = 14 }) {
  const pad = 1
  const stroke = 'rgba(0, 0, 0, 0.35)'
  const common = { fill: color, stroke, strokeWidth: 1 }

  let node
  if (shape === 'square') {
    node = <rect x={pad} y={pad} width={size - pad * 2} height={size - pad * 2} {...common} />
  } else if (shape === 'triangle') {
    node = (
      <polygon
        points={`${size / 2},${pad} ${size - pad},${size - pad} ${pad},${size - pad}`}
        {...common}
      />
    )
  } else {
    node = <circle cx={size / 2} cy={size / 2} r={size / 2 - pad} {...common} />
  }

  return (
    <svg className="shape-swatch" width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
      {node}
    </svg>
  )
}
