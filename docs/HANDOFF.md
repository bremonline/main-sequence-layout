# Main Sequence Layout Builder: project brief (for the coding agent)

Goal: a static, GitHub Pages layout builder for the game Main Sequence (Early Access). Vanilla HTML/JS/canvas, no backend, no build step required. Layouts export/import as JSON and share via URL hash (Save/Load to localStorage was removed).

## Source of truth: data/*.json
- Every record has `source`, `source_version`, `confidence` (unverified | confirmed | confirmed (corrected) | confirmed (NEW)).
- Seed came from mainsequencewiki.com (DEMO build, Nov 2). Records verified against the live game carry `verified_source` (screenshot in screenshots/). The wiki has been wrong on ~1 in 4 checked recipes, so respect `confidence`.
- Do NOT overwrite confirmed records from the wiki. Data edits go through the data pipeline, not by hand-editing inferred values.

## Layout geometry (all confirmed by the player unless noted)
- Grid unit = one tile. A Station 1x1 is 16x16 tiles including a 1-tile wall ring (14x14 floor). Station 2x2 is 32x32 (30x30 floor). Formula: 16n total, 16n-2 floor. Station 2x1 is probably 32x16 (inferred, unverified).
- Edge layout of a 1x1: W | 4 floor | 6 opening | 4 floor | W. 2x2 edge: W|4|6|10|6|4|W. A 2x1 has openings only on its short sides.
- Opening tiles are usable like floor: machines AND belts can sit on them. Only wall tiles are unbuildable.
- Elevator 1x1 is a 16x16 room with six centered opening tiles on each of its
  four outer edges. Only those 24 edge tiles are buildable; the shaft interior
  is not. Geometry is user-confirmed (2026-12-01), in data/rooms.json.
- Docks and mining ports are separate 8x12 buildings that attach to an opening from outside, touching (not occupying) the opening tiles; they face into the station and are unbuildable.
- Mining Drones Mk1/Mk2 are implemented as external unbuildable rooms with the
  current dock's 16x16 reservation and north-side attachment (user-approved
  provisional geometry, 2026-12-01), with two centered ports at [7,8].
  The top-down illustration is estimated from the user's screenshot; Mk2 has a
  longer visible hull (14 vs 12 tiles), not a larger collision reservation.
  Records live in data/rooms.json with inferred confidence. Rates are unknown.
  Dock-style port handling is shared by rooms with a `ports` array.
- Spaceport is a 16x16 unbuildable dock-like room with an extra crane, a north
  station entrance and no belt ports. Spaceport Expansion is 16x16 and attaches
  to either dock end of a Spaceport or another expansion (chains must reach a
  Spaceport, `expansionsAnchored`), never to stations; orientation must match.
  Dimensions and attachment are user-confirmed (2026-12-02); artwork is estimated.
  The port-side dock spans the full 16-tile width. Expansions continue that dock
  for longer ships, not the ship platform; their 8x16 reservations stay unchanged.
  The ship illustration is unchanged, with clear space below the expansion dock.
  Expansion previews snap to side slots, inherit parent orientation, and moves
  use 8-tile increments. Connectivity rejects orphaned expansions.
- Machine footprints (tiles): Assembler 5x5, Reactor 6x6, Refinery 3x3, Container (small) 2x2, Large Container 4x4, Materials Research 3x3, Computational Research 3x3, Splitter Mk. 1-3 1x1, Belt Balancer Mk. 1-3 2x1 (Mk. 2/3 geometry assumed equal to Mk. 1), Enrichment Chamber 7x7. Others still null.
- Splitter Mk. 1 is 1x1 with one north-side input and three outputs; Belt Balancer Mk. 1 is 2x1 with two inputs and two outputs on opposite long sides. User-confirmed geometry/roles are in `data/machines.json`; rotation turns the ports.
- Underground Belt has two 1x1 ends aligned horizontally/vertically. Mk1's six intervening tiles and 60/min capacity are confirmed; Mk2/3's 120/180 per minute and six-tile spans are user-selected provisional assumptions (unverified). First click is inlet, second is outlet. Only endpoints reserve surface tiles; spans can cross under machines/belts. Tier data lives in `data/machines.json`; pairs save in version 3 `belts` as `kind: "underground"`, ordered `cells` (two coordinates, no direction overrides), and optional `tier` (omitted for Mk1). Flow jumps between ends, with rear inlet/forward outlet connections to machines, belts and distributors. Surface routes remain separate; no endpoint merging into the underground pair. R cannot turn one end; deleting either end removes the pair. Escape, tool changes or tier changes cancel an unfinished pair. Unknown supply is inferred only when downstream demand is within capacity.
- Materials Research retains the `research` slug for saved-layout compatibility. It and Computational Research have one centered input (south at zero rotation), confirmed by user. Power remains unknown. Their `fixed_recipe` data automatically consumes Hull Plate 6/min and Basic Circuits 6/min respectively, with no recipe assignment. Fixed recipes participate in flow, hover and recipe details.
- Ports are perimeter tiles INSIDE the footprint. Both container sizes have ports on every tile of every side (8/16 faces), sharing the same aggregation/distribution behavior. Refinery: middle tile of each side. Assembler: positions 2 and 4 of each side. Reactor: middle two tiles of each side (3 and 4). Enrichment Chamber: positions 2, 4 and 6 of each side (user, 2026-11-30); roles unknown.
- Machine corners are visually chamfered, but use the full square for collision. Container corners are barely cut because corner tiles are ports.
- UNKNOWN: input/output roles and rotation rules for other machines, belt width/crossing/corner rules, the belt hand-off tile from dock ports, other machine sizes and ports, Station variants 2x2 B/C.

## Suggested v1 scope
1. Draw a station (1x1 / 2x1 / 2x2) with wall, floor and opening tiles from data/modules.json.
2. Palette of machines from data/machines.json (only those with footprint_tiles), drag, rotate, collision, ports highlighted.
   Keep the left palette compact: descriptions and instructions are hover titles,
   while machine buttons show only names and footprints.
3. Per-recipe readout from data/recipes.json (rates/min, power in MW), and a power total.
4. Export/import JSON (Import JSON reuses the room-import dialog as an "Importing layout…" loading state until `restore` finishes), URL-hash share link.
   Export prompts for a filename (default `main-sequence-layout.json`), adds `.json`
   when missing, and cancels without downloading if dismissed.
   The Examples selector discovers JSON layouts in `examples/` from a local
   directory listing or the GitHub API on Pages; selecting one validates, loads
   and fits it. Listing errors appear in status and focusing the selector retries.
   Delete/Backspace deletes the selected object via the same action as the button,
   retaining room connectivity and active-edit safeguards. Editable fields and
   modified key combinations are excluded.
5. Provisional belt drawing is implemented (user-approved 2026-11-24): one-tile
   orthogonal drag or click-start/click-end routes, no overlaps/crossings, arrows
   default to drawing order; R turns only the tile under the cursor clockwise
   and per-tile direction overrides persist in layouts,
   single-tile belts are supported (click the same start/end tile),
   starting on an existing endpoint extends that route in either drawing mode;
   starting directly beyond a unique endpoint attaches the draft immediately, too,
   unless either endpoint is beside a machine or dock port. Finishing beside an
   endpoint also requires either open end to point toward the other and follows
   the same port priority; directly targeting an endpoint still
   joins or extends it. This keeps adjacent balancer lanes separate. Cancelled or
   invalid extensions preserve the original. Ending onto another route's interior
   creates a merge, represented by adjacent directed cells without overlapping the
   target tile. No crossings; branches remain individually selectable/deletable.
   Hovering a placed belt tile and pressing X removes only that tile, splitting
   the route if necessary and preserving all remaining tile directions. Active
   draws/moves and editable fields block the shortcut.
   Any belt tile beside an enabled port connects, including belts running parallel
   past it. Clicking a machine or dock port toggles it (green on, red off); disabled
   ports are saved as `disabledPorts` on the placement/room and never connect.
   Visual connections appear beside aligned machine ports. These rules are NOT
   confirmed game geometry; throughput and other machines' port roles remain unknown.
6. Assemblers, Refineries and Enrichment Chambers support per-placement recipe selection from
   data/recipes.json. Layout version 3 saves recipes and belts; versions 1/2 load.
7. New sessions load data/default-layout.json: Dock above Station 1x1 above
   Control Center, connected vertically, with no machines or belts.
   Shared URL layouts take priority. Clear empties the field; Reset re-fetches
   data/default-layout.json and restores it. Usable tiles are white.
8. Dock and Control Center bodies/entrances are unbuildable (including for belts).
   Dock ports stay highlighted. The dock has an estimated top-down illustration
   of its structure and ship, based on the user's reference image, inside its
   unchanged 16x16 placement reservation.
   Dock ports are white tiles with outward arrows. The Control Center is drawn
   as an estimated circular body with concentric rings and a projecting entrance
   based on the user's reference image; its 16x16 reservation is unchanged.
   The starter view and Fit layout button fit and center
   the layout with padding (capped at 100%, subject to the 10% minimum zoom).
   Buttons, keyboard shortcuts and Ctrl/Cmd-wheel zoom anchor the visible canvas
   center rather than its upper-left corner or the pointer.
9. Rendering uses high-contrast machine labels, compact Ref./C names, wrapped or
   truncated product names and full hover text, green/red (on/off) machine port markers, and continuous amber belts with dark direction chevrons.
   Layout geometry, recipes, and per-tile belt facings are unaffected.
   Labels, ports, arrows, ship and control circle are SVG over the canvas, with
   pointer events disabled so editing still reaches the canvas. Grid lines and
   background stars are deliberately faint.
   Belt endpoints connect full-width just short of adjacent machine port faces,
   including sideways turns at endpoint tiles. Fill and outline use continuous
   SVG track paths through elbows (not separate butt-ended connector segments).
   The outline stops 1 world pixel before the port; fill stops 3 pixels before it,
   leaving a dark end cap. SVG outlines are layered below all fills so junctions
   have no cap seam. Single-tile connections use the tile's facing axis.
   Machine text counter-scales zoom to keep a fixed screen font size; output
   rates from recipe data appear only when the complete product/rate text fits.
   Container corner ports have one marker for each exposed edge (eight total).
   Dock ports count as belt endpoints on their outward faces in all rotations.
   Belts remain outside the unbuildable dock tiles, with a dark end cap at its
   white port face.
10. Directed per-tile flow tracks assigned recipe output rates per item, adding
    rates downstream of merges. Serial output ports from the same recipe machine
    on one directed belt stream count production only once, at the upstream port,
    even across joined routes. Independent output streams remain ambiguous.
    Known machine inputs cap delivered flow per item
    to recipe demand, and accepted rates are shown along the supplying belt run.
    Splitters initially divide equally across connected outputs, then redistribute
    a branch's unused share to outputs with remaining demand; their input flow is
    capped at combined output demand. Balancers do not yet redistribute.
    Separate belts feeding the same machine item share that recipe demand.
    Explicit distributor outputs touching another enabled machine input connect
    directly, with terminal graph nodes for recipe inputs that have no belt tile.
    A terminal belt with incoming flow also feeds a unique perpendicular input;
    that port is not misclassified as a recipe output. Direct and belt inputs
    share demand accounting. Two Hull Plate assemblers require 30 Titanium Plates/min
    each: 60/min before their splitter and 30/min on its output belt.
    When supply is unknown (dock port, un-fed container), rates are backtracked
    from known downstream demand, summing through splitters (e.g. three 20/min
    refineries fed via two splitters: 20, 40, 60). Inferred tiles are colored
    like known flow (green when matching demand); hover marks them inferred.
    Colors compare accepted supply with demand, capped at the belt's tier capacity; otherwise
    use capacity. Grey below / green equal / red above; amber unknown. Belt tiers
    (Mk1 60, Mk2 120, Mk3 180/min, user-confirmed 2026-11-30) live in data/belts.json
    `tiers`. The unified Belts palette's selector sets the tier for new surface
    routes, underground pairs, splitters and Belt Balancers without switching the
    active tool. Existing machines are unchanged; a surface draft or extension
    keeps its tier, and changing tier cancels an unfinished underground pair.
    Underground palette names omit confidence badges; tooltips retain confidence.
    Surface belts save an optional `tier` (omitted for Mk1); ending on another
    tier's endpoint merges instead of joining, and the Selection panel changes a
    placed surface or underground belt's tier, checking the target tunnel span.
    Tiers draw 1/2/3 chevrons. Splitters and Belt
    Balancers carry `capacity_per_min` (60/120/180); splitters scale throughput
    down to it. Balancer flow is still not modeled. At 200% zoom and above, each belt arrow becomes the tile's
    total items/min (up to three significant digits; scientific notation for
    long values). Unknown totals show ?, never a misleading zero. Below 200%,
    arrows return. Hover details retain full per-item information.
    Unknown source rates, cycles and
    ambiguous output allocation propagate amber. Recipe confidence is unchanged.
    This is planning flow, not a production simulation: source recipes are not
    throttled by their own inputs. Junctions
    derive from adjacent endpoint arrows, so layout version 3 needs no new fields.
    Selection adds dashed highlighting rather than replacing rate colors.
    Hovering a belt tile shows total/per-item flow, target and provisional capacity.
    Unknown totals explicitly separate any known contributions.
    Splitter and Belt Balancer ports are directional (triangles point in for input, out for output).
    Splitters divide incoming per-item rates evenly among connected outputs,
    capped per branch at assigned input demand, then redistribute overflow to
    other outputs with remaining demand. If demand is 15/min and a belt supplies
    30/min, only 15/min is accepted. Unused outputs receive no share. The rule
    is user-confirmed in machine data. Balancer rate distribution is still unknown.
    Containers aggregate all incoming per-item rates, then divide equally among
    connected output belts (roles determined by arrows). Unknown inputs propagate;
    no-input containers and feedback cycles remain unknown. No inventory simulation.

## Workflow
The player sends in-game screenshots to a separate chat agent (Hermes) that updates data/*.json and pushes. Pull before working; never block on missing data: treat null as "unknown" and show it in the UI.
Splitters draw as full-tile squares (1px inset, no chamfer; visual only) with normal-size
ports; double-clicking a machine selects it (switching to Select) even over a port,
since the two clicks toggle the port back to its original state.
Rooms may carry an optional `name` (≤40 chars, whitespace-collapsed; blank removes it),
set by double-clicking a room in Select or room mode. It is drawn on the canvas after
room floors and before machines, so machines and SVG belts/labels cover the watermark.
The name dialog offers deletion for empty rooms and uses the same removal checks
as Delete selected. For elevators, those checks cover the entire shaft and the
dialog identifies a level with contents if removal is blocked.
In Select mode, drag a room by an unoccupied floor or wall tile to move it in
ROOM_STEP increments with its fully contained machines and belts. Press R during
the drag to rotate its preview clockwise; dropping commits both the move and
rotation. Rotation remaps contained object positions within the room. Machines
keep their facing except `research` and `computational-research`, which rotate
with the room to keep their input sides aligned. Belt tile directions stay fixed
while their positions rotate. Crossing surface belts split into contiguous runs
at the boundary, retaining tile directions and tiers. Crossing machines and
underground pairs block movement; all rooms must remain connected and every
resulting placement and belt must be valid. A cancelled or invalid drag leaves
the layout unchanged. R also rotates room placement previews and committed room
contents; ordinary machine facings and belt directions stay fixed, with the same
research-machine exception. The Control Center's north-side entrance follows its
room rotation; a moved/rotated preview commits only when it remains connected at
a matching station opening.
Room files: `roomTemplate` captures a room plus machines/belts wholly inside its
bounds, with coordinates relative to the room origin, as
`{format:"main-sequence-room", version:1, name, room:{size,rotation,name?,disabledPorts?}, placements, belts}`.
Files are `*.room.json`. `parseRoomTemplate` validates and checks contents fit at the
origin. Only Import room and Export room remain; both require a selected room.
Import replaces it in place with file geometry/contents, retaining the target ID.
Occupied targets require the room-import confirmation dialog; crossing items block
replacement. `roomImportPlan` validates the entire project through `validateProject`
before commit, including synchronized elevator changes and existing supported items.
Selection/layout snapshots prevent stale asynchronous imports. `#room-import-dialog`
stays open in a loading mode (actions hidden, Escape blocked) while the file is
read, planned and applied, yielding a paint via `nextPaint()` before slow work, then
closes with `replace` (success) or `failed`. Legacy browser-library
storage is no longer used and is left untouched.
The Level selector and Add above / Add below buttons sit above the canvas.
New projects start on Main (level ID 0). Add above appends above the maximum ID;
Add below prepends below the minimum, allowing negative levels. Each level has its
own rooms, placements and belts; globals refer to the active level, and
`projectLevels()` overlays the active arrays onto the stored levels. Switching
cancels active edits and clears selection but preserves the viewport. Power,
build cost and conveyor flow describe only the active level; elevators do not
transfer conveyor flow. Clear resets the entire project to one empty Main level.
Elevator placement creates a matching shaft at the same coordinates on every
level; new levels inherit all shafts. Clicking an empty Station 1×1 with the
Elevator tool replaces it in place. Each aligned position must be vacant or
contain an empty Station 1×1; even crossing belts or machines block conversion.
Replaced rooms keep their IDs and names. Moves/rotations carry each level's own
contents, and deletion removes every corresponding elevator. These operations
validate every level before committing. Room reachability may pass vertically
through matching elevator shafts; disconnected rooms on the same level are
rejected unless reachable via another level.
Multi-level persistence is `{version:4, activeLevel, levels:[{id,name,rooms,placements,belts}]}`.
Object IDs are unique project-wide. Restore validates all levels and aligned
elevator sets atomically. Level IDs are signed safe integers, distinct from positive
object IDs; level 0 is named Main. Main-only projects still serialize as
version 3; old versions 1-3 load into Main. Existing version 4 level IDs are retained.
Export and share include all
levels and preserve the selected level.
Station view (`setIsometric`/`drawIsometric`) is a read-only SVG overview in
`#iso-wrap`; it reads `projectLevels()` and never mutates layout state. Levels
stack in numeric level order, lowest first. Most rooms use their rectangular reservation; the Dock and
Control Center use their projected top-down silhouettes and deck details, including
room rotation. Mining Drones bays use rounded hulls and drone details shared with
the top-down drawing; Mk2 retains its longer hull from room data.
Station view shows rooms only (no machines or belts); elevator shafts span adjacent levels.
Spaceports and their expansions also use shaped slabs; the Spaceport's
ship and crane are shared between the top-down and isometric renderers.
Painter order is level by level, then by isometric depth within a level. Editing
keys are ignored while it is open; clicking a level switches to it in the editor.
The Build cost panel sums wiki `Build cost` tables for placed machines, surface
belt tiles (per tile, from each tier's `machine_slug`) and underground pairs (per
pair, via the tier's `build_cost_from`); costs and per-pair quantities are
unverified. Machines without costs are listed as unknown.
`index.html` versions the JavaScript and stylesheet URLs with query strings; bump
the corresponding token when changing either asset so browsers fetch the update.
