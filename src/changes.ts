// What changed in the app, newest first, shown under Help > What’s new.
// Every pull request that people using the app will notice adds a line at the top, in plain words.
export const CHANGES: ReadonlyArray<{ date: string; items: readonly string[] }> = [
  {
    date: '2026-12-24',
    items: [
      'Sew a piece to itself, such as the two sides of a sleeve. Place on body has Left arm and Right arm, which put a sleeve around the arm.',
      'Pieces placed on the left or right of the body now have their right side out.',
      'Share link in the File menu: the link itself holds the pattern and opens it in a new tab.',
      'Working in the pattern pauses the simulation. Press Simulate to go on.',
      'Cutting mat and Tracing blue are calmer: greys with a hint of green or blue.',
      'Import Reference joins the pages of a tiled pattern. A dialog shows how they fit, where you can move pages, set their overlap and leave pages out.',
      'Set the size of a reference while importing it, as a percentage or as a width or height.',
    ],
  },
  {
    date: '2026-12-23',
    items: [
      'New layout: pattern and garment side by side, each with a fullscreen button. A side panel has Details, Fabrics and Mannequin.',
      'All actions are in the menus File, Edit, Piece, Garment, View and Help. Preferences are under Edit, and this list is under Help.',
      'Simulate starts and pauses the garment, and Reset puts the pieces back around the body. It is off when a pattern opens, and changing the pattern also resets it.',
      'Points of a piece only show while Edit points is on.',
      'Pieces can be renamed under Details.',
      'Undo also covers the body measurements.',
      'Build number and this list.',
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
