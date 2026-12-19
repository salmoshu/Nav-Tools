// StarRTK-OG 2.0.10, Moving Base v1.0. The fixed row is from the 1.2 m turn simulation.
export const mbHeader =
  'gps_week sow_s solved fixed hold_active heading_valid pitch_valid rover_x_m rover_y_m rover_z_m base_x_m base_y_m base_z_m dx_m dy_m dz_m east_m north_m up_m length_m length_error_m time_difference_s peak_phase_residual_m heading_deg pitch_deg heading_std_deg pitch_std_deg Q ns ratio sde_m sdn_m sdu_m sden_m sdnu_m sdue_m'
const fixed =
  '2311 207417.400000067 1 1 1 1 1 -2181978.396924 4380806.412940 4076388.118449 -2181977.993841 4380807.244784 4076387.353217 -0.403083 -0.831844 0.765233 0.731671 0.949325 0.058834 1.200009 0.000009 0.000000000 0.00014610 37.62245246 2.81022963 0.48069134 0.82692565 1 9 999.900024 0.00806900 0.00752380 0.01728116 -0.00636468 -0.00309776 -0.00455551'
export function mbRow(overrides: Record<string, number | null> = {}, sep = ' ', count = 36) {
  const names = mbHeader.split(' ')
  return fixed
    .split(' ')
    .slice(0, count)
    .map((text, i) => {
      const v = overrides[names[i]]
      if (v === null) return sep === ',' ? '' : 'nan'
      return v ?? text
    })
    .join(sep)
}
export const mbSingle =
  '2311,207418.4,1,0,0,0,0,-2181978.143,4380806.530,4076388.212,,,,,,,,,,,,,,,,,,5,31,0.000000,,,,,,'
export const mbExample =
  [
    mbHeader.replaceAll(' ', ','),
    mbRow({ heading_deg: 359.8 }, ','),
    mbRow({ sow_s: 207417.9, heading_deg: 0.1, pitch_valid: 0 }, ','),
    mbSingle,
    mbRow(
      { sow_s: 207418.9, fixed: 0, hold_active: 0, heading_valid: 0, pitch_valid: 0, Q: 2 },
      ',',
    ),
  ].join('\n') + '\n'
