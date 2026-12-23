// What changed in the app, newest first, shown under Preferences > What’s new.
// Every pull request that people using the app will notice adds a line at the top, in plain words.
export const CHANGES: ReadonlyArray<{ date: string; items: readonly string[] }> = [
  {
    date: '2026-12-23',
    items: [
      'Build number and this list, under Preferences.',
      'The app is now called Klothdraft and has a new logo.',
      'Buttons with buttonholes, and zippers. They can be open or closed on the body.',
      'A smaller layout for computers, with a list of keyboard shortcuts. Tablets keep the larger buttons.',
      'Lines inside a piece that you can sew other pieces to, such as a pocket. Closed lines can be cut out as holes or sewn as waist darts.',
      'Layers of fabric rest on each other in 3D instead of passing through.',
      'Curve tool: tap points along a curve and the edge follows it.',
      'Seam allowance, darts, notches and grainlines, each switched on under Marks.',
      'Make pieces from the outlines in a PDF pattern.',
      'Curve points can be corner, free, smooth or symmetric.',
      'Three designs, each in light and dark, under Preferences.',
      'Open patterns are still there after a reload.',
      'Rotate and scale one or several pieces, also by typing the length an edge should have.',
      'Import Reference shows a PDF, picture or SVG behind the pieces, sized with a line of known length.',
      'Handles to move and turn pieces in 3D.',
      'Separate Pattern, Fit, Mannequin and Fabrics screens.',
      'The pen edits, one finger moves the view, and two fingers move and zoom.',
      'Add fabrics of your own.',
      'Optional snapping, and mirrored pieces that keep the same shape.',
    ],
  },
  {
    date: '2026-12-22',
    items: [
      'Sewn edges have matching colours in 2D and 3D, with lines that show which edges join. A seam can be reversed.',
      'Duplicate a piece.',
      'Turning the 3D view on a tablet no longer stops partway.',
    ],
  },
];
