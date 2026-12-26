// Colours of the "Tight and loose areas" view, for the 3D view and its legend.
// From loose, through a close fit in the middle, to tight. What counts as loose and tight is in gather_smooth_normals (physics.wgsl).

export const FIT_COLORS = ['#1746d1', '#86b0f7', '#f5f4f0', '#f7876a', '#c70f2b'] as const;

/** The colours as vec4s for the shader. */
export function fitColorUniforms(colors: readonly string[] = FIT_COLORS): number[] {
  return colors.flatMap((hex) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255).concat(1));
}
