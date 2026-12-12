export const millimetersPerUnit = {
  mm: 1,
  cm: 10,
  in: 25.4,
} as const

export type PhysicalUnit = keyof typeof millimetersPerUnit

export function formatMillimeters(value: number, unit: PhysicalUnit) {
  return (value / millimetersPerUnit[unit]).toFixed(unit === 'mm' ? 2 : 3)
}

export type MeasurementUnit = 'px' | PhysicalUnit

export function formatPhotoMeasurement(
  value: number, unit: MeasurementUnit, mmPerPixel: number, area = false,
) {
  if (unit === 'px') return value.toFixed(1)
  if (!Number.isFinite(mmPerPixel) || mmPerPixel <= 0) return '—'
  const factor = mmPerPixel / millimetersPerUnit[unit]
  return (value * (area ? factor ** 2 : factor)).toFixed(unit === 'mm' ? 2 : 3)
}
