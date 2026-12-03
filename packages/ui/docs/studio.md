# Studio's views

Studio's own part of the viewer (studio-base, not Jake's text-to-cad): the FEA and CAM result
viewers, which the GLB renderer loads for a file `cad fea solve` or `cad cam plan` wrote, and CAD
mode's workspace over an engine document. [`viewer-ux.md`](viewer-ux.md), [`design-system.md`](design-system.md) and
[`cad-renderer.md`](cad-renderer.md) are the viewer's contract; this page is what Studio adds to it,
kept apart so Jake's pages merge as he writes them.

## In the GLB renderer

- **An FEA result** (the `result.glb` a study's solve writes, `cad <type> solve --out DIR`) is drawn by its
  own surface over the same shell (`glb/FeaSurface.jsx`, in the FEA viewer's chunk, `glb/feaView.jsx`, which a
  plain GLB never fetches): the same tools, Select picking the result's faces, with Study (and an assembly's
  Parts) in the view's panel, the colour bar and the study's markers on the model. Its layout is the viewer's
  own, the same for every result: the file carries no view. See [An FEA result](#an-fea-result).
- **A field result** (any other GLB whose meshes carry fields and the ramp they are coloured by, in the shape a
  solve writes them, as a converter of simulation results writes one) is a plain GLB with the FEA viewer's field
  half: see [A field result](#a-field-result).
- **A CAM result** (`<stem>.cam.glb`, `cad cam plan`): a GLB whose scene says
  `generator: "cad cam"` and carries the job in its extras (`cam`, schema 1) loads
  the CAM viewer, its own chunk (`glb/camView.jsx`; a plain GLB never fetches it), before
  it is framed; should the chunk fail, the file is refused as one that failed to load, never
  drawn as a plain GLB that would hide its verdict. Its tools are a GLB's,
  less Explode (its nodes are the part, the stock and the toolpaths). It adds **Job**, a
  file sidebar section (`glb/CamJobPanel.jsx`, id `job`): the verdict first, its errors
  in plain words, then each setup and its operations (word, tool, time), the tools, and
  **Show**, a row with an eye for each thing the file draws beyond its surfaces (Toolpaths,
  Rapids, Tool, Stock, Part; the renderer's one slice of the file's view, `cam`).
  A row isolates its paths (the rest dimmed) until it is chosen again, and is Quick Edit's
  chip (`camChips`) beside the picked nodes: the part the job names (`document`), its faces
  as a selector or the whole part, and its sentence as the reference's `summary`. The
  file's LINES (`_CAM_T`, `_CAM_OP`, which GLTFLoader lowercases) are redrawn as
  screen-space lines, one per operation and kind (`glb/cam/lines.js`): feed moves in the
  operation's colour, rapids thin and dashed. They and the riding tool hang
  from a group of their own in the model group, placed where the scene's root is and never
  inside the scene, so Preview's sibling, Select's picks and Clip's caps never meet them;
  Clip cuts the part and the stock, not the paths. The file's routines gain **Simulate**
  (and one per setup), played from the Animation section in the tools view, which draws the
  paths up to the moment and rides a tool along them (`glb/cam/playback.js`,
  `glb/cam/tool.js`), a readout at the view's foot. Preview shows the part as the view had
  it, without the paths, and has no CAM routine.
- **State.** An FEA result keeps one renderer slice, `fea` (the field, the deformation, the load, the markers' gate
  and the range typed for each field), against its fields and scale; a field result one, `field` (the field shown,
  its colour map and the range typed for each field), against its fields; a CAM result one, `cam` (the Show rows and
  the hidden operations). Any other GLB keeps none (`cad-renderer.md`, the `renderer` row).
- **Tools.** A CAM result's strip is a GLB's without Explode.

## In the view's chrome

- **Quick Edit** stands under the notices where there are any: the host's (the CAD app's file
  handler's corner: Full size and its update), then the view's own about its file (a STEP brought in
  with no part script: *Imported STEP, no history* and **Edit as a part**). Quick Edit steps down
  under them at every width, so neither covers the other.
- **The view's panel** of a CAM result has one tab, **Job**: see [CAM results](#cam-results).
- **CAD mode's left dock.** The FeatureManager and PMI share one panel head instead of a stack panel's
  heading (`DOCK_PANEL_HEAD_CLASS`): 28px, 8px in, the words as written, its glyphs ending 8px from the
  right edge. The tracked-caps headings inside PMI sit a level below it, and every heading and row of
  the dock starts on the same 8px edge. The tree takes up to 75% of the column; PMI stays open and
  scrolls in the rest.
- **PMI's untoleranced faces.** Between Notes and Annotations, where some face of a part holds no
  tolerance (`pmi_coverage`'s `uncovered`: no toleranced dimension, geometric tolerance or general
  tolerance is on it), PMI has one heading of its own, **Untoleranced faces**, its checkbox at the
  right end as a switchable section's is (`FileSheetSettingsSection`), and no rows. On, it lights
  those faces in the pick's colour, on every occurrence of their part
  (`xbf/pmi/studioUntolerancedFaces.jsx`, lit by `XbfRenderer.jsx`). Nothing else of coverage is
  listed: the count, the conflicts and the questions are the agent's, asked in the chat
  ([PMI](pmi.md)). Where every face holds a tolerance there is no switch.

## An FEA result

A GLB that `cad fea solve` wrote is a result: a linear static stress study of a part or a bonded
assembly, its mesh carrying every field (von Mises stress and the displacement), the true
displacement, the study it was solved for, the checks cadgen judged and the source face of every
triangle (`glb/feaResult.js`). The viewer reads the study once there (`result.study`), never the
file's raw echo. Its layout is the viewer's: a file says what was solved and judged, not how to show it.

The FEA viewer is a chunk of its own (`glb/feaView.jsx`: its surface, `glb/FeaSurface.jsx`, Study, the
colour bar, the markers, `feaResult.js` and `fea/`), which `GlbRenderer` loads with one `import()` only once
the scene carries a mesh `cad fea solve` wrote (`generator` in its extras). A plain GLB
never fetches it; a result whose chunk fails to load says so in the load's alert, never drawn as a plain GLB. Its words are in `glb/fea/`: per check kind one row of `checkKinds.js` (stress and
displacement), per field one of `fields.js`, Study's setup in `setup.js`, What you see's controls in `controls.js`.

- **Its tools, Parts and Study.** A result has every GLB's tools, Select picking its faces rather than its
  nodes, then Annotate, Measure, Probe (below) and Clip (which cuts it open in the field's colours; it has no X-ray). Study,
  and an assembly's Parts above it, are tabs of the view's panel (`glb/FeaStudyPanel.jsx`).
  - **Parts**, only for an assembly of six parts or more (`feaShowsParts`); under six, a face picked on
    the model names its part. One row per part, its material and "holds 1.5×" (or "yields"), the joints
    it is in under it ("↔ base", "bonded · 88 mm²"), the weakest part open.
  - **Study**, always in this order:
    - **The verdict** (`glb/FeaVerdict.jsx`, `feaVerdict`): a headline in the worst check's status tone
      ("Too weak", "Moves too much", "Fails 1 of 2 checks", "Passes all checks"), how much of this load
      the weakest check takes ("OK only to 0.8× this load", "OK up to 1.6× this load"), then each check,
      worst first, with a meter of how much of its limit it uses and its value against the limit. The
      checks are the file's (`extras.checks`); at a load of 0 it says **No load**.
    - **The setup**, as sentences under glyphs that match the markers: **Held at**, **Slides on** (a
      roller), **Pushed** (each load, its faces under it, shut) and **Made of**.
    - **What you see** (`feaControls` in `glb/fea/controls.js`, each row `glb/fea/controlRow.jsx`): a
      Field select (Stress, Displacement), a Deformation slider from 0 to four times the file's own
      exaggeration, opening at it, and a Load slider from 0.1× to 3× the solved load, opening at 1×;
      then the **Loads and fixtures** checkbox, on as the file opens, saying what it draws.
    - **Details**, shut: the mesh size and how it got there.

    A group shows only where the file records something for it. A file missing anything cadgen always
    writes (its fields, its `checks` or `study`, the safety factor, a check's numbers, status or margin), or
    with a check of a kind cadgen does not judge, does not read: the viewer says so in the load's alert over
    the model as the file colours it, and stands no default in for it.
- **Choosing.** A row of Study or Parts, a check in the verdict, or a face pressed under Select tints
  what it stands for (two thirds of the way to magenta, which no colour of the ramp is) and carries it
  into Quick Edit by the STEP the result was solved from, with what it is ("Fixed face 17", "Part
  'post'", "Tip sag fails: moves 0.62 mm, limit 0.5 mm (OK only to 0.8× this load)"). One face's chip
  has a card: what the study does to it and, in an assembly, its part.
- **A load other than the solved one** (the Load slider, k; the study is linear, so it scales exactly):
  the colour bar's range (unless one is typed), every check's value and the displacement drawn are k times the solved ones,
  every "holds" is divided by k, and the verdict can change its word.
- **A colour bar**, a card on the view's chrome glass as UniversalAGI's reservoir viewer draws one
  (`glb/FeaColourBar.jsx`, `glb/feaChrome.js`): upright under the view cube until its settings move it to the left
  (right of the panels), the top or the foot (flat, centred on Quick Edit's bar; `barPlace`). The card is **one size**
  whatever it reads (8.5rem wide upright; flat, as wide as Quick Edit's bar, `--cad-quick-edit-width`, 25rem without
  one): a field's name, its numbers and its range change nothing of its width or height. Its header is the field's name, as the dock names it, then a line (kept whether or not the
  field has either) with the part drawn (Magnitude, X), a dot and its units, muted, and at its right the settings' gear,
  always there; then the range it is drawn over between **two handles** (bars across the ramp, so the colour at each
  end shows), the ramp on the name's left edge and every number in one column beside it, ending on one edge: the two
  typed ends, between them the **values the colours pass**, evenly spaced along the scale drawn (one
  to each 36px upright, five at most; `valuePlaces`' `ticks`), muted, a mark at the ramp for each, and the bar's own
  ends, muted too. Flat, the name and its line, then the ramp with its numbers under it, each centred on its place,
  then the gear. Every number is one size. A field result's bar names the field with its **field menu**
  (`fields`, `onPick`): the name is a quiet button whose menu (the kit's dropdown menu) opens beside the card and
  lists the file's fields, a field of parts a row that opens to them, indented (the kit's inline submenu); a choice
  there is the dock's choice. The handles are each dragged along the bar or moved by its keys
  (a slider: the arrows by a hundredth of the bar, Page Up and Page Down by a tenth, Home and End), the two kept a
  hundredth apart. **Its ends are typed** too (the slider control's number field, `kit/inspector/SliderValueField.jsx`),
  each at its handle, spread round their middle where they would meet, the bar's own ends muted where they fit:
  Enter or leaving one applies it and the part recolours over the range at once, a value past an end taking that
  end's colour (`shownRange`, `recolorByField`'s `range`); Escape puts it back. The number typed is applied whole,
  however the end rounds it. An entry not applied says why beside the card, the bar as it was: no number, an empty
  end, a decimal comma ("Use a point for decimals"), another unit, or an end that would not leave the low end below
  the high one; the data's own range is each handle at its end of the bar. The gear opens the **settings**, the kit's
  settings card (`kit/view-settings/SettingsCard.jsx`, as Display's) titled Colour bar in a popover beside the card,
  its rows only where the bar can change them, its X and Escape shutting it, the keyboard back on the gear, and at its
  foot **Reset range**: the range the field opens over (off while that is the range). A stress result's settings are
  only where the bar stands and Reset; it opens on its own range (at the load shown); the range and the place are kept
  in the file's view.
  **Findings** stay in the file for the agent: the viewer raises no alert for them.
- **Loads and fixtures on the model** (`glb/feaMarkers.js`, one row of `MARKER_KINDS` per kind): arrows
  on each loaded face (one through the middle for a body load) labelled with the amount at the load shown,
  never on or inside the part (`glb/FeaLoadLabels.jsx`); grey cones into each fixed face, on a plate for a
  roller. They stand on the deformed shape, a faint ghost where the model hides them.
- **Its routine, the Load ramp** (`LOAD_RAMP` in `glb/feaView.jsx`, one of `useGlbAnimation`'s own clips),
  in the playbar under the model and Preview's: the load going on from none to the load chosen over two
  seconds. Preview frames once on the box the model is drawn in over the ramp (`glb/feaBounds.js`).
- **Probe**, beside Measure on the strip (`kit/tools/probe/`, handed the field shown by `probedField` in
  `glb/fieldResult.js`): with it in hand, the pointer resting on the model reads the field there, interpolated
  across the triangle under it from its corners' values by the point's barycentric weights (the platform's probe's
  reading), with its units and the point's X, Y and Z in the file's own coordinates and unit (as Measure reads
  them), beside the pointer in Measure's caption (level with the point, left of it at the view's right edge or where
  its right side would cover a pin's mark) and in words for a screen reader; the value in the colour bar's own number
  format. Its X, Y and Z are where the point is on the part as solved (`restPositions`), not where the drawn
  deformation moved it; its value is at the load shown.
  A press pins the place: a chip in Probe's row under the strip (Quick Edit's chip, as Measure lists its
  measurements, led by the pin's number as its mark draws it; its card the value and the place, as the caption says
  them) and a mark on the model with its number, the whole reading beside it while the pointer is on the mark or the
  chip, or the chip's card is open. A pin keeps its number until its X or Clear readings; after an X the keyboard is on
  the next chip and nothing opens by itself. It reads the field shown, whichever that is now. The row and the marks
  show while Probe is in hand and come back with it, nothing lit; one Escape closes an open chip card, the next puts
  Probe down. Pins go with the file.
  Readings, like measurements, never go to the agent.
- **Framing.** The camera frames a result right of the view's panel and of a colour bar on the left, and above
  what stands at the foot (a colour bar there, a field result's dock)
  (`runtime.framingInset`, `framingInset` in `glb/feaChrome.js`, `insetLeft` and `insetBottom` in
  `kit/camera/viewportCameraFit.js`); Preview frames in the whole width.
- **The choices are the file's view**: one renderer slice (`fea`: the field, the deformation, the load
  and the markers' gate), written against the result's fields and scale, so a re-solved result opens at
  its own defaults.

## A field result

A GLB whose meshes carry fields as a solve writes them (each a float attribute `_NAME`, and in the mesh extras
`fields`, each `attribute`, `name`, `units`, `min`, `max`, `attribute_scale` and `no_value` where a vertex holds none),
under a generator that is no solve's, is a field result
(`glb/fieldResult.js`, `isFieldResultMesh` in `glb/fea/generator.js`): a simulation result's surface and slices, one
mesh each, every mesh with every field. `shown` in its extras says what its colours were painted with. Reading the
fields, their values and recolouring by one are the FEA viewer's own, shared (`fieldResult.js`). It is shown as
UniversalAGI's platform shows a result:

- **The view** is a plain GLB's (`GlbRenderer.jsx`), its tools and its Model tab included, with the FEA viewer's chunk
  loaded for it (`glb/useFieldResult.jsx`). Its panel has no tab of its own: a file of one layer keeps the file's
  Model, its nodes; a simulation result (below) has Studio's docked column instead.
- **Layers**: a file of more than one layer (a surface and its slices, a mesh each) has **Scene**, the panel's one
  section (a simulation result's docked under its Runs) (`glb/FieldResultSection.jsx`), which lists them under the heading Layers, a tree row each (`FieldLayers`,
  the eye `glb/RowEye.jsx`): the layer's name, as the file's node tree names it, picks it; its eye hides it, in the
  view and in Preview's. The source file's own node is not a row.
- **Colour maps** (`glb/colourMaps.js`): the reservoir viewer's viridis, coolwarm, jet and seismic, each either way
  round. A field result opens in jet, recoloured from its values (the file's texture is only its first paint); a value
  below the range drawn takes the map's first colour, one above it its last. A saved view naming a map the viewer
  does not have opens in jet; one naming a reversed map the old way ("jet-r") opens it reversed.
- **The colour bar** is a stress result's (above), in the map chosen, with all its settings, a dropdown or a switch
  each: **Colour scheme** (each scheme's ramp as a swatch where an option's icon goes, the chosen one's on the closed
  dropdown), **Reverse colours**, then **Scale**, linear or log (log off, and why under the pointer, unless the range
  is above zero: `logScaleFits`, `alongRange`), **Surface** and **Position**. It is drawn once, over the view, or over
  Preview's while Preview is open, one playbar up while a routine plays. It is shown or hidden by **Colour bar**, a
  switch in the Display card after Show grid, there while a field is drawn (never for Geometry). A field opens over
  the platform's
  range, not its whole one: from the value 2% of its values lie below to the one 95% lie below (`openingRange`,
  `percentileRange`, the platform's `LOW_PERCENTILE` and `HIGH_PERCENTILE` and its 1024-bin histogram), so the handles
  stand inside the bar at rest and the part past them is in the map's end colours, as the bar is; Reset puts that
  range back.
- **The surface view**, the colour settings' **Surface** (`glb/fieldSurface.js`): Smooth, the default, each corner the
  area-weighted mean of the values about its place (welded by position, never across a crease past 60 degrees nor from
  one part to another); As computed, each corner the value the file stores. A file holding a value per point draws
  alike in both; one holding a value per triangle is flat facets As computed and smooth in Smooth.
- **The field dock** at the view's foot, just above Quick Edit's bar and centred on it (`glb/FieldDock.jsx`), as the
  reservoir viewer's dock offers its fields: one bar of chips, in the shape of Quick Edit's bar under it, Geometry (the part plain and lit, no bar) and each
  field the file holds, by the name the file gives it as it writes it, in the file's order. A vector is one
  capsule: its name and, opening beside it as it is chosen (the dock widens to them, never jumps), a hairline, then
  its Magnitude and each of its components (X, Y, Z), each over its own range, the one chosen a filled segment. A vector is one field whether the file holds it as one attribute (as many components as the
  attribute holds) or as an array to an axis: `<name>_x`, `_y` and `_z` (any case, ParaView's `_X` too), two at least,
  are the parts of `<name>`, whose magnitude is the array called `<name>`, else `<name>_magnitude`, else it has none
  (`readFieldResult`'s `parts`; a lone `_x` is a field of its own). A view saved naming one of those arrays opens on
  its field, that part chosen. While the pointer is elsewhere the dock dims and folds to what is chosen (a capsule
  whole, its parts beside its name and the chosen one filled: an X alone would read as a close button). Nothing on it is the viewer's own word for a field: what a result holds and what each
  is called is its writer's (`glb/fea/fields.js` keeps plain words only for the two fields `cad solve` writes).
- **Numbers** (`formatValue` in `fieldResult.js`): the platform's rule, as many decimals as tell the range's ends
  apart, from its span, with the real minus; the bar, a typed end and the probe all use it.
- **Probe** is a stress result's (above), on every mesh, reading the field chosen at the range the bar shows, in its
  format; a point beside a vertex without a value reads "no value". Geometry, no field, has no Probe.
- A vertex without a value is grey. The field and its part, the map, its reverse and scale, the surface view, where the
  bar stands, whether it is shown and each field's typed range (each part's its own) are the file's view (the `field`
  slice).
- **A simulation result's others** (`glb/cfdResults.js`, `glb/useCfdResults.js`, `glb/CfdResultsSection.jsx`). CADx
  writes a result as its picture, `<name>.cfd.glb`, and its numbers beside it, `<name>.cfd.json` (generator "CADx
  simulation result": what it measured, the conditions it was run at, its findings, the part it was run on). Such a
  result has no view's panel: Studio's docked column stands in for it, as CAD mode's design tree does
  (`kit/shell/studioWorkspace.jsx`'s `leftDock`, laid out by `cadLeftDock`), its head **Runs** (`leftDockName`) where
  CAD mode's says FeatureManager. Its tree is the runs (`CfdRuns`): every result in its folder, a row each, its
  conditions ("30 m/s · 4 deg"; its name where it has none), the open one marked current; under
  a heading per part where the folder holds results of more than one; in one order, by part, then by each condition's
  value in the order the file lists them, then by name (`compareCfdResults`). Docked under the tree, as CAD mode's PMI
  is, Scene where the file has layers, then **Results**, the open run's numbers (`CfdResultsSection`), built as PMI is:
  what it measured under the file's own word for its analysis (else Outputs), its **Conditions**, each a row of its
  name, muted, and its value at the right, and its **Notes** (its findings' words), wrapped; each only where the file
  lists any, and no Results for a run that lists none. A picture whose numbers are missing or are
  not a result's is no row; one whose numbers could not be read (the host or the connection failed the read) is a row by
  its name, read again with the folder's next listing. Every result's numbers are read, as the order and the parts are
  theirs; the MCP App page keeps its requests to its host within the host's limit (`apps/mcp/src/host/bridge.ts`'s
  `MAX_REQUESTS_IN_FLIGHT`), the rest waiting their turn. The folder is listed for as long as the result is open
  (`watchFolder` on the workspace's client: read as the files on screen are in the web viewer, told by the sync in the
  CAD app's views, `cad_sync`'s `watch.folder`), so a result written or removed there comes and goes on its own; only
  the small JSON files are read (`glb/besideJson.js`, the CAM plan's reader too), each once until it is written again,
  and a result's picture only once its row is pressed. A press (or Enter, the rows walked by the tree keys) marks its
  row at once and shows that result in the same view (`navigation.openFile(path, { replace: true })`), which takes it in
  place (the GLB renderer's `continues`: the file viewer keeps the view mounted, its dock and list as they are): the
  picture on screen stays, under the same camera, until the next one has loaded, then is swapped for it (the kit's small
  update status if that takes a moment); the field and its part, the colours, the scale, the surface view and where
  the bar stands stay, and so does a bar range the person set (dragged or typed) until Reset; a range never set, or
  one at the shown result's own (its data's, or the one it opened over, Reset's), is that result's, and the
  next one opens on its own. What was picked, measured, probed or drawn on the one before goes with
  it. A result that fails to load, opened fresh or pressed, says so in the view's alert, its dock still there
  (`panelOutlivesFailure`). Like Studio's, the dock is put away while the file first loads and in Preview, and a view
  too narrow for it hides it. Runs
  is drawn by the FEA viewer's chunk, which a result's file loads by its name: its rows come with the chunk, whatever
  arrives first of the chunk, the numbers and the picture (the CAD app inflates the chunk when it is first imported). A
  view that cannot open a file in place (a file handler with no host to point it) has no Runs.
- **Colours.** Every vertex carries its value as its texture coordinate and the part is drawn through the colour
  scheme's ramp texture (`rampTexture`, `drawField`), read at each pixel from the value there; the bar's ends are the
  texture's transform alone; on a log scale the coordinate is the value's logarithm. A field's colours are data (`userData.cadDataColors`, `userData.cadDataRamp`, core's
  `viewer/surfaceLook.js`), drawn unlit and not tone mapped, in every look and in Preview, so the colour on the part at
  a value is the bar's colour there.
- A file whose fields or `shown` do not read is the load's alert, never a plain GLB.

## CAM results

A GLB written by `cad cam plan` carries its job in the scene's extras (`cam`). The GLB
renderer loads the CAM viewer (`renderers/glb/camView.jsx`, a chunk of its own that a plain
GLB never fetches) and draws the toolpaths, the tool, the stock box and the part. The plan is
3-axis milling and drilling (FreeCAD plans it, cad cam checks it): each setup's tool comes from
+Z or -Z. Its strip is a GLB's (Select, Pencil, Shapes, Measure, Clip), with no Explode: the part,
the stock and the paths mean nothing pulled apart. What there is to read of the job is
**Job**, a tab of the [view's panel](viewer-ux.md#the-panel), there whatever tool
is in hand. The verdict is the status: Job has no findings card. Findings go to the agent,
through the GLB's extras and the CLI's JSON; the section shows only the errors, as rows under
the verdict.

- **Verdict.** First, in the theme's status tones: green "Ready to cut · 42 min · 3 tools",
  or red "2 to fix". Under it, what the job takes: its tool changes ("No tool changes",
  "1 tool change", "3 tool changes", counted from the operations in program order) and the
  controller its G-code is for
  ("grbl controller"); then, muted, whether G-code was written and how many warnings went to
  the agent; then each error in plain words, a row that chooses the operations it is about.
- **Setups and operations.** Each setup is a parent row (its name, how many operations, its
  time), its operations under it in the job's order: a swatch in the operation's own path
  colour, its plain word, its tool and its time. An operation row's eye floats over its right
  end as an assembly row's does, on hover and kept while it is on: **Hide** puts that
  operation's paths away (feed moves and rapids), **Reveal** brings them back. Any number can be
  hidden; hiding is not choosing.
- **Tools.** Under a muted **Tools** heading, each tool once, in the order the program first
  uses it: how the machine names it and what it is ("T1 6 mm flat"), then the spindle speed
  and feed its operations run it at ("12,000 rpm · 1,440 mm/min"), a range where they differ.
  Its hint adds the operations that use it.
- **Show.** Under a muted **Show** heading, a row for each thing the file draws beyond its
  surfaces, each only where the file has it, its words on hover and its eye as a layer's is
  (on hover, kept while it is put away): **Toolpaths** (each operation in its own colour),
  **Rapids** (moves between cuts, dashed), **Tool** (the tool on the path while Simulate
  plays), **Stock** (the see-through block the part is cut from; put away by default) and
  **Part**. These were Display's gates; Display is a mode and the grid, and a file's own
  drawing is its section's. The rows and the hidden operations are the file's view (the
  renderer's `cam` slice), kept with it as the camera and Display are.
- **Safety.** At the section's foot, always shown in small muted type, the sentence every
  result carries (`cam.safety`): what the plan is not, and what to check before cutting.
- **Choosing.** Every setup, operation, tool and error row is a choice: a press chooses it, a
  second press, Escape or its chip's X lets go. The choice isolates its operations (the rest
  of the paths dimmed, not hidden) and is Quick Edit's chip beside any picked nodes, named for
  its row ("Pocket", "Top setup", "T1 6 mm flat"), a face's glyph where it names faces (in
  the operation's colour, for an operation), else the part's; its card the row's sentence, the
  part and how many faces. What Quick Edit carries is the part the job was planned from, the
  faces the operations name (the whole part where they name none), and the row's sentence. A
  setup chooses its operations, a tool every operation that runs it, an error the operations
  it is about. A plain pick of a node lets go of the choice, as it does of a measurement.

**Simulate.** A result's routines are the file's, played from the playbar under the model:
**Simulate** plays the whole program, and a job with more than one setup adds **Simulate
<setup>** for each, showing that setup's paths alone. The program plays at one pace for every
routine, the whole job in at most 30 seconds; the paths are drawn up to the moment and the tool
rides them, standing along its setup's axis. With reduced motion (the system's `prefers-reduced-motion` or
the host's `reducedMotion`) nothing sweeps: a routine steps one operation a second, each drawn
whole with the tool at its end. While one plays, a small readout sits at the view's bottom
centre (above Quick Edit's sheet on a phone): the operation under way, the program's time over
its whole ("1:32 / 3:38") and how fast it plays ("12× speed", "Real time", or "One operation a
second"). It takes no pointer and is not read out as it changes. There is no Time row in Job:
the Animation section is the one way to move through the program. As every routine, Simulate
is one motion: playing it puts Clip back, and Clip set lets go of it. Preview draws the part
as the tools view had it, its stock as shown, with none of the job's drawing and no CAM
routine: the paths are the tools view's alone.
