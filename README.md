# Main Sequence Layout Data
Community layout-builder data for Main Sequence (EA). Text-only, captured from in-game screenshots.
Files: data/{items,machines,modules,research,recipes,rooms}.json. Seeded from mainsequencewiki.com (DEMO build 26097974, Nov 2) - all records confidence=unverified; wiki has NO footprint/port/grid data, those come from screenshots.
Each record: game_version, source (screenshot name), confidence (confirmed|inferred).
Better Recipes mod must be OFF when capturing.

## Run locally

The app is static and needs a local HTTP server (opening `index.html` directly can block browser data loading).

```sh
python3 -m http.server 4173
```

Then open <http://127.0.0.1:4173/>. Keep the server running while editing and refresh the browser.

## Building a layout

New sessions start with the pattern in `data/default-layout.json`: a Dock above
a Station 1×1 above a Control Center, with matching entrances facing the station
and no machines or belts. Shared layout links override this default. **Clear** empties
the field; **Reset** (beside it) restores the three starter rooms.
Usable floor and opening tiles are white; walls remain dark. The initial view
automatically fits the three-room pattern with padding. **Fit layout** fits the
current layout (up to 100%) and centers it, including wide factories. Manual zoom
ranges from 10% to 250%.

New layouts start on **Main** (level 0). Use the **Level** dropdown at the upper-left
of the canvas to switch levels. **Add above** adds above the highest level;
**Add below** adds below the lowest. Levels below Main are negative (-1, -2, etc.).
Rooms, machines, belts, power and build-cost
readouts belong to the selected level; switching cancels unfinished draws/moves.
Exporting and sharing include every level. **Clear** clears the entire
project, returning to one empty Main level.

The **Elevator 1×1** is a 16×16-tile room with a centered six-tile opening on
each side. Only the six outermost tiles at each opening are buildable; the shaft
interior is not. Placing an elevator creates a matching shaft on every level,
including levels added later. Moving, rotating or deleting one affects the
whole shaft, and is rejected if any level would overlap, lose supported items or
break room connectivity. Rooms may connect through elevators on another level.
Elevators connect room layouts, not conveyor flow between levels. To replace a
room, select **Elevator 1×1** and click an empty **Station 1×1**. Matching empty
Station 1×1 rooms on other levels are replaced too, keeping their names. An
occupied room or a different room type in the shaft's path blocks the whole
replacement.

**Station view** shows every level stacked in a read-only isometric overview
(lowest level at the bottom) so a multi-level build can be seen as one structure.
Most rooms are drawn as floor slabs; the Dock, Control Center and Mining Drones
bays keep their distinct silhouettes and deck details, including Mk2's longer
mining hull. Rooms are shown without their machines or belts, and elevator
shafts appear as green columns between floors. **Turn view**
rotates by 90°, **Floor spacing** pulls the levels apart, and **Fade other
levels** highlights the level chosen in the Level dropdown. Click a level (or
its label) to edit it; Escape or **Station view** returns without switching.

Choose a station room and click the star field to place it. Rooms snap to a 16-tile
grid; after the first room, each must touch another at matching openings without
overlapping. The field is scrollable and has a fixed 128×96-tile boundary.
The 2×1 room dimensions and short-edge opening layout are inferred.
The Dock and Control Center are also provisional 1×1 room layouts: both use a
six-tile entrance facing north by default. The Dock has an estimated top-down
illustration of the dock and its ship, based on the supplied reference image, and two
white port tiles with arrows pointing out toward the station. The Control Center has an estimated
top-down circular body with concentric rings and a projecting entrance, based on
the supplied reference image.
Both buildings and their entrances are unbuildable: machines and belts
cannot be placed on them. Dock ports remain highlighted; the 16×16 placement
reservation and room connections are unchanged.

Choose a machine and click usable floor or opening tiles to place it. Drag a
placed machine to move it; the preview turns red where it cannot be dropped.
Use **Select / move** to drag a room by an open floor or wall tile. It snaps to the
room grid and carries its fully contained machines and belts, including their
settings. Press **R** while dragging to rotate the room clockwise before dropping;
contained objects move to the rotated positions. Machines keep their facing,
except Materials Research and Computational Research rotate with the room to
keep their input ports aligned. Belt tiles keep their directions and tiers.
Surface belts crossing the room boundary split there; a move or rotation is
rejected if it would disconnect the station, overlap, or leave items on invalid
tiles. Machines and underground pairs that cross the boundary must be moved or
removed first. Escape cancels a drag without changing the layout.
Select a room or machine to rotate or delete it. A room cannot be deleted if it
supports a machine or disconnects the layout.
Use the **− / +** controls, **Ctrl/Cmd + mouse wheel**, or keyboard **− / +** to
zoom the field around the center of the visible canvas, including wheel zoom.
Clicking the selected room or machine again clears the selection.
Click an active palette button again, or press **Escape**, to leave placement mode
and clear the selection. **R** (or **Rotate selected**) rotates room placement
previews; while dragging a selected room, it rotates the preview before drop.
Rotating a selected room also moves its contents to matching rotated positions.
Machine facings stay as-is except the research machines, which rotate with the
room to keep their input ports aligned. Belt tile directions are preserved.
Machines rotate clockwise, and belt machine rotation turns its input and output
sides with it. Room rotations are rejected if they overlap, disconnect rooms,
or invalidate machine placements. Room orientation is saved with the layout;
older layouts default to zero rotation. This also applies to the Control Center:
its north-side entrance rotates with the room, and a move only commits when that
entrance still connects to a matching station opening.
Machine corners are visual only: collision uses the full rectangular footprint.
Materials Research (the existing `research` layout slug) and Computational Research
are both 3×3 with one centered input on the south side at zero rotation.
Rotating a machine rotates its port; power remains unknown. Materials Research
consumes only Hull Plates at 6/min; Computational Research consumes Basic Circuits
at 6/min. These fixed inputs apply automatically, including to older saved research
placements, and participate in belt demand and inferred rates.
Large Container is 4×4 with ports at every tile on every side (16 port faces);
it uses the same flow aggregation and output sharing as the 2×2 Container.
The left palette shows names and footprints; hover items and section headings for
instructions, port details, and fixed consumption rates.
Machine names use high-contrast labels; compact footprints use **Ref.** (Refinery)
and **C** (Container). Product names wrap or truncate rather than being squeezed.
Hover a machine for its full name, assigned recipe, output rates and confidence,
or select it for full recipe details. Ports are green markers when on and red when
off — click any machine or dock port to toggle it (splitters draw as full-tile squares to leave
more room to click between ports; double-click a machine to select it even over a port); belts use continuous rate-colored tracks with dark direction chevrons. Labels,
ports, arrows, the dock illustration and Control Center circle use a non-interactive SVG
overlay so they remain sharp at any zoom. Canvas retains the room/machine bodies,
faint grid and sparse background stars. These
are visual changes only and do not rearrange layout objects or alter recipes.
Machine text stays at a fixed screen font size during zoom, revealing full names
and more product text as footprints grow. Machine ports sit just inside the body
edge; container corner tiles have one marker per exposed side (eight faces for
Container, sixteen for Large Container).
**Mining Drones Mk1/Mk2** are external, unbuildable bays with two centered belt
ports, attached and rotated like docks. Their top-down hulls are based on the
reference screenshot; Mk2 has a longer visible body. Both currently use the dock's
16×16 placement reservation provisionally, not a confirmed in-game footprint.
Mining output rates remain unknown.

**Spaceport** is a dock-sized, unbuildable room with a ship and an extra crane,
but no belt ports. **Spaceport Expansion** is an unbuildable 16×16 module that
snaps to either dock end of a Spaceport or of another expansion, so expansions can
be chained (each follows the Spaceport's orientation).
The port-side dock spans the full 16-tile width; expansions extend that dock
alongside longer ships, leaving the ship illustration and surrounding area clear.
Expansions cannot attach to station rooms, and every chain must lead back to a
Spaceport: neither the Spaceport nor a middle expansion can be removed while
expansions further out depend on it.

Double-click a room (with **Select / move** or a room tool active) to name it, for
sketching the station at a high level before placing machines. The name is drawn
as a light grey watermark beneath belts and machines, saved with the layout as an
optional room `name` (up to 40 characters); leave it blank to remove it.
The same dialog offers **Delete room** for empty rooms. An elevator must be
empty on every level, and the dialog explains when removing a room would
disconnect the layout.
**Room files**: **Import room** and **Export room** are enabled only while a room
is selected. **Export room** downloads that room as a `.room.json`
file, including its type, rotation, name, dock port states and every
machine (recipes, port states) and belt (tier, directions) lying entirely inside it;
anything crossing the room edge is left out and reported.
**Import room** replaces the selected room at its current origin with the file's
room type, orientation and contents. Empty rooms are replaced immediately;
occupied rooms require confirmation before their contents are removed. Cancel
leaves the layout unchanged. Move or remove boundary-crossing items first.
The replacement must fit without overlapping other rooms or breaking connections.
Elevator changes apply to the shaft across levels and cannot strand other levels'
machines or belts. Imports are cancelled if the selection or layout changes
while the file is being read. The import dialog shows a loading message (without
buttons) while the file is read, checked and applied, and closes when it finishes.
Enrichment Chamber is 7×7 (the largest machine) with three ports per side at
positions 2, 4 (middle) and 6 (12 port faces); port roles are unknown.
Power is shown for the selected level as known consumption, with missing values reported as unknown.
**Build cost** totals the selected level's wiki build costs (unverified) of every placed machine,
each surface belt tile by tier, and each underground belt pair (assumed to cost the
corresponding wiki Underground Belt tier's amount per pair). Machines without a cost record (for
example Materials Research) are listed as unknown rather than guessed.

### Machine recipes

Click a placed **Assembler**, **Refinery** or **Enrichment Chamber**, then choose **Assigned recipe** in
the selection panel. Each machine has its own recipe; choose **No recipe assigned**
to clear it. The selected recipe's inputs, outputs, rates and confidence appear
below, and its products are labeled on the machine. Recipes come directly from
`data/recipes.json`; unverified records remain labeled as such. Recipe assignment
does not simulate production or change the machine's listed power consumption.
Output rates are included on machine labels when the complete product/rate text
fits; zooming in makes more space available. Missing rates are not inferred.

### Belt machines

The **Belts** palette group contains surface and underground belts, **Splitter
Mk. 1/2/3** (1×1, one north-side input and three outputs) and **Belt Balancer
Mk. 1/2/3** (2×1, two inputs and two outputs on opposite long sides). Its shared
**Tier for belt tools** selector chooses the variant of each tool without switching
the active tool. It affects new objects, not machines already placed. Capacities
are 60, 120 and 180 items/min for Mk. 1, 2 and 3 (user-confirmed); Mk. 2/3 geometry
is assumed to match Mk. 1. Mk. 2 machines are teal and Mk. 3 purple. Rotate either machine
to turn its port roles. Mk. 1 footprints and port counts/sides are user-confirmed;
port triangles point in for inputs and out for outputs. The wiki data confidence
for other machine properties remains unchanged. Splitters divide incoming item
rates evenly among connected output belts: 60/min with two outputs gives 30/min
on each, or 20/min with three. Unused output ports receive no share. Belt Balancer
flow rates are not yet simulated, so its downstream rates stay unknown.
A splitter output touching an enabled machine input connects directly without an
intervening belt tile. A belt ending sideways at a single adjacent input also feeds
that input. Both paths participate in recipe demand: two Hull Plate assemblers
require 30 Titanium Plates/min each, giving 60/min before the splitter and 30/min
on its output belt.

### Belts (provisional)

Choose **Underground Belt** from the Belts palette. Click its 1×1 inlet, then its
1×1 outlet on the same row or column, with up to six intervening tiles. Flow runs
from the first click to the second at up to 60/120/180 items/min for Mk1/2/3.
Mk1's span and speed are confirmed; Mk2/3 speeds and the six-tile span are
user-selected provisional assumptions and remain unverified. Only the endpoints need
free usable tiles; the dashed hidden span can cross beneath machines and surface
belts. Feed the inlet from behind and connect the outlet ahead to a machine,
surface belt, splitter, or another underground inlet. Use Escape to cancel an
unfinished pair; changing tier also cancels it. Select either end and delete, or hover either end and press X,
to remove the whole pair. Direction is fixed by placement, not R.
Pairs persist in export, local saves and shared layouts. Unknown supply can be
inferred from feasible downstream demand; demand above tunnel capacity remains
unknown instead of displaying an impossible inferred rate.

Choose **Draw belt**, then either drag across floor or opening tiles and release,
or click once to start, move the pointer, and click again to finish. Click the
same tile twice to place a single-tile belt. Follow the route with your pointer to create corners; skipped
tiles are filled horizontally then vertically. Retrace the route to shorten it.
Start on either endpoint of an existing belt to extend it using either drawing
mode. Starting directly beyond a unique endpoint attaches the preview immediately.
Finishing on or beside one other belt endpoint joins the routes when either
endpoint's open end points toward the other; side-by-side parallel lanes stay separate.
Ambiguous joins are not automatic. Machine and dock ports take priority over
automatic joins between adjacent endpoints, so neighboring port lanes stay
separate. To deliberately join or extend a port-connected belt, start or finish
directly on its endpoint. Existing arrow overrides are preserved,
crossings still reject overlap, and Escape leaves the original belt intact.
End onto any tile of another belt to feed into that route. The shared tile keeps
its existing arrow, and the incoming branch joins it without duplicating the tile.
Branches remain individually selectable/deletable, but form one flow network.
Arrows default to drawing order. Hover a belt tile and press **R** to turn only
that tile's facing clockwise (east, south, west, north); this works on placed
belts and on the drawing preview without rotating the route or other tiles.
Per-tile facings are saved with the layout; older belts keep drawing-order facing.
Invalid routes turn red and are rejected in full when finished.
**Escape**, switching tools, or a cancelled pointer action discards the draft.
Hover a placed belt tile and press **X** to remove just that tile. A cut in the
middle splits the route into separately selectable belts, preserving the facing
of each remaining tile. Finish or cancel an active drawing or move first.

These are user-approved planning rules, not confirmed game geometry: belts are
one tile wide, orthogonal, and cannot overlap themselves, other belts, or machines.
Loose ends are allowed. An endpoint directly beside and facing a machine's port
gets a full-width connection stopping just short of the port, with a dark end cap.
Endpoint tiles can also turn
sideways into an adjacent port, with the belt fill and outline continuing around
the bend without a pointed taper or broken elbow outline. Moving a machine away
can detach a belt. Any belt tile beside an enabled port connects to it, even one
running parallel past it; turn the port off to stop that connection. Disabled ports are
saved per machine/room as `disabledPorts`. Dock ports also count as connections, following dock rotation and meeting the outward port face;
the dock body and port tiles themselves remain unbuildable.

Rates are tracked per tile and item using assigned recipe outputs and tile
arrows. Incoming rates add at a merge and carry on downstream. At **200% zoom
and above**, each arrow is replaced by the tile's total flow in **items/min**.
Labels use up to three significant digits, with scientific notation for long
values. **?** means unknown rather than zero. Zoom out to see arrows again.
Choose **Tier for belt tools** (surface belts: Mk1 60, Mk2 120, Mk3 180 items/min,
user-confirmed) before drawing; higher tiers show two or three chevrons per tile.
Changing the selector during a surface belt draft leaves that draft's tier unchanged.
Extending a route keeps
its tier, and a draft ending on a differently tiered endpoint merges beside it
instead of joining routes. Select a surface or underground belt to change its tier;
an underground pair must fit the chosen tier's span. Layouts save non-Mk1 routes
and pairs with an optional `tier` field (version 3 remains compatible).
Hover a belt tile for its total and per-item flow rates, target, and tier
capacity. Unknown totals are explicitly marked, with any known contributions
listed separately. Rates entering a machine are capped per item at its assigned
recipe input demand, and that accepted rate is shown along the belt run. Supply
above demand is not counted as machine input. When the source rate is unknown (a dock
port or un-fed container), belt rates are inferred backward from known
downstream recipe demand, summing through splitters; these tiles are colored like known flow
and hover marks them as inferred.
Without a known receiving recipe (including containers, docks and loose ends),
capacity is the target. **Grey** means below target, **green** equal, **red** above.
Each belt uses its tier capacity from `data/belts.json`, and splitters scale
their throughput down to their tier capacity. This is a planning estimate, not a production
simulation: source recipes are not throttled by their own inputs. Splitters
divide flow evenly among connected outputs, then reallocate any output's unused
share to outputs with remaining recipe demand; input flow is limited to the
combined connected output demand. Containers sum incoming rates per item and divide each total equally among
connected output belts, with arrows determining input/output. Containers without
inputs remain unknown; unknown inputs and container feedback loops propagate
unknown totals. Stored inventory is not simulated.
When one directed belt stream passes multiple output ports on the same recipe
machine, its production is counted once at the first port, including across joined
belt routes. Downstream merges and splitters retain the known rate.
Unknown source rates (including docks and un-fed containers or splitters), missing recipe
output rates, cycles and ambiguous multi-port output allocation stay **amber**,
including downstream of unknown inputs. Data confidence remains unchanged;
recipe-derived rates can be unverified. Selection uses a dashed highlight without
replacing the rate color. Changing recipes, arrows, machines or belts recalculates
the network. Splitter and Belt Balancer port roles come from the user; other machine
port roles remain unknown.

Use **Select / move** and click a belt to select it; **Delete selected** removes
the entire drawn route. **Delete** or **Backspace** (Mac delete) also removes the
selected room, machine or belt, with the same placement/connectivity safeguards.
These shortcuts, including **X**, do not apply inside text fields, recipe selectors
or editable text, or with Ctrl/Cmd/Alt held.
Click the selected belt again to deselect it. Machines
cannot be placed or dragged over belts. Rooms supporting belts cannot be deleted
or rotated into invalid layouts.

Export/import and the share link use JSON (there is no browser-storage Save/Load).
Export asks for a filename and adds `.json` if needed; Cancel downloads nothing.
**Import JSON** shows an “Importing layout…” dialog with a spinner (no buttons) that stays open until the
layout has loaded (Escape is ignored meanwhile); failures close it and show the
reason in the status bar.
Choose an entry under **Examples** to replace the current layout with
an example from `examples/`. The list is discovered from the local directory
listing or, on GitHub Pages and when that listing returns 403/404, the GitHub
API. If discovery fails (for example, because the API is rate-limited), the
status shows the error; focus the selector to retry.
Multi-level projects use version 4, saving all levels and the selected level.
Main-only projects retain version 3, including belts and assigned recipes;
versions 1–3 load onto Main. Existing version 4 projects retain their level numbers
and selected level. Zero and negative level numbers are supported.
Older single-station layouts are converted when opened. Room-to-room wall rows
touch rather than overlap; exact inter-room behavior remains provisional.

## Validation

Run interaction, recipe, belt, and room-rotation regression tests with
`node --test tests/app.test.cjs` (Node.js 18 or newer). No packages are required.
