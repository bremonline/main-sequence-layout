"use strict";

const canvas = document.getElementById("layout-canvas");
const ctx = canvas.getContext("2d");
const symbols = document.getElementById("layout-symbols");
const machineList = document.getElementById("machine-list");
const beltMachineList = document.getElementById("belt-machine-list");
const statusEl = document.getElementById("status");
const canvasWrap = document.querySelector(".canvas-wrap");
const zoomLevel = document.getElementById("zoom-level");
const TILE = 16;
const FIELD_WIDTH = 128;
const FIELD_HEIGHT = 96;
const ROOM_STEP = 16;
const INITIAL_X = 48;
const INITIAL_Y = 32;
const MIN_ZOOM = 0.1;
const MAX_ZOOM = 2.5;
const ZOOM_STEP = 0.25;
const BELT_RATE_ZOOM = 2;
let zoom = 1;

canvas.width = FIELD_WIDTH * TILE;
canvas.height = FIELD_HEIGHT * TILE;
canvas.style.width = `${FIELD_WIDTH * TILE * zoom}px`;
canvas.style.height = `${FIELD_HEIGHT * TILE * zoom}px`;

function updateZoomLabel() {
  zoomLevel.textContent = `${Math.round(zoom * 100)}%`;
}

function setZoom(value) {
  const nextZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, value));
  if (nextZoom === zoom) return;
  const centerX = (canvasWrap.scrollLeft + canvasWrap.clientWidth / 2) / zoom;
  const centerY = (canvasWrap.scrollTop + canvasWrap.clientHeight / 2) / zoom;
  zoom = nextZoom;
  canvas.style.width = `${FIELD_WIDTH * TILE * zoom}px`;
  canvas.style.height = `${FIELD_HEIGHT * TILE * zoom}px`;
  updateZoomLabel();
  canvasWrap.scrollLeft = centerX * zoom - canvasWrap.clientWidth / 2;
  canvasWrap.scrollTop = centerY * zoom - canvasWrap.clientHeight / 2;
  draw();
}

let machines = [];
let recipes = [];
let roomTypes = {};
let rooms = [];
let placements = [];
let belts = [];
let levels = [{ id: 0, name: "Main", rooms: [], placements: [], belts: [] }];
let activeLevelId = 0;
let beltTiers = [];
let allMachines = [];
let drawTier = 1;
let lastBuildCostKey = null;
let beltFlow = new Map();
let beltLayers = null;
let beltDraft = null;
let undergroundStart = null;
let cursorPoint = null;
let nextId = 1;
let tool = { type: "select" };
let selected = null;
let preview = null;
let drag = null;
let previewRotation = 0;
let layoutReplacementVersion = 0;

function projectLevels() {
  return levels.map(level => level.id === activeLevelId ? { ...level, rooms, placements, belts } : level)
    .sort((a, b) => a.id - b.id);
}

function updateLevelSelector() {
  const select = document.getElementById("level-select");
  select.replaceChildren(...levels.map(level => {
    const option = document.createElement("option");
    option.value = String(level.id);
    option.textContent = level.name;
    return option;
  }));
  select.value = String(activeLevelId);
}

function switchLevel(id) {
  const target = levels.find(level => level.id === id);
  if (!target) { statusEl.textContent = "Cannot switch: unknown level"; return; }
  levels = projectLevels();
  cancelPointerAction();
  activeLevelId = id;
  ({ rooms, placements, belts } = levels.find(level => level.id === id));
  cursorPoint = null;
  canvas.title = "";
  setTool({ type: "select" });
  updateLevelSelector();
  updatePower();
  statusEl.textContent = `${target.name} selected`;
}

function addLevel(direction = 1) {
  const ids = levels.map(level => level.id);
  const id = direction === -1 ? Math.min(...ids) - 1 : Math.max(...ids) + 1;
  if (!Number.isSafeInteger(id)) { statusEl.textContent = "Cannot add level: level number is outside the supported range"; return; }
  const name = id === 0 ? "Main" : `Level ${id}`;
  const elevators = rooms.filter(isElevator).map(room => ({ ...room, id: nextId++, ...copyPorts(room) }));
  levels = [...projectLevels(), { id, name, rooms: elevators, placements: [], belts: [] }]
    .sort((a, b) => a.id - b.id);
  switchLevel(id);
  statusEl.textContent = `${name} added${elevators.length ? " with aligned elevators" : ""}`;
}

function isElevator(room) { return roomTypes[room.size]?.kind === "elevator"; }

function sameShaft(a, b) { return isElevator(a) && isElevator(b) && a.x === b.x && a.y === b.y; }

function isSpaceportExpansion(room) { return roomTypes[room.size]?.kind === "spaceport-expansion"; }

// Expansions chain: a Spaceport and every expansion offer a slot at each end of their dock.
function spaceportExpansionSites(roomList = rooms) {
  const [width] = roomTypes["spaceport-expansion"].dimensions;
  return roomList.filter(room => ["spaceport", "spaceport-expansion"].includes(roomTypes[room.size].kind)).flatMap(room => {
    const [w, h] = dimensions(room);
    return (room.rotation || 0) % 2
      ? [-width, h].map(offset => ({ size: "spaceport-expansion", x: room.x, y: room.y + offset, rotation: room.rotation || 0 }))
      : [-width, w].map(offset => ({ size: "spaceport-expansion", x: room.x + offset, y: room.y, rotation: room.rotation || 0 }));
  });
}

function expansionsAnchored(roomList) {
  const reached = roomList.filter(room => roomTypes[room.size].kind === "spaceport");
  for (const current of reached) for (const room of roomList) {
    if (isSpaceportExpansion(room) && !reached.includes(room) && roomsConnect(current, room)) reached.push(room);
  }
  return roomList.every(room => !isSpaceportExpansion(room) || reached.includes(room));
}

// Each level stays connected, either directly or through aligned elevator shafts.
function connectedLevels(levelList) {
  if (levelList.some(level => !expansionsAnchored(level.rooms))) return false;
  const nodes = levelList.flatMap(level => level.rooms.map(room => ({ level: level.id, room })));
  const components = new Map();
  for (const node of nodes) {
    if (components.has(node)) continue;
    const queue = [node];
    components.set(node, node);
    for (const current of queue) for (const other of nodes) {
      if (!components.has(other) && (current.level === other.level
        ? roomsConnect(current.room, other.room) : sameShaft(current.room, other.room))) {
        components.set(other, node);
        queue.push(other);
      }
    }
  }
  return levelList.every(level => new Set(nodes.filter(node => node.level === level.id)
    .map(node => components.get(node))).size <= 1);
}

function roomFits(room, roomList) {
  if (!roomTypes[room.size] || !Number.isInteger(room.x) || !Number.isInteger(room.y)) return false;
  const [w, h] = dimensions(room);
  return room.x >= 0 && room.y >= 0 && room.x + w <= FIELD_WIDTH && room.y + h <= FIELD_HEIGHT &&
    !roomList.some(other => roomsOverlap(room, other));
}

function roomPlacementPlan(room, { replaceStations = false } = {}) {
  const elevator = isElevator(room);
  const matchingStation = roomList => roomList.find(other =>
    other.size === "1x1" && other.x === room.x && other.y === room.y);
  // Only an explicit click on a station on this level allows replacing rooms along the shaft.
  const replace = replaceStations && elevator && matchingStation(rooms);
  const replacements = new Map();
  const candidates = [];
  for (const level of projectLevels()) {
    if (!elevator && level.id !== activeLevelId) {
      candidates.push(level);
      continue;
    }
    const station = replace ? matchingStation(level.rooms) : null;
    const remaining = station ? level.rooms.filter(other => other !== station) : level.rooms;
    if (!roomFits(room, remaining)) {
      return { problem: elevator ? `Elevator would overlap or leave the field on ${level.name}` : "Room would overlap or leave the field" };
    }
    if (station) {
      const contents = roomContents(station, level.placements, level.belts);
      if (contents.placements.length || contents.belts.length || contents.skipped) {
        return { problem: `Station 1×1 on ${level.name} is not empty: remove its machines and belts first` };
      }
      replacements.set(level.id, station);
    }
    candidates.push({ ...level, rooms: [...remaining, room] });
  }
  if (!connectedLevels(candidates)) {
    return { problem: isSpaceportExpansion(room)
      ? "Spaceport expansion must attach to a dock end of a Spaceport or another expansion"
      : "Room must connect at matching openings, directly or through elevators" };
  }
  return { replacements };
}

function roomAdditionProblem(room, roomList = rooms) {
  if (roomList === rooms) return roomPlacementPlan(room).problem ?? null;
  if (!roomFits(room, roomList)) return "Room would overlap or leave the field";
  return roomList.length === 0 || roomList.some(other => roomsConnect(room, other))
    ? null : "Room must connect at a matching opening";
}

function placeRoom(room, replacements) {
  const placeOnLevel = (id, roomList) => {
    const station = replacements?.get(id);
    const placed = { ...room, id: station?.id ?? nextId++, ...copyPorts(room) };
    if (station) {
      if (station.name) placed.name = station.name;
      roomList[roomList.indexOf(station)] = placed;
    } else roomList.push(placed);
    return placed;
  };
  const placed = placeOnLevel(activeLevelId, rooms);
  if (isElevator(room)) {
    for (const level of levels) if (level.id !== activeLevelId) {
      placeOnLevel(level.id, level.rooms);
    }
  }
  return placed;
}

function svgNode(tag, attributes, parent = symbols, text = null) {
  const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, String(value));
  if (text !== null) node.textContent = text;
  parent.append(node);
  return node;
}

function getMachine(slug) { return machines.find(machine => machine.slug === slug); }

function isContainer(machine) { return machine.slug === "container" || machine.slug === "large-container"; }

function isSplitter(slug) { return getMachine(slug)?.belt_flow?.distribution === "equal_connected_outputs"; }

function tierInfo(tier = 1) { return beltTiers.find(item => item.tier === tier); }

function undergroundInfo(tier = 1) {
  const machine = getMachine("underground-belt");
  return tier === 1 ? machine : machine?.tiers?.find(item => item.tier === tier);
}

function beltMachineFamily(slug) {
  return /^(splitter|belt-balancer)-mk-\d+$/.exec(slug)?.[1] || null;
}

function beltCapacityOf(belt) {
  return belt.kind === "underground" ? undergroundInfo(belt.tier || 1)?.capacity_per_min ?? null
    : tierInfo(belt.tier || 1)?.capacity_per_min ?? null;
}

function recipeForPlacement(placement) {
  const name = placement.recipe || getMachine(placement.slug).fixed_recipe;
  return recipes.find(recipe => recipe.machine === placement.slug && recipe.name === name);
}
function dimensions(room) {
  const [w, h] = roomTypes[room.size].dimensions;
  return (room.rotation || 0) % 2 ? [h, w] : [w, h];
}

function openingOnEdge(room, x, y) {
  let [w, h] = dimensions(room);
  let lx = x - room.x, ly = y - room.y;
  for (let i = 0; i < (room.rotation || 0); i++) {
    [lx, ly] = [ly, w - 1 - lx];
    [w, h] = [h, w];
  }
  const inOpening = value => value % ROOM_STEP >= 5 && value % ROOM_STEP <= 10;
  const type = roomTypes[room.size];
  if (type.connection_side) {
    if (type.connection_side === "north" && ly === 0) return inOpening(lx);
    if (type.connection_side === "south" && ly === h - 1) return inOpening(lx);
    if (type.connection_side === "west" && lx === 0) return inOpening(ly);
    if (type.connection_side === "east" && lx === w - 1) return inOpening(ly);
    return false;
  }
  if ((lx === 0 || lx === w - 1) && ly > 0 && ly < h - 1) return inOpening(ly);
  if (room.size !== "2x1" && (ly === 0 || ly === h - 1) && lx > 0 && lx < w - 1) return inOpening(lx);
  return false;
}

function roomTile(room, x, y) {
  const [w, h] = dimensions(room);
  const lx = x - room.x, ly = y - room.y;
  if (lx < 0 || ly < 0 || lx >= w || ly >= h) return null;
  if (openingOnEdge(room, x, y)) return "opening";
  if (lx === 0 || ly === 0 || lx === w - 1 || ly === h - 1) return "wall";
  if (isElevator(room)) return "shaft";
  return "floor";
}

function tileIsUsable(x, y, roomList = rooms) {
  return roomList.some(room => {
    const type = roomTypes[room.size];
    if (type.buildable === false) return false;
    const tile = roomTile(room, x, y);
    if (type.buildable === "openings_only") return tile === "opening";
    return tile === "floor" || tile === "opening";
  });
}

function roomsOverlap(a, b) {
  const [aw, ah] = dimensions(a), [bw, bh] = dimensions(b);
  return a.x < b.x + bw && a.x + aw > b.x && a.y < b.y + bh && a.y + ah > b.y;
}

function roomsConnect(a, b) {
  if (isSpaceportExpansion(a) || isSpaceportExpansion(b)) {
    const expansion = isSpaceportExpansion(a) ? a : b;
    const parent = expansion === a ? b : a;
    const [w, h] = dimensions(expansion);
    return spaceportExpansionSites([parent]).some(site => site.x === expansion.x && site.y === expansion.y &&
      dimensions(site)[0] === w && dimensions(site)[1] === h && site.rotation === (expansion.rotation || 0));
  }
  const [aw, ah] = dimensions(a), [bw, bh] = dimensions(b);
  if (a.x + aw === b.x || b.x + bw === a.x) {
    const left = a.x < b.x ? a : b, right = left === a ? b : a;
    const leftEdge = left.x + dimensions(left)[0] - 1;
    for (let y = Math.max(a.y, b.y); y < Math.min(a.y + ah, b.y + bh); y++) {
      if (openingOnEdge(left, leftEdge, y) && openingOnEdge(right, right.x, y)) return true;
    }
  }
  if (a.y + ah === b.y || b.y + bh === a.y) {
    const top = a.y < b.y ? a : b, bottom = top === a ? b : a;
    const topEdge = top.y + dimensions(top)[1] - 1;
    for (let x = Math.max(a.x, b.x); x < Math.min(a.x + aw, b.x + bw); x++) {
      if (openingOnEdge(top, x, topEdge) && openingOnEdge(bottom, x, bottom.y)) return true;
    }
  }
  return false;
}

function canAddRoom(room, roomList = rooms) {
  return !roomAdditionProblem(room, roomList);
}

function allRoomsConnected(roomList) {
  return connectedLevels(projectLevels().map(level =>
    level.id === activeLevelId ? { ...level, rooms: roomList } : level));
}

function machineFootprint(machine, rotation = 0) {
  const [width, height] = machine.footprint_tiles;
  return rotation % 2 === 0 ? [width, height] : [height, width];
}

function footprintCells(machine) {
  if (machine.port_layout?.cells) return machine.port_layout.cells;
  if (machine.port_layout?.ports) {
    return [...new Set(machine.port_layout.ports.map(port => port.cell.join(",")))]
      .map(cell => cell.split(",").map(Number));
  }
  const [w, h] = machine.footprint_tiles;
  const cells = [];
  if (isContainer(machine)) {
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1) cells.push([x, y]);
    }
  } else {
    const positions = machine.port_layout?.positions_1indexed_along_each_side;
    if (positions) {
      for (const position of positions) {
        const n = position - 1;
        cells.push([n, 0], [n, h - 1], [0, n], [w - 1, n]);
      }
    }
  }
  return cells;
}

function rotatedPort([x, y], machine, rotation) {
  let [w, h] = machine.footprint_tiles;
  for (let i = 0; i < rotation; i++) {
    [x, y] = [h - 1 - y, x];
    [w, h] = [h, w];
  }
  return [x, y];
}

function machinePorts(machine, rotation = 0) {
  const directions = { north: [0, -1], east: [1, 0], south: [0, 1], west: [-1, 0] };
  const sides = new Map(Object.entries(directions).map(([side, direction]) => [direction.join(","), side]));
  return (machine.port_layout?.ports || []).map(port => {
    const [x, y] = rotatedPort(port.cell, machine, rotation);
    let [dx, dy] = directions[port.side];
    for (let i = 0; i < rotation; i++) [dx, dy] = [-dy, dx];
    return { x, y, side: sides.get(`${dx},${dy}`), role: port.role, key: `${port.cell.join(",")},${port.side}` };
  });
}

// Every port face of a machine; keys use unrotated coordinates so toggles survive rotation.
function placementPorts(machine, rotation = 0) {
  if (machine.port_layout?.ports) return machinePorts(machine, rotation);
  const [w, h] = machine.footprint_tiles;
  return footprintCells(machine).flatMap(([cx, cy]) => [
    ["north", cy === 0], ["south", cy === h - 1], ["west", cx === 0], ["east", cx === w - 1]
  ].filter(([, edge]) => edge).map(([side]) =>
    machinePorts({ ...machine, port_layout: { ports: [{
      cell: [cx, cy], side, role: machine.port_layout?.input_vs_output === "input" ? "input" : undefined
    }] } }, rotation)[0]));
}

function portEnabled(owner, key) {
  return !(owner.disabledPorts || []).includes(String(key));
}

function togglePort(owner, key) {
  key = String(key);
  const disabled = new Set(owner.disabledPorts || []);
  if (disabled.has(key)) disabled.delete(key); else disabled.add(key);
  if (disabled.size) owner.disabledPorts = [...disabled].sort(); else delete owner.disabledPorts;
  return !disabled.has(key);
}

function dockPortTiles(room) {
  const type = roomTypes[room.size];
  return Array.isArray(type.ports) ? type.ports.map(portX => {
    const [px, py] = rotatedPort([portX, 0], { footprint_tiles: type.dimensions }, room.rotation || 0);
    return { key: portX, x: room.x + px, y: room.y + py };
  }) : [];
}

function portAtPoint(world) {
  const tx = Math.floor(world.x / TILE), ty = Math.floor(world.y / TILE);
  for (const room of rooms) for (const port of dockPortTiles(room)) {
    if (port.x === tx && port.y === ty) return { owner: room, key: port.key };
  }
  const offsets = { north: [0, -1], east: [1, 0], south: [0, 1], west: [-1, 0] };
  const reach = 6;
  for (let i = placements.length - 1; i >= 0; i--) {
    const p = placements[i];
    for (const port of placementPorts(getMachine(p.slug), p.rotation)) {
      if (p.x + port.x !== tx || p.y + port.y !== ty) continue;
      const [dx, dy] = offsets[port.side];
      const fx = world.x / TILE - tx, fy = world.y / TILE - ty;
      const depth = (dx > 0 ? 1 - fx : dx < 0 ? fx : dy > 0 ? 1 - fy : fy) * TILE;
      if (depth <= reach) return { owner: p, key: port.key };
    }
  }
  return null;
}

function canPlace(machine, x, y, rotation = 0, ignore = null, roomList = rooms, placementList = placements, beltList = belts) {
  const [w, h] = machineFootprint(machine, rotation);
  for (let py = 0; py < h; py++) for (let px = 0; px < w; px++) {
    if (!tileIsUsable(x + px, y + py, roomList)) return false;
  }
  if (beltList.some(belt => belt.cells.some(cell =>
    cell.x >= x && cell.x < x + w && cell.y >= y && cell.y < y + h))) return false;
  for (const p of placementList) {
    if (p.id === ignore) continue;
    const [pw, ph] = machineFootprint(getMachine(p.slug), p.rotation);
    if (x < p.x + pw && x + w > p.x && y < p.y + ph && y + h > p.y) return false;
  }
  return true;
}

function beltProblem(cells, roomList = rooms, placementList = placements, beltList = belts) {
  const occupied = new Set(beltList.flatMap(belt => belt.cells.map(cell => `${cell.x},${cell.y}`)));
  const visited = new Set();
  for (let i = 0; i < cells.length; i++) {
    const cell = cells[i];
    if (!cell || !Number.isInteger(cell.x) || !Number.isInteger(cell.y) ||
        cell.x < 0 || cell.y < 0 || cell.x >= FIELD_WIDTH || cell.y >= FIELD_HEIGHT ||
        !tileIsUsable(cell.x, cell.y, roomList)) return "Belts need usable floor or opening tiles";
    if (cell.direction !== undefined && (!Number.isInteger(cell.direction) ||
        cell.direction < 0 || cell.direction > 3)) return "Invalid belt tile direction";
    if (i && Math.abs(cell.x - cells[i - 1].x) + Math.abs(cell.y - cells[i - 1].y) !== 1) {
      return "Belt tiles must connect orthogonally";
    }
    const key = `${cell.x},${cell.y}`;
    if (visited.has(key) || occupied.has(key)) return "Belts cannot overlap or cross";
    if (placementList.some(p => {
      const [w, h] = machineFootprint(getMachine(p.slug), p.rotation);
      return cell.x >= p.x && cell.x < p.x + w && cell.y >= p.y && cell.y < p.y + h;
    })) return "Belts cannot run through machines; end beside a port";
    visited.add(key);
  }
  return null;
}

function undergroundProblem(cells, roomList = rooms, placementList = placements, beltList = belts, tier = 1) {
  const info = undergroundInfo(tier);
  if (!info) return `Unknown underground belt tier: Mk${tier}`;
  if (!Array.isArray(cells) || cells.length !== 2) return "Underground belts need two ends";
  for (const cell of cells) {
    const problem = beltProblem([cell], roomList, placementList, beltList);
    if (problem) return problem;
  }
  const [first, second] = cells;
  const distance = Math.abs(second.x - first.x) + Math.abs(second.y - first.y);
  if (!distance || first.x !== second.x && first.y !== second.y) return "Underground ends must align horizontally or vertically";
  if (distance > info.max_intervening_tiles + 1) return `Underground ends allow at most ${info.max_intervening_tiles} intervening tiles`;
  if (cells.some(cell => cell.direction !== undefined)) return "Underground direction is determined by its two ends";
  return null;
}

function placedBeltProblem(belt, roomList = rooms, placementList = placements, beltList = belts) {
  return belt.kind === "underground" ? undergroundProblem(belt.cells, roomList, placementList, beltList, belt.tier || 1)
    : beltProblem(belt.cells, roomList, placementList, beltList);
}

function extendBeltDraft(point) {
  const cells = beltDraft.cells;
  const target = {
    x: Math.max(-1, Math.min(FIELD_WIDTH, point.x)),
    y: Math.max(-1, Math.min(FIELD_HEIGHT, point.y))
  };
  while (cells.at(-1).x !== target.x || cells.at(-1).y !== target.y) {
    const last = cells.at(-1);
    const next = last.x !== target.x
      ? { x: last.x + Math.sign(target.x - last.x), y: last.y }
      : { x: last.x, y: last.y + Math.sign(target.y - last.y) };
    const previous = cells.findIndex(cell => cell.x === next.x && cell.y === next.y);
    if (previous >= 0) {
      if (previous < (beltDraft.anchorLength || 1) - 1) break;
      cells.splice(previous + 1);
    }
    else cells.push(next);
  }
  statusEl.textContent = draftBeltProblem(cells) || (beltDraft.clickMode
    ? "Click to finish belt; R turns the tile under the cursor; Escape cancels"
    : "Release to place belt; retrace to shorten, Escape to cancel");
}

function draftBeltProblem(cells) {
  const others = belts.filter(belt => belt.id !== beltDraft?.sourceId);
  const end = cells.at(-1);
  const joins = cells.length > (beltDraft?.anchorLength || 1) &&
    others.some(belt => belt.cells.some(cell => cell.x === end.x && cell.y === end.y));
  return beltProblem(joins ? cells.slice(0, -1) : cells, rooms, placements, others);
}

function reversedBeltCells(cells) {
  return cells.map((cell, index) => ({ ...cell, direction: beltDirection(cells, index) })).reverse();
}

function beltDirection(cells, index) {
  if (cells[index].direction !== undefined) return cells[index].direction;
  const cell = cells[index], next = cells[index + 1], previous = cells[index - 1];
  const dx = next ? next.x - cell.x : previous ? cell.x - previous.x : 1;
  const dy = next ? next.y - cell.y : previous ? cell.y - previous.y : 0;
  return dx > 0 ? 0 : dy > 0 ? 1 : dx < 0 ? 2 : 3;
}

function endpointExtendsTo(cells, index, point) {
  const cell = cells[index], neighbor = cells[index === 0 ? 1 : index - 1];
  if (neighbor) return point.x === 2 * cell.x - neighbor.x && point.y === 2 * cell.y - neighbor.y;
  const [dx, dy] = [[1, 0], [0, 1], [-1, 0], [0, -1]][beltDirection(cells, index)];
  return Math.abs(point.x - cell.x) === Math.abs(dx) && Math.abs(point.y - cell.y) === Math.abs(dy);
}

function finishBelt() {
  let cells = beltDraft.cells;
  const source = belts.find(belt => belt.id === beltDraft.sourceId);
  const end = cells.at(-1);
  const tier = beltDraft.tier || 1;
  // Routes keep one tier, so ending on another tier's endpoint merges rather than joins.
  const junction = belts.find(belt => belt !== source && (belt.kind !== "underground" && (belt.tier || 1) !== tier
    ? belt.cells : belt.cells.slice(1, -1)).some(cell => cell.x === end.x && cell.y === end.y));
  if (junction && cells.length > (beltDraft.anchorLength || 1)) {
    const previous = cells.at(-2);
    const direction = end.x > previous.x ? 0 : end.y > previous.y ? 1 : end.x < previous.x ? 2 : 3;
    cells = cells.slice(0, -1).map((cell, index, list) =>
      index === list.length - 1 ? { ...cell, direction } : cell);
  }
  const candidates = belts.filter(belt => belt !== source && belt.kind !== "underground" &&
    (belt.tier || 1) === tier).flatMap(belt =>
    [0, belt.cells.length - 1].filter((index, i, indices) => indices.indexOf(index) === i)
      .filter(index => Math.abs(belt.cells[index].x - end.x) + Math.abs(belt.cells[index].y - end.y) <= 1)
      .map(index => ({ belt, index })));
  const exact = candidates.filter(({ belt, index }) => belt.cells[index].x === end.x && belt.cells[index].y === end.y);
  const targets = exact.length ? exact : candidates.filter(({ belt, index }) =>
    !hasAdjacentPort(end) && !hasAdjacentPort(belt.cells[index]) &&
    (endpointExtendsTo(cells, cells.length - 1, belt.cells[index]) || endpointExtendsTo(belt.cells, index, end)));
  const target = !junction && targets.length === 1 ? targets[0] : null;
  if (target) {
    const tail = target.index === 0 ? target.belt.cells : reversedBeltCells(target.belt.cells);
    const overlap = tail[0].x === end.x && tail[0].y === end.y;
    cells = [...cells, ...tail.slice(overlap ? 1 : 0)];
  }
  const problem = beltProblem(cells, rooms, placements,
    belts.filter(belt => belt !== source && belt !== target?.belt));
  if (problem) statusEl.textContent = `Belt not placed: ${problem}`;
  else {
    if (beltDraft.prepend) cells = cells.slice().reverse().map((cell, index, list) => {
      const original = source.cells.find(original => original.x === cell.x && original.y === cell.y);
      if (original) return original;
      const next = list[index + 1], previous = list[index - 1];
      const dx = next ? next.x - cell.x : cell.x - previous.x;
      const dy = next ? next.y - cell.y : cell.y - previous.y;
      return { ...cell, direction: dx > 0 ? 0 : dy > 0 ? 1 : dx < 0 ? 2 : 3 };
    });
    if (source) cells = cells.map(cell =>
      junction && cell === cells.at(-1) ? cell :
        source.cells.find(original => original.x === cell.x && original.y === cell.y) || cell);
    const belt = source || { id: nextId++, ...(tier > 1 ? { tier } : {}) };
    belt.cells = cells;
    if (!source) belts.push(belt);
    if (target) belts = belts.filter(item => item !== target.belt);
    selected = { type: "belt", id: belt.id };
    statusEl.textContent = junction ? "Belt merged into downstream route" :
      source || target ? "Belt extended" : "Belt placed; drag or click to start another";
  }
  beltDraft = null;
  preview = null;
  updateDetails();
  draw();
}

function portConnection(cell, neighbor) {
  const dx = cell.x - neighbor.x, dy = cell.y - neighbor.y;
  const x = cell.x + dx, y = cell.y + dy;
  const portSide = new Map([["0,-1", "north"], ["1,0", "east"], ["0,1", "south"], ["-1,0", "west"]])
    .get(`${-dx},${-dy}`);
  let machinePort = null;
  const placement = placements.find(p => {
    machinePort = placementPorts(getMachine(p.slug), p.rotation).find(item =>
      p.x + item.x === x && p.y + item.y === y && item.side === portSide);
    return machinePort && portEnabled(p, machinePort.key);
  });
  const dock = !placement && rooms.find(room => {
    if (!dockPortTiles(room).length) return false;
    let inwardX = 0, inwardY = 1;
    for (let i = 0; i < (room.rotation || 0); i++) [inwardX, inwardY] = [-inwardY, inwardX];
    if (dx !== inwardX || dy !== inwardY) return false;
    return dockPortTiles(room).some(port => port.x === x && port.y === y && portEnabled(room, port.key));
  });
  if (dock) return {
    room: dock, cell, dx, dy,
    x: (cell.x + 0.5) * TILE + dx * (TILE / 2 + 1),
    y: (cell.y + 0.5) * TILE + dy * (TILE / 2 + 1)
  };
  return placement ? {
    placement, cell, dx, dy,
    role: machinePort.role,
    x: (cell.x + 0.5) * TILE + dx * (TILE / 2 + 3),
    y: (cell.y + 0.5) * TILE + dy * (TILE / 2 + 3)
  } : null;
}

function endpointPort(cell, neighbor) {
  return portConnection(cell, neighbor) !== null;
}

function hasAdjacentPort(cell) {
  return [[1, 0], [0, 1], [-1, 0], [0, -1]].some(([dx, dy]) =>
    endpointPort(cell, { x: cell.x - dx, y: cell.y - dy }));
}

// Any belt tile beside an enabled port face connects to it, including tiles running parallel past it.
function beltConnections(cells) {
  return cells.flatMap((cell, index) => {
    const route = [cells[index - 1], cells[index + 1]].filter(Boolean);
    return [[1, 0], [0, 1], [-1, 0], [0, -1]]
      .filter(([dx, dy]) => !route.some(other => other.x === cell.x + dx && other.y === cell.y + dy))
      .map(([dx, dy]) => portConnection(cell, { x: cell.x - dx, y: cell.y - dy }))
      .filter(Boolean);
  });
}

function beltCellKey(cell) { return `${cell.x},${cell.y}`; }

function beltRateLabel(node, maxWidth) {
  if (node.unknown) return "?";
  const text = Number(node.total.toPrecision(3)).toString();
  if (ctx.measureText(text).width <= maxWidth) return text;
  const [mantissa, exponent] = node.total.toExponential(2).split("e");
  return `${Number(mantissa)}e${Number(exponent)}`;
}

function beltHoverText(node) {
  const format = rate => Number(rate.toFixed(3)).toString();
  const items = [...node.rates].map(([item, rate]) => {
    const output = recipes.flatMap(recipe => recipe.outputs || []).find(output => (output.item || output.name) === item);
    return `${output?.name || item}: ${format(rate)}/min`;
  });
  return [
    `Belt flow: ${node.unknown ? "unknown" : `${format(node.total)}/min`}${node.inferred ? " (inferred from downstream demand; source rate unknown)" : ""}`,
    ...items.map(item => node.unknown ? `Known contribution - ${item}` : item),
    `Target: ${node.target === null ? "unknown" : `${format(node.target)}/min`}`,
    ...(node.belt.kind === "underground" ? [] : [`${tierInfo(node.belt.tier || 1).name} capacity: ${node.capacity}/min`]),
    "Planning estimate; recipe confidence applies"
  ].join("\n");
}

function recipeRate(value) {
  const match = typeof value === "string" && value.trim().match(/^(\d+(?:\.\d+)?)\s*\/min$/);
  return match && Number.isFinite(Number(match[1])) ? Number(match[1]) : null;
}

function beltNetwork(beltList = belts) {
  const nodes = new Map();
  for (const belt of beltList) belt.cells.forEach((cell, index) => {
    nodes.set(beltCellKey(cell), {
      cell, belt, index, incoming: [], next: null, neighbors: new Set(), ports: [],
      rates: new Map(), unknown: false, processed: false
    });
  });
  for (const node of nodes.values()) {
    const { cell, belt, index } = node;
    for (const neighbor of belt.kind === "underground" ? [] : [belt.cells[index - 1], belt.cells[index + 1]].filter(Boolean)) {
      node.neighbors.add(beltCellKey(neighbor));
    }
    const [dx, dy] = [[1, 0], [0, 1], [-1, 0], [0, -1]][beltDirection(belt.cells, index)];
    const jump = belt.kind === "underground" && index === 0;
    const next = nodes.get(jump ? beltCellKey(belt.cells[1]) : `${cell.x + dx},${cell.y + dy}`);
    if (!jump && next?.belt.kind === "underground" &&
        (next.index !== 0 || beltDirection(next.belt.cells, 0) !== beltDirection(belt.cells, index))) continue;
    if (next && (next.belt === belt || index === 0 || index === belt.cells.length - 1)) {
      node.next = next;
      next.incoming.push(node);
      if (!jump) {
        node.neighbors.add(beltCellKey(next.cell));
        next.neighbors.add(beltCellKey(cell));
      }
    }
  }
  for (const belt of beltList) for (const connection of beltConnections(belt.cells)) {
    if (belt.kind === "underground") {
      const index = belt.cells.indexOf(connection.cell);
      const [dx, dy] = [[1, 0], [0, 1], [-1, 0], [0, -1]][beltDirection(belt.cells, index)];
      const sign = index === 0 ? -1 : 1;
      if (connection.dx !== dx * sign || connection.dy !== dy * sign) continue;
    }
    nodes.get(beltCellKey(connection.cell)).ports.push(connection);
  }
  const sources = new Map();
  for (const node of nodes.values()) {
    const [dx, dy] = [[1, 0], [0, 1], [-1, 0], [0, -1]][beltDirection(node.belt.cells, node.index)];
    if (!node.next) {
      const sidePorts = node.ports.filter(port => port.role !== "output" && port.dx * dx + port.dy * dy === 0);
      const hasFeed = node.incoming.length || node.ports.some(port => port.role === "output");
      node.sink = node.ports.find(port => port.role !== "output" && port.dx === dx && port.dy === dy) ||
        (hasFeed && sidePorts.length === 1 ? sidePorts[0] : null);
    }
    node.sources = node.ports.filter(port => port !== node.sink &&
      port.role !== "input" && (port.dx !== dx || port.dy !== dy));
    for (const port of node.sources) {
      const key = port.room ? `room:${port.room.id}` : `machine:${port.placement.id}`;
      if (!sources.has(key)) sources.set(key, new Set());
      sources.get(key).add(node);
    }
  }
  // Serial taps share one stream: inject production at its first port, not again downstream.
  for (const [key, taps] of sources) {
    const entries = new Set(taps);
    for (const tap of taps) {
      const visited = new Set([tap]);
      for (let next = tap.next; next && !visited.has(next); next = next.next) {
        entries.delete(next);
        visited.add(next);
      }
    }
    sources.set(key, entries);
  }
  const distributors = new Map(placements.filter(p => isContainer(getMachine(p.slug)) ||
    getMachine(p.slug).belt_flow?.distribution === "equal_connected_outputs").map(p => [p.id, {
    placement: p, incoming: [], outputs: new Set(), rates: new Map(), unknown: false, processed: false
  }]));
  for (const node of nodes.values()) {
    node.flowNext = node.next ? [node.next] : [];
    for (const port of node.sources) {
      const distributor = port.placement && distributors.get(port.placement.id);
      if (!distributor) continue;
      distributor.outputs.add(node);
      if (!node.incoming.includes(distributor)) node.incoming.push(distributor);
    }
    if (node.next) continue;
    const distributor = node.sink?.placement && distributors.get(node.sink.placement.id);
    if (distributor) {
      node.flowNext.push(distributor);
      distributor.incoming.push(node);
    }
  }
  const directInputs = [];
  for (const distributor of distributors.values()) {
    const placement = distributor.placement;
    for (const port of placementPorts(getMachine(placement.slug), placement.rotation)) {
      if (port.role !== "output" || !portEnabled(placement, port.key)) continue;
      const [dx, dy] = { north: [0, -1], east: [1, 0], south: [0, 1], west: [-1, 0] }[port.side];
      const cell = { x: placement.x + port.x, y: placement.y + port.y };
      const sink = portConnection(cell, { x: cell.x - dx, y: cell.y - dy });
      if (!sink?.placement || sink.role === "output") continue;
      let target = distributors.get(sink.placement.id);
      if (!target) {
        // A touching machine input is a terminal flow node, with no belt tile to render.
        target = {
          cell: { x: cell.x + dx, y: cell.y + dy }, sink, incoming: [], flowNext: [],
          rates: new Map(), unknown: false, processed: false
        };
        directInputs.push(target);
      }
      distributor.outputs.add(target);
      if (!target.incoming.includes(distributor)) target.incoming.push(distributor);
    }
  }
  for (const distributor of distributors.values()) {
    distributor.flowNext = [...distributor.outputs];
    distributor.divisor = distributor.outputs.size || 1;
    if (!distributor.incoming.length) distributor.unknown = true;
  }
  const queue = [];
  for (const node of [...nodes.values(), ...directInputs, ...distributors.values()]) {
    node.pending = node.incoming.length;
    if (!node.incoming.length && !node.sources?.length) node.unknown = true;
    for (const port of node.sources || []) {
      if (port.placement && distributors.has(port.placement.id)) continue;
      const key = port.room ? `room:${port.room.id}` : `machine:${port.placement.id}`;
      if (!sources.get(key).has(node)) continue;
      const recipe = port.placement && recipeForPlacement(port.placement);
      if (!recipe?.outputs.length || sources.get(key).size !== 1) {
        node.unknown = true;
        continue;
      }
      for (const output of recipe.outputs) {
        const rate = recipeRate(output.per_min);
        if (rate === null) { node.unknown = true; continue; }
        const item = output.item || output.name;
        node.rates.set(item, (node.rates.get(item) || 0) + rate);
      }
    }
    if (!node.pending) queue.push(node);
  }
  const order = [];
  for (let index = 0; index < queue.length; index++) {
    const node = queue[index];
    order.push(node);
    for (const next of node.flowNext) if (--next.pending === 0) queue.push(next);
  }
  const inputDemandGroups = new Map();
  for (const node of [...nodes.values(), ...directInputs]) {
    if (node.next) continue;
    const sink = node.sink;
    const recipe = sink?.placement && recipeForPlacement(sink.placement);
    if (!recipe?.inputs.length || !recipe.inputs.every(input => recipeRate(input.per_min) !== null)) continue;
    if (!inputDemandGroups.has(sink.placement.id)) inputDemandGroups.set(sink.placement.id, new Map());
    const itemGroups = inputDemandGroups.get(sink.placement.id);
    const recipeDemand = new Map();
    for (const input of recipe.inputs) {
      const item = input.item || input.name;
      recipeDemand.set(item, (recipeDemand.get(item) || 0) + recipeRate(input.per_min));
    }
    // Separate belts into one machine share its total demand instead of each claiming all of it.
    for (const [item, rate] of recipeDemand) {
      if (!itemGroups.has(item)) itemGroups.set(item, { rate, nodes: new Set() });
      itemGroups.get(item).nodes.add(node);
    }
  }
  const inputDemands = new Map();
  for (const itemGroups of inputDemandGroups.values()) for (const [item, group] of itemGroups) {
    for (const node of group.nodes) {
      if (!inputDemands.has(node)) inputDemands.set(node, new Map());
      const demand = inputDemands.get(node);
      demand.set(item, (demand.get(item) || 0) + group.rate / group.nodes.size);
    }
  }
  for (const node of order.slice().reverse()) {
    if (!node.cell) {
      if (isSplitter(node.placement.slug) && node.outputs.size &&
          [...node.outputs].every(output => output.demand instanceof Map)) {
        node.demand = new Map();
        for (const output of node.outputs) for (const [item, rate] of output.demand) {
          node.demand.set(item, (node.demand.get(item) || 0) + rate);
        }
      }
      continue;
    }
    if (node.next) {
      node.demand = node.next.demand;
      continue;
    }
    const distributor = node.sink?.placement && distributors.get(node.sink.placement.id);
    if (distributor) {
      node.demand = distributor.demand;
      continue;
    }
    node.demand = inputDemands.get(node);
  }
  for (const node of order) {
    node.processed = true;
    if (node.cell && node.demand) {
      for (const [item, rate] of node.rates) {
        node.rates.set(item, Math.min(rate, node.demand.get(item) || 0));
      }
    }
    if (node.belt?.kind === "underground") {
      const total = [...node.rates.values()].reduce((sum, rate) => sum + rate, 0);
      const capacity = beltCapacityOf(node.belt);
      if (total > capacity) for (const [item, rate] of node.rates) node.rates.set(item, rate * capacity / total);
    }
    if (!node.cell) {
      const splitter = isSplitter(node.placement.slug);
      const limit = splitter ? getMachine(node.placement.slug).capacity_per_min : null;
      const total = [...node.rates.values()].reduce((sum, rate) => sum + rate, 0);
      if (limit && total > limit) for (const [item, rate] of node.rates) node.rates.set(item, rate * limit / total);
      const allocations = new Map([...node.rates.keys()].map(item => [item, new Map()]));
      for (const item of node.rates.keys()) {
        let remaining = node.rates.get(item);
        let active = [...node.outputs].filter(output => !output.demand || (output.demand.get(item) || 0) > 0);
        while (active.length && remaining > 1e-8) {
          const share = remaining / active.length;
          const saturated = splitter ? active.filter(output =>
            output.demand && (output.demand.get(item) || 0) - (allocations.get(item).get(output) || 0) <= share + 1e-8) : [];
          if (!saturated.length) {
            for (const output of active) allocations.get(item).set(output, (allocations.get(item).get(output) || 0) + share);
            remaining = 0;
          } else {
            for (const output of saturated) {
              const capacity = (output.demand.get(item) || 0) - (allocations.get(item).get(output) || 0);
              allocations.get(item).set(output, (allocations.get(item).get(output) || 0) + capacity);
              remaining -= capacity;
            }
            active = active.filter(output => !saturated.includes(output));
          }
        }
      }
      for (const output of node.outputs) {
        for (const [item, rate] of allocations) {
          output.rates.set(item, (output.rates.get(item) || 0) + (rate.get(output) || 0));
        }
        output.unknown ||= node.unknown;
      }
      continue;
    }
    for (const next of node.flowNext) {
      if (!next.cell) {
        for (const [item, rate] of node.rates) {
          next.rates.set(item, (next.rates.get(item) || 0) + rate);
        }
        next.unknown ||= node.unknown;
        continue;
      }
      for (const [item, rate] of node.rates) {
        next.rates.set(item, (next.rates.get(item) || 0) + rate);
      }
      next.unknown ||= node.unknown;
    }
  }
  // Unknown supply (dock ports, un-fed containers) is backtracked from downstream demand,
  // minus what other known feeds already deliver at merges.
  for (const node of order.slice().reverse()) {
    if (!node.cell) {
      if (isSplitter(node.placement.slug) && node.outputs.size &&
          [...node.outputs].every(output => output.need)) {
        node.need = new Map();
        for (const output of node.outputs) for (const [item, rate] of output.need) {
          node.need.set(item, (node.need.get(item) || 0) + rate);
        }
      }
      continue;
    }
    const target = node.flowNext[0];
    if (!target) {
      node.need = node.demand;
      continue;
    }
    if (!target.need) continue;
    const others = target.incoming.filter(other => other !== node);
    const unknownFeeds = 1 + others.filter(other => other.unknown).length;
    node.need = new Map();
    for (const [item, rate] of target.need) {
      const known = others.filter(other => !other.unknown)
        .reduce((sum, other) => sum + (other.rates.get(item) || 0), 0);
      node.need.set(item, Math.max(0, rate - known) / unknownFeeds);
    }
  }
  // Demand beyond tunnel capacity cannot establish a feasible rate for an unknown source.
  for (const node of nodes.values()) {
    if (node.belt.kind !== "underground" || !node.unknown || !node.need ||
        [...node.need.values()].reduce((sum, rate) => sum + rate, 0) <= beltCapacityOf(node.belt)) continue;
    const queue = [node], visited = new Set();
    for (let index = 0; index < queue.length; index++) {
      const next = queue[index];
      if (visited.has(next)) continue;
      visited.add(next);
      if (next.unknown) next.need = null;
      queue.push(...next.flowNext);
    }
  }
  for (const node of nodes.values()) {
    // Cycles and their downstream tiles cannot be assigned a finite steady rate.
    if (!node.processed) node.unknown = true;
    if (node.unknown && node.processed && node.need?.size) {
      for (const [item, rate] of node.need) node.rates.set(item, Math.max(node.rates.get(item) || 0, rate));
      node.unknown = false;
      node.inferred = true;
    }
    node.total = [...node.rates.values()].reduce((sum, rate) => sum + rate, 0);
    node.capacity = beltCapacityOf(node.belt);
    node.target = node.demand ? Math.min(node.capacity, node.rates.size
      ? [...node.rates.keys()].reduce((sum, item) => sum + (node.demand.get(item) || 0), 0)
      : [...node.demand.values()].reduce((sum, rate) => sum + rate, 0)) : node.capacity;
    node.load = node.unknown || node.capacity === null ? "unknown" :
      node.total > node.capacity || node.demand &&
        [...node.rates].some(([item, rate]) => rate > (node.demand.get(item) || 0) + 1e-8) ? "above" :
      Math.abs(node.total - node.target) < 1e-8 ? "equal" : node.total < node.target ? "below" : "above";
  }
  return nodes;
}

function drawBelt(belt, ghost = false) {
  const cells = belt.cells;
  if (belt.kind === "underground") {
    const [first, second] = cells;
    svgNode("path", {
      d: `M${(first.x + 0.5) * TILE} ${(first.y + 0.5) * TILE} L${(second.x + 0.5) * TILE} ${(second.y + 0.5) * TILE}`,
      fill: "none", stroke: "#7690bd", "stroke-width": 1, "stroke-dasharray": "3 4",
      "data-symbol": "underground-link", opacity: ghost ? 0.5 : 0.8
    });
    cells.forEach((cell, index) => {
      drawBelt({ id: belt.id, tier: belt.tier, cells: [{ ...cell, direction: beltDirection(cells, index) }] });
      svgNode("rect", {
        x: cell.x * TILE + 1, y: cell.y * TILE + 1, width: TILE - 2, height: TILE - 2,
        fill: "none", stroke: selected?.type === "belt" && selected.id === belt.id ? "#c5e5ff" : "#7690bd",
        "stroke-width": 1.5, "data-symbol": index ? "underground-outlet" : "underground-inlet"
      });
    });
    return;
  }
  const invalid = ghost && (beltDraft ? draftBeltProblem(cells) : beltProblem(cells));
  ctx.save();
  ctx.globalAlpha = ghost ? 0.7 : 1;
  const active = selected?.type === "belt" && selected.id === belt.id;
  const connections = beltConnections(cells);
  const connected = new Set(connections.map(connection =>
    connection.room ? `room:${connection.room.id}` : `machine:${connection.placement.id}`)).size >= 2;
  const beltSymbols = svgNode("g", { "data-belt-id": belt.id ?? "preview",
    "data-connected": connected, opacity: ghost ? 0.7 : 1 });
  for (const cell of cells) {
    const node = beltFlow.get(beltCellKey(cell));
    if (!node || ghost && node.cell !== cell) continue;
    const colors = {
      unknown: ["#65502d", "#d5a649"], below: ["#515b65", "#a6afb8"],
      equal: ["#236044", "#51c889"], above: ["#833c43", "#e36b74"]
    };
    const palette = invalid ? ["#833c43", "#c95e68"] : colors[node.load];
    const x = (cell.x + 0.5) * TILE, y = (cell.y + 0.5) * TILE;
    for (const [layer, width] of [12, 8].entries()) {
      const points = [...node.neighbors].map(key => {
        const neighbor = beltFlow.get(key).cell;
        return { x: (cell.x + neighbor.x + 1) * TILE / 2,
          y: (cell.y + neighbor.y + 1) * TILE / 2 };
      });
      for (const port of node.ports) {
        const inset = layer === 0 ? 1 : 3;
        points.push({ x: port.x - port.dx * inset, y: port.y - port.dy * inset });
      }
      if (points.length < 2) {
        const [dx, dy] = points.length ? [Math.sign(x - points[0].x), Math.sign(y - points[0].y)]
          : [[1, 0], [0, 1], [-1, 0], [0, -1]][beltDirection(cells, cells.indexOf(cell))];
        points.push({ x: x + dx * width / 2, y: y + dy * width / 2 });
        if (points.length === 1) points.push({ x: x - dx * width / 2, y: y - dy * width / 2 });
      }
      const path = points.slice(1).map(point =>
        `M${points[0].x} ${points[0].y} L${x} ${y} L${point.x} ${point.y}`).join(" ");
      svgNode("path", {
        d: path, fill: "none", stroke: palette[layer], "stroke-width": width,
        "stroke-linecap": "butt", "stroke-linejoin": "round", "data-symbol": "belt-track",
        "data-cell": beltCellKey(cell), "data-load": node.load, opacity: ghost ? 0.7 : 1
      }, beltLayers[layer]);
    }
  }
  if (active) svgNode("path", {
    d: cells.map((cell, index) => `${index ? "L" : "M"}${(cell.x + 0.5) * TILE} ${(cell.y + 0.5) * TILE}`).join(" "),
    fill: "none", stroke: "#c5e5ff", "stroke-width": 1, "stroke-dasharray": "2 3",
    "data-symbol": "belt-selection"
  }, beltSymbols);
  for (let i = 0; i < cells.length; i++) {
    const cell = cells[i];
    const node = beltFlow.get(beltCellKey(cell));
    if (!node || ghost && node.cell !== cell) continue;
    const x = (cell.x + 0.5) * TILE, y = (cell.y + 0.5) * TILE;
    if (zoom >= BELT_RATE_ZOOM) {
      ctx.font = "bold 10px system-ui";
      const maxWidth = (TILE - 2) * zoom;
      const text = beltRateLabel(node, maxWidth);
      svgNode("text", {
        x: 0, y: 0, transform: `translate(${x} ${y}) scale(${1 / zoom})`,
        fill: invalid ? "#fff0f0" : "#302411", "font-weight": 700,
        "font-size": Math.min(10, 10 * maxWidth / ctx.measureText(text).width),
        "text-anchor": "middle", "dominant-baseline": "central",
        "data-symbol": "belt-rate", "data-cell": beltCellKey(cell)
      }, beltSymbols, text);
      continue;
    }
    const [dx, dy] = [[1, 0], [0, 1], [-1, 0], [0, -1]][beltDirection(cells, i)];
    // Higher belt tiers draw one chevron per tier.
    const tier = belt.tier || 1;
    const offsets = tier === 3 ? [-3, 0, 3] : tier === 2 ? [-1.5, 1.5] : [0];
    svgNode("path", {
      d: offsets.map(offset => {
        const cx = x + dx * offset, cy = y + dy * offset;
        return `M${cx - dx * 2 - dy * 3} ${cy - dy * 2 + dx * 3} L${cx + dx * 2} ${cy + dy * 2} L${cx - dx * 2 + dy * 3} ${cy - dy * 2 - dx * 3}`;
      }).join(" "),
      fill: "none", stroke: invalid ? "#fff0f0" : "#302411", "stroke-width": tier > 1 ? 1.2 : 1.5,
      opacity: ghost ? 0.7 : 1, "data-symbol": "belt-arrow", "data-tier": tier
    }, beltSymbols);
  }
  ctx.restore();
}

function drawStars() {
  ctx.fillStyle = "#080d19";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  for (let i = 0; i < 220; i++) {
    const x = (i * 197 + i * i * 13) % canvas.width;
    const y = (i * 109 + i * i * 7) % canvas.height;
    ctx.fillStyle = "#1c2838";
    ctx.fillRect(x, y, 1, 1);
  }
}

function drawRoom(room, ghost = false, invalid = ghost && !canAddRoom(room)) {
  const [w, h] = dimensions(room);
  ctx.save();
  ctx.translate(room.x * TILE, room.y * TILE);
  const rotation = room.rotation || 0;
  if (rotation === 1) ctx.translate(w * TILE, 0);
  if (rotation === 2) ctx.translate(w * TILE, h * TILE);
  if (rotation === 3) ctx.translate(0, h * TILE);
  ctx.rotate(rotation * Math.PI / 2);
  ctx.translate(-room.x * TILE, -room.y * TILE);
  const offsetX = rotation === 1 || rotation === 2 ? w * TILE : 0;
  const offsetY = rotation === 2 || rotation === 3 ? h * TILE : 0;
  const group = svgNode("g", {
    transform: `translate(${room.x * TILE + offsetX} ${room.y * TILE + offsetY}) rotate(${rotation * 90}) translate(${-room.x * TILE} ${-room.y * TILE})`,
    opacity: ghost ? 0.65 : 1
  });
  drawRoomBody({ ...room, rotation: 0 }, ghost,
    invalid, selected?.type === "room" && selected.id === room.id, group);
  ctx.restore();
}

const ROOM_NAME_MAX = 40;

function cleanRoomName(name) {
  return typeof name === "string" ? name.replace(/\s+/g, " ").trim().slice(0, ROOM_NAME_MAX) : "";
}

const ROOM_TEMPLATE_FORMAT = "main-sequence-room";

function copyPorts(owner) {
  return owner.disabledPorts?.length ? { disabledPorts: [...owner.disabledPorts] } : {};
}

function roomContains(room, x, y) {
  const [w, h] = dimensions(room);
  return x >= room.x && y >= room.y && x < room.x + w && y < room.y + h;
}

// Machines and belts lying entirely within a room's bounds; anything straddling an edge is skipped.
function roomContents(room, placementList = placements, beltList = belts) {
  const [w, h] = dimensions(room);
  const contents = { placements: [], belts: [], crossingPlacements: [], crossingBelts: [] };
  for (const p of placementList) {
    const [pw, ph] = machineFootprint(getMachine(p.slug), p.rotation);
    if (roomContains(room, p.x, p.y) && roomContains(room, p.x + pw - 1, p.y + ph - 1)) contents.placements.push(p);
    else if (p.x < room.x + w && p.x + pw > room.x && p.y < room.y + h && p.y + ph > room.y) contents.crossingPlacements.push(p);
  }
  for (const belt of beltList) {
    const count = belt.cells.filter(cell => roomContains(room, cell.x, cell.y)).length;
    if (count === belt.cells.length) contents.belts.push(belt);
    else if (count) contents.crossingBelts.push(belt);
  }
  contents.skipped = contents.crossingPlacements.length + contents.crossingBelts.length;
  return contents;
}

function roomRotationTurns(room, rotation) {
  return ((rotation - (room.rotation || 0)) % 4 + 4) % 4;
}

function transformRoomPoint(point, fromRoom, toRoom, turns) {
  let x = point.x - fromRoom.x, y = point.y - fromRoom.y;
  let [width, height] = dimensions(fromRoom);
  for (let i = 0; i < turns; i++) {
    [x, y] = [height - 1 - y, x];
    [width, height] = [height, width];
  }
  return { x: toRoom.x + x, y: toRoom.y + y };
}

function transformRoomPlacement(placement, fromRoom, toRoom, turns) {
  let [width, height] = machineFootprint(getMachine(placement.slug), placement.rotation);
  let x = placement.x - fromRoom.x, y = placement.y - fromRoom.y;
  let [roomWidth, roomHeight] = dimensions(fromRoom);
  for (let i = 0; i < turns; i++) {
    [x, y] = [roomHeight - y - height, x];
    [roomWidth, roomHeight] = [roomHeight, roomWidth];
    [width, height] = [height, width];
  }
  const staysAligned = ["research", "computational-research"].includes(placement.slug);
  return {
    ...placement,
    x: toRoom.x + x,
    y: toRoom.y + y,
    rotation: staysAligned ? (placement.rotation + turns) % 4 : placement.rotation
  };
}

function transformRoomBeltCells(cells, fromRoom, toRoom, turns, preserveFacing = true) {
  const directions = preserveFacing ? cells.map((_, index) => beltDirection(cells, index)) : null;
  const transformed = cells.map(cell => {
    const { direction, ...coordinates } = cell;
    return { ...coordinates, ...transformRoomPoint(cell, fromRoom, toRoom, turns) };
  });
  if (!preserveFacing) return transformed;
  for (let i = 0; i < transformed.length; i++) {
    if (directions[i] !== beltDirection(transformed, i)) transformed[i].direction = directions[i];
    else if (cells[i].direction !== undefined) transformed[i].direction = directions[i];
  }
  return transformed;
}

function roomMovePlanOnLevel(room, x, y, rotation, { rooms, placements, belts }) {
  const movedRoom = { ...room, x, y, rotation };
  const fail = problem => ({ room: movedRoom, problem });
  const turns = roomRotationTurns(room, rotation);
  if (x === room.x && y === room.y && turns === 0) {
    return { room: movedRoom, rooms, placements, belts, splitCount: 0, problem: null };
  }
  const remaining = rooms.filter(item => item.id !== room.id);
  const movedRooms = rooms.map(item => item.id === room.id ? movedRoom : item);
  if (!roomFits(movedRoom, remaining)) {
    return fail("Room would overlap or leave the field");
  }
  const contents = roomContents(room, placements, belts);
  if (contents.crossingPlacements.length) return fail("A machine crosses this room's boundary; move it first");
  if (contents.crossingBelts.some(belt => belt.kind === "underground")) {
    return fail("An underground belt crosses this room's boundary; remove it first");
  }
  const movedIds = new Set(contents.placements.map(p => p.id));
  const movedPlacements = placements.map(p => movedIds.has(p.id)
    ? transformRoomPlacement(p, room, movedRoom, turns) : p);
  const movedBelts = [];
  let temporaryId = -1, splitCount = 0;
  for (const belt of belts) {
    const inside = belt.cells.map(cell => roomContains(room, cell.x, cell.y));
    if (!inside.some(Boolean)) {
      movedBelts.push(belt);
      continue;
    }
    if (inside.every(Boolean)) {
      movedBelts.push({ ...belt, cells: transformRoomBeltCells(belt.cells, room, movedRoom, turns,
        belt.kind !== "underground") });
      continue;
    }
    splitCount++;
    for (let start = 0; start < belt.cells.length;) {
      let end = start + 1;
      while (end < belt.cells.length && inside[end] === inside[start]) end++;
      const cells = belt.cells.slice(start, end).map(cell => ({ ...cell }));
      for (let i = 0; i < cells.length; i++) {
        const direction = beltDirection(belt.cells, start + i);
        if (cells[i].direction === undefined && direction !== beltDirection(cells, i)) cells[i].direction = direction;
      }
      if (inside[start]) {
        const transformed = transformRoomBeltCells(cells, room, movedRoom, turns);
        cells.splice(0, cells.length, ...transformed);
      }
      movedBelts.push({ ...belt, id: start === 0 ? belt.id : temporaryId--, cells });
      start = end;
    }
  }
  if (movedPlacements.some(p => !canPlace(getMachine(p.slug), p.x, p.y, p.rotation, p.id, movedRooms, movedPlacements, movedBelts))) {
    return fail("Machines would overlap or leave usable tiles");
  }
  const checkedBelts = [];
  for (const belt of movedBelts) {
    if (placedBeltProblem(belt, movedRooms, movedPlacements, checkedBelts)) {
      return fail("Belts would overlap or leave usable tiles");
    }
    checkedBelts.push(belt);
  }
  return { room: movedRoom, rooms: movedRooms, placements: movedPlacements, belts: movedBelts, splitCount, problem: null };
}

function roomMovePlan(room, x, y, rotation = room.rotation || 0) {
  const levelPlans = [];
  const candidates = projectLevels().map(level => {
    const source = level.id === activeLevelId ? room : isElevator(room) && level.rooms.find(other => sameShaft(room, other));
    if (!source) return level;
    const plan = roomMovePlanOnLevel(source, x, y, rotation, level);
    levelPlans.push({ ...plan, levelId: level.id, levelName: level.name });
    return plan.problem ? level : { ...level, rooms: plan.rooms };
  });
  const activePlan = levelPlans.find(plan => plan.levelId === activeLevelId);
  const blocked = levelPlans.find(plan => plan.problem);
  if (blocked) return { ...activePlan, problem: `${blocked.levelName}: ${blocked.problem}` };
  if (!connectedLevels(candidates)) return { ...activePlan, problem: "Room would disconnect the station" };
  return { ...activePlan, levelPlans };
}

function applyRoomMovePlan(plan) {
  for (const change of plan.levelPlans) {
    const movedBelts = change.belts.map(belt => belt.id < 0 ? { ...belt, id: nextId++ } : belt);
    if (change.levelId === activeLevelId) {
      rooms = change.rooms;
      placements = change.placements;
      belts = movedBelts;
    } else {
      Object.assign(levels.find(level => level.id === change.levelId),
        { rooms: change.rooms, placements: change.placements, belts: movedBelts });
    }
  }
}

function roomTemplate(room, name) {
  const { placements: roomPlacements, belts: roomBelts, skipped } = roomContents(room);
  return {
    template: {
      format: ROOM_TEMPLATE_FORMAT, version: 1, name,
      room: { size: room.size, rotation: room.rotation || 0, ...(room.name ? { name: room.name } : {}), ...copyPorts(room) },
      placements: roomPlacements.map(p => ({ slug: p.slug, x: p.x - room.x, y: p.y - room.y, rotation: p.rotation,
        ...(p.recipe ? { recipe: p.recipe } : {}), ...copyPorts(p) })),
      belts: roomBelts.map(belt => ({ ...(belt.kind ? { kind: belt.kind } : {}), ...(belt.tier > 1 ? { tier: belt.tier } : {}),
        cells: belt.cells.map(cell => ({ x: cell.x - room.x, y: cell.y - room.y,
          ...(cell.direction === undefined ? {} : { direction: cell.direction }) })) }))
    },
    skipped
  };
}

function templateAt(template, x, y) {
  return {
    room: { ...template.room, x, y },
    placements: template.placements.map(p => ({ ...p, x: p.x + x, y: p.y + y })),
    belts: template.belts.map(belt => ({ ...belt, cells: belt.cells.map(cell => ({ ...cell, x: cell.x + x, y: cell.y + y })) }))
  };
}

function templateProblem(candidate, roomList = rooms, placementList = placements, beltList = belts) {
  if (!canAddRoom(candidate.room, roomList)) return "Rooms cannot overlap and must connect at matching openings";
  const allRooms = [...roomList, candidate.room], allPlacements = [...placementList], allBelts = [...beltList];
  for (const p of candidate.placements) {
    if (!canPlace(getMachine(p.slug), p.x, p.y, p.rotation, null, allRooms, allPlacements, beltList)) return "Saved machines do not fit here";
    allPlacements.push(p);
  }
  for (const belt of candidate.belts) {
    if (placedBeltProblem(belt, allRooms, allPlacements, allBelts)) return "Saved belts do not fit here";
    allBelts.push(belt);
  }
  return null;
}

function validTemplateCell(cell) {
  return cell && Number.isInteger(cell.x) && Number.isInteger(cell.y) &&
    (cell.direction === undefined || Number.isInteger(cell.direction) && cell.direction >= 0 && cell.direction <= 3);
}

// Validates an imported template and returns a clean copy; throws on invalid data.
function parseRoomTemplate(data) {
  if (!data || data.format !== ROOM_TEMPLATE_FORMAT || data.version !== 1) throw new Error("Not a saved room file");
  const name = cleanRoomName(data.name);
  const room = data.room;
  if (!name || !room || !roomTypes[room.size] || !Number.isInteger(room.rotation) || room.rotation < 0 || room.rotation > 3 ||
      room.name !== undefined && typeof room.name !== "string" || !validDisabledPorts(room) ||
      !Array.isArray(data.placements) || !Array.isArray(data.belts)) throw new Error("Invalid saved room");
  for (const p of data.placements) {
    const machine = p && getMachine(p.slug);
    if (!machine || machine.paired_endpoints || !Number.isInteger(p.x) || !Number.isInteger(p.y) ||
        !Number.isInteger(p.rotation) || p.rotation < 0 || p.rotation > 3 || !validDisabledPorts(p)) throw new Error("Invalid machine in saved room");
    if (p.recipe !== undefined && (!canAssignRecipe(p.slug) ||
        !recipes.some(recipe => recipe.machine === p.slug && recipe.name === p.recipe))) {
      throw new Error(`Unknown or incompatible recipe for ${machine.name}`);
    }
  }
  for (const belt of data.belts) {
    if (!belt || !Array.isArray(belt.cells) || !belt.cells.length || !belt.cells.every(validTemplateCell) ||
        belt.kind !== undefined && belt.kind !== "underground" ||
        belt.tier !== undefined && (!tierInfo(belt.tier) || belt.kind === "underground" && !undergroundInfo(belt.tier))) {
      throw new Error("Invalid belt in saved room");
    }
  }
  const template = {
    format: ROOM_TEMPLATE_FORMAT, version: 1, name,
    room: { size: room.size, rotation: room.rotation, ...(cleanRoomName(room.name) ? { name: cleanRoomName(room.name) } : {}), ...copyPorts(room) },
    placements: data.placements.map(p => ({ slug: p.slug, x: p.x, y: p.y, rotation: p.rotation,
      ...(p.recipe ? { recipe: p.recipe } : {}), ...copyPorts(p) })),
    belts: data.belts.map(belt => ({ ...(belt.kind ? { kind: belt.kind } : {}), ...(belt.tier > 1 ? { tier: belt.tier } : {}),
      cells: belt.cells.map(cell => ({ x: cell.x, y: cell.y, ...(cell.direction === undefined ? {} : { direction: cell.direction }) })) }))
  };
  if (templateProblem(templateAt(template, 0, 0), [], [], [])) throw new Error("Saved room contents do not fit inside it");
  return template;
}

// Drawn on the canvas after room floors and before machines, so machine bodies cover it.
function drawRoomName(room) {
  if (!room.name) return;
  const [w, h] = dimensions(room);
  const maxWidth = w * TILE * 0.85;
  let size = Math.min(h * TILE * 0.3, 72);
  ctx.save();
  ctx.font = `bold ${size}px system-ui`;
  const measured = ctx.measureText(room.name).width;
  if (measured > maxWidth) size = Math.max(8, size * maxWidth / measured);
  ctx.font = `bold ${size}px system-ui`;
  ctx.fillStyle = "#d3d8df";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(room.name, (room.x + w / 2) * TILE, (room.y + h / 2) * TILE, maxWidth);
  ctx.restore();
}

function miningDroneShape(type) {
  const width = type.body_width_tiles, length = type.body_length_tiles;
  const left = (type.dimensions[0] - width) / 2;
  return { left, right: left + width, bottom: 1 + length, length };
}

function drawMiningDroneBay(room, type, group) {
  const { left, right, bottom } = miningDroneShape(type);
  const accent = type.tier === 2 ? "#96c9ff" : "#62dbe8";
  ctx.save();
  ctx.translate(room.x * TILE, room.y * TILE);
  ctx.scale(TILE, TILE);
  ctx.beginPath();
  ctx.moveTo(left + 2, 1);
  ctx.lineTo(right - 2, 1);
  ctx.quadraticCurveTo(right, 1, right, 3);
  ctx.lineTo(right, bottom - 3);
  ctx.quadraticCurveTo(right, bottom, right - 3, bottom);
  ctx.lineTo(left + 3, bottom);
  ctx.quadraticCurveTo(left, bottom, left, bottom - 3);
  ctx.lineTo(left, 3);
  ctx.quadraticCurveTo(left, 1, left + 2, 1);
  ctx.closePath();
  ctx.fillStyle = "#174958";
  ctx.fill();
  ctx.strokeStyle = accent;
  ctx.lineWidth = 0.18;
  ctx.stroke();
  ctx.restore();

  drawMiningDroneDetails(type, group, `translate(${room.x * TILE} ${room.y * TILE}) scale(${TILE})`);
}

function drawMiningDroneDetails(type, group, transform) {
  const { left, right, bottom, length } = miningDroneShape(type);
  const accent = type.tier === 2 ? "#96c9ff" : "#62dbe8";
  const bay = svgNode("g", {
    transform,
    "data-symbol": "mining-drone-bay", "data-tier": type.tier
  }, group);
  svgNode("path", {
    d: `M5.5 1 V3 H10.5 V1 M${left + 0.5} ${bottom - 2.5} Q8 ${bottom + 0.5} ${right - 0.5} ${bottom - 2.5}`,
    fill: "none", stroke: accent, "stroke-width": 0.12
  }, bay);
  for (const x of [left + 0.7, right - 3.4]) {
    svgNode("rect", {
      x, y: 4, width: 2.7, height: length - 5, rx: 0.8,
      fill: "#10323f", stroke: "#4094a7", "stroke-width": 0.13
    }, bay);
    const drone = svgNode("g", { transform: `translate(${x + 1.35} ${1 + length / 2})`, "data-symbol": "mining-drone" }, bay);
    svgNode("path", {
      d: "M-0.8 -0.65 H0.8 L1 0.3 L0.5 0.8 H-0.5 L-1 0.3 Z M-0.5 -0.9 V-0.5 M0.5 -0.9 V-0.5",
      fill: "#315965", stroke: accent, "stroke-width": 0.1
    }, drone);
  }
  svgNode("path", {
    d: `M6 4 H10 V${bottom - 2.5} L8 ${bottom - 1.5} L6 ${bottom - 2.5} Z`,
    fill: "#256374", stroke: "#4ca6b7", "stroke-width": 0.12
  }, bay);
  for (const x of [7, 9]) {
    svgNode("circle", { cx: x, cy: 5.3, r: 0.42, fill: "#153945", stroke: accent, "stroke-width": 0.1 }, bay);
  }
  svgNode("text", {
    x: 8, y: bottom - 3.5, fill: accent, "font-size": 0.8,
    "font-family": "system-ui", "font-weight": "bold", "text-anchor": "middle"
  }, bay, `MK${type.tier}`);
}

const CONTROL_CENTER_SHAPE = { x: 8, y: 9, radius: 6.5, halfEntrance: 3 };
const CONTROL_CENTER_ARC = -Math.acos(CONTROL_CENTER_SHAPE.halfEntrance / CONTROL_CENTER_SHAPE.radius);
const DOCK_OUTLINE = [
  [5, 0], [11, 0], [11, 1], [11.4, 1], [11.8, 1.5], [11.8, 4], [11.4, 4.5],
  [9.6, 4.5], [9.6, 7.2], [12.5, 7.2], [13.5, 8.2], [13.5, 13.8], [12.5, 14.8],
  [3.5, 14.8], [2.5, 13.8], [2.5, 8.2], [3.5, 7.2], [6.4, 7.2], [6.4, 4.5],
  [4.6, 4.5], [4.2, 4], [4.2, 1.5], [4.6, 1], [5, 1]
];
const SPACEPORT_OUTLINE = [
  ...DOCK_OUTLINE.slice(0, 3), [15.6, 1], [16, 1.5], [16, 4], [15.6, 4.5],
  ...DOCK_OUTLINE.slice(7, 19), [0.4, 4.5], [0, 4], [0, 1.5], [0.4, 1], [5, 1]
];
const SPACEPORT_EXPANSION_OUTLINE = [
  [0, 1.5], [0.4, 1], [15.6, 1], [16, 1.5], [16, 4], [15.6, 4.5],
  [0.4, 4.5], [0, 4]
];

function controlCenterPath(room) {
  const { x, y, radius, halfEntrance } = CONTROL_CENTER_SHAPE;
  const cx = (room.x + x) * TILE, cy = (room.y + y) * TILE;
  const angle = CONTROL_CENTER_ARC;
  ctx.beginPath();
  ctx.moveTo(cx - halfEntrance * TILE, room.y * TILE);
  ctx.lineTo(cx + halfEntrance * TILE, room.y * TILE);
  ctx.lineTo(cx + halfEntrance * TILE, cy + Math.sin(angle) * radius * TILE);
  ctx.arc(cx, cy, radius * TILE, angle, Math.PI - angle);
  ctx.closePath();
}

function roomOutlinePath(room, outline) {
  ctx.save();
  ctx.translate(room.x * TILE, room.y * TILE);
  ctx.scale(TILE, TILE);
  ctx.beginPath();
  ctx.moveTo(...outline[0]);
  for (const point of outline.slice(1)) ctx.lineTo(...point);
  ctx.closePath();
  ctx.restore();
}

function dockPath(room) { roomOutlinePath(room, DOCK_OUTLINE); }

function drawDockDetails(group, transform, portWidth = 6.8) {
  const dock = svgNode("g", { transform, "data-symbol": "dock" }, group);
  const left = (16 - portWidth) / 2, right = 16 - left;
  svgNode("path", {
    d: `M${left} 1.5 H${right} V3.9 L${right - 0.4} 4.2 H${left + 0.4} L${left} 3.9 Z`,
    fill: "#3e5967", stroke: "#9bb6c3", "stroke-width": 0.12, "data-symbol": "port-deck"
  }, dock);
  svgNode("path", {
    d: "M6.9 4.2 H9.1 V7.7 H6.9 Z M7.45 4.5 V7.4 M8.55 4.5 V7.4",
    fill: "#304954", stroke: "#88aebd", "stroke-width": 0.12
  }, dock);
  svgNode("path", {
    d: "M3.3 8.2 L4 7.6 H12 L12.7 8.2 V13.8 L12 14.4 H4 L3.3 13.8 Z",
    fill: "#314d5b", stroke: "#7aa3b3", "stroke-width": 0.12
  }, dock);
  const ship = svgNode("svg", {
    x: 2.7, y: 7.6, width: 10.6, height: 6.8, viewBox: "0 0 10.6 6.8",
    overflow: "hidden", "data-symbol": "ship"
  }, dock);
  svgNode("path", {
    d: "M1.1 1.1 Q2.8 0.5 5.2 0.8 L7.2 1.6 V2.4 H9.5 L10.4 2.8 V3.9 L9.5 4.4 H7.2 V5.2 L5.2 6 Q2.8 6.3 1.1 5.7 L2.2 4.4 H1.4 Q0.2 4.3 0.2 3.4 Q0.2 2.5 1.4 2.4 H2.2 Z",
    fill: "#547985", stroke: "#a3c4cf", "stroke-width": 0.13
  }, ship);
  svgNode("path", {
    d: "M1.3 1.3 Q2.9 0.9 5 1.1 L6.4 1.7 L5.2 2.3 H2.4 Z M1.3 5.5 L2.4 4.5 H5.2 L6.4 5.1 L5 5.7 Q2.9 5.9 1.3 5.5 Z",
    fill: "#385d6b", stroke: "#83afbd", "stroke-width": 0.1
  }, ship);
  svgNode("path", {
    d: "M2.5 2 H5.6 V4.8 H2.5 Z M5.7 1.7 H8.3 L8.8 2.2 V4.6 L8.3 5.1 H5.7 Z",
    fill: "#668c98", stroke: "#b1d0d8", "stroke-width": 0.12
  }, ship);
  svgNode("path", {
    d: "M2.5 4.55 H8.7 M5.7 1.9 V4.9 M8.8 2.6 H9.9 V4 H8.8",
    fill: "none", stroke: "#284450", "stroke-width": 0.16
  }, ship);
  svgNode("circle", {
    cx: 1.3, cy: 3.4, r: 0.45, fill: "#294b58", stroke: "#a0c8d3", "stroke-width": 0.1
  }, ship);
}

function drawControlCenterDetails(group, transform) {
  const center = svgNode("g", { transform, "data-symbol": "control-center" }, group);
  svgNode("path", { d: "M5.5 0.4 H10.5 V3.5 H5.5 Z", fill: "#62727c",
    stroke: "#a6bdc9", "stroke-width": 0.12, "data-symbol": "control-entrance" }, center);
  svgNode("circle", { cx: 8, cy: 9, r: 5.3, fill: "#384d59",
    stroke: "#a6bdc9", "stroke-width": 0.12 }, center);
  svgNode("circle", { cx: 8, cy: 9, r: 4.1, fill: "#637b85",
    stroke: "#1d303c", "stroke-width": 0.25 }, center);
  svgNode("circle", { cx: 8, cy: 9, r: 3.2, fill: "#435d6b",
    stroke: "#93bdca", "stroke-width": 0.13 }, center);
  svgNode("path", { d: "M8 6.9 V8.1 M6.8 9.6 L8 8.3 L9.2 9.6 M6.8 10.1 H9.2",
    fill: "none", stroke: "#bdd5dc", "stroke-width": 0.18, "stroke-linecap": "round" }, center);
}

function drawSpaceportDetails(type, group, transform) {
  const expansion = type.kind === "spaceport-expansion";
  if (!expansion) drawDockDetails(group, transform, 14.8);
  const port = svgNode("g", { transform, "data-symbol": type.kind }, group);
  if (expansion) {
    svgNode("rect", { x: 0.6, y: 1.5, width: 14.8, height: 2.7, rx: 0.3,
      fill: "#3e5967", stroke: "#9bb6c3", "stroke-width": 0.12, "data-symbol": "port-deck" }, port);
    svgNode("path", { d: "M0 2 H16 M0 3.7 H16",
      fill: "none", stroke: "#88aebd", "stroke-width": 0.12 }, port);
  } else {
    const crane = svgNode("g", { "data-symbol": "spaceport-crane" }, port);
    svgNode("rect", { x: 11.6, y: 2, width: 2, height: 1.8, rx: 0.3,
      fill: "#374955", stroke: "#d4bd7a", "stroke-width": 0.15 }, crane);
    svgNode("path", { d: "M12.6 3.2 V1.8 H4 V2.6 H11.8 V3.2 Z",
      fill: "#bc9b50", stroke: "#f0d48b", "stroke-width": 0.15 }, crane);
    svgNode("path", { d: "M4.6 2.6 V4.6 L5.3 5 L6 4.6 M6 1.8 L7 2.6 L8 1.8 L9 2.6 L10 1.8",
      fill: "none", stroke: "#ead49d", "stroke-width": 0.18 }, crane);
  }
}

function drawRoomBody(room, ghost, invalid, isSelected, group) {
  const [w, h] = dimensions(room);
  const type = roomTypes[room.size];
  ctx.save();
  if (ghost) ctx.globalAlpha = 0.65;
  const special = type.buildable === false;
  if (!special) for (let y = room.y; y < room.y + h; y++) for (let x = room.x; x < room.x + w; x++) {
    const tile = roomTile(room, x, y);
    ctx.fillStyle = tile === "opening" || tile === "floor" ? "#ffffff" : tile === "shaft" ? "#263a4d" : "#0a0d12";
    ctx.fillRect(x * TILE, y * TILE, TILE, TILE);
    ctx.strokeStyle = tile === "wall" ? "#242d39" : "#f1f3f5";
    ctx.strokeRect(x * TILE + 0.5, y * TILE + 0.5, TILE - 1, TILE - 1);
  }
  if (special && !isSpaceportExpansion(room)) {
    ctx.fillStyle = "#808080";
    ctx.fillRect((room.x + 5) * TILE, room.y * TILE, 6 * TILE, TILE);
  }
  if (type.kind === "elevator") {
    const elevator = svgNode("g", {
      transform: `translate(${room.x * TILE} ${room.y * TILE}) scale(${TILE})`,
      "data-symbol": "elevator"
    }, group);
    svgNode("rect", { x: 1, y: 1, width: 14, height: 14, fill: "#263a4d" }, elevator);
    svgNode("rect", { x: 2, y: 2, width: 12, height: 12, rx: 1,
      fill: "#344e63", stroke: "#839fb8", "stroke-width": 0.15 }, elevator);
    svgNode("path", { d: "M3 3 L5 5 M13 3 L11 5 M3 13 L5 11 M13 13 L11 11 M8 3 V13",
      fill: "none", stroke: "#66869e", "stroke-width": 0.15 }, elevator);
    svgNode("path", { d: "M5.5 10 V6 M4.3 7.2 L5.5 6 L6.7 7.2 M10.5 6 V10 M9.3 8.8 L10.5 10 L11.7 8.8",
      fill: "none", stroke: "#d0e7f7", "stroke-width": 0.35,
      "stroke-linecap": "round", "stroke-linejoin": "round" }, elevator);
    svgNode("text", { x: 8, y: 12.5, fill: "#d0e7f7", "font-size": 0.8,
      "text-anchor": "middle" }, elevator, "ELEVATOR");
  } else if (type.kind === "dock") {
    dockPath(room);
    ctx.fillStyle = "#526c78";
    ctx.fill();
    ctx.strokeStyle = "#8da5c3";
    ctx.stroke();
    drawDockDetails(group, `translate(${room.x * TILE} ${room.y * TILE}) scale(${TILE})`);
  } else if (type.kind === "mining-drones") {
    drawMiningDroneBay(room, type, group);
  } else if (type.kind === "spaceport" || type.kind === "spaceport-expansion") {
    roomOutlinePath(room, type.kind === "spaceport" ? SPACEPORT_OUTLINE : SPACEPORT_EXPANSION_OUTLINE);
    ctx.fillStyle = "#526c78";
    ctx.fill();
    ctx.strokeStyle = "#8da5c3";
    ctx.stroke();
    drawSpaceportDetails(type, group, `translate(${room.x * TILE} ${room.y * TILE}) scale(${TILE})`);
  } else if (type.kind === "control-center") {
    ctx.fillStyle = "#808080";
    controlCenterPath(room);
    ctx.fill();
    ctx.strokeStyle = "#8da5c3";
    ctx.stroke();
    drawControlCenterDetails(group, `translate(${room.x * TILE} ${room.y * TILE}) scale(${TILE})`);
  }
  for (const portX of type.ports || []) {
    const x = (room.x + portX) * TILE, y = room.y * TILE;
    const enabled = portEnabled(room, portX);
    svgNode("rect", { x: x + 1, y: y + 1, width: 14, height: 14, fill: "#ffffff" }, group);
    svgNode("path", { d: `M${x + 8} ${y + 12} V${y + 4} M${x + 4} ${y + 8} L${x + 8} ${y + 4} L${x + 12} ${y + 8}`,
      fill: "none", stroke: enabled ? "#1f8f5a" : "#c8323f", "stroke-width": 2, "data-symbol": "dock-arrow",
      "data-port-key": portX, "data-port-enabled": enabled }, group);
  }
  if (ghost || isSelected) {
    ctx.strokeStyle = invalid ? "#ff7575" : "#8bc5ff";
    ctx.lineWidth = 3;
    if (type.kind === "dock") {
      dockPath(room);
      ctx.stroke();
    } else if (type.kind === "spaceport" || type.kind === "spaceport-expansion") {
      roomOutlinePath(room, type.kind === "spaceport" ? SPACEPORT_OUTLINE : SPACEPORT_EXPANSION_OUTLINE);
      ctx.stroke();
    } else if (type.kind === "control-center") {
      controlCenterPath(room);
      ctx.stroke();
    } else {
      ctx.strokeRect(room.x * TILE + 1.5, room.y * TILE + 1.5, w * TILE - 3, h * TILE - 3);
    }
  }
  ctx.restore();
}

function machinePath(x, y, width, height, cut) {
  ctx.beginPath();
  ctx.moveTo(x + cut, y);
  ctx.lineTo(x + width - cut, y);
  ctx.lineTo(x + width, y + cut);
  ctx.lineTo(x + width, y + height - cut);
  ctx.lineTo(x + width - cut, y + height);
  ctx.lineTo(x + cut, y + height);
  ctx.lineTo(x, y + height - cut);
  ctx.lineTo(x, y + cut);
  ctx.closePath();
}

function fitLabel(text, maxWidth) {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let shortened = text;
  while (shortened && ctx.measureText(`${shortened}...`).width > maxWidth) shortened = shortened.slice(0, -1);
  return shortened ? `${shortened}...` : "";
}

function productLines(text, maxWidth, maxLines = 2) {
  if (maxLines === 1) return [fitLabel(text, maxWidth)];
  const words = text.split(/\s+/);
  const lines = [];
  let line = "";
  for (let i = 0; i < words.length; i++) {
    const candidate = line ? `${line} ${words[i]}` : words[i];
    if (line && ctx.measureText(candidate).width > maxWidth) {
      lines.push(fitLabel(line, maxWidth));
      line = words[i];
      if (lines.length === maxLines - 1) {
        lines.push(fitLabel(words.slice(i).join(" "), maxWidth));
        return lines;
      }
    } else line = candidate;
  }
  if (line) lines.push(fitLabel(line, maxWidth));
  return lines;
}

function recipeLabelLines(recipe, maxWidth, maxLines) {
  const names = recipe.outputs.map(item => item.name || item.item).join(" + ");
  const withRates = recipe.outputs.map(item =>
    `${item.name || item.item}${item.per_min == null ? "" : ` ${item.per_min}`}`).join(" + ");
  const lines = productLines(withRates, maxWidth, maxLines);
  return lines.join(" ") === withRates ? lines : productLines(names, maxWidth, maxLines);
}

function drawMachine(placement, ghost = false, valid = true) {
  const machine = getMachine(placement.slug);
  const [w, h] = machineFootprint(machine, placement.rotation);
  // Splitters are full-tile squares so the body between ports stays easy to click.
  const square = isSplitter(machine.slug), inset = square ? 1 : 2;
  const x = placement.x * TILE + inset, y = placement.y * TILE + inset;
  const width = w * TILE - inset * 2, height = h * TILE - inset * 2;
  const cut = isContainer(machine) || square ? 0 : Math.min(TILE * 0.7, width / 4, height / 4);
  ctx.save();
  if (ghost) ctx.globalAlpha = 0.8;
  machinePath(x, y, width, height, cut);
  const active = selected?.type === "machine" && selected.id === placement.id;
  const colors = { assembler: "#334e68", refinery: "#315b5b", reactor: "#4b4667", container: "#465568",
    "enrichment-chamber": "#4f5a34", "splitter-mk-2": "#2c6670", "belt-balancer-mk-2": "#2c6670",
    "splitter-mk-3": "#5e3f72", "belt-balancer-mk-3": "#5e3f72" };
  ctx.fillStyle = !valid ? "#a74747" : active ? "#285e96" : colors[isContainer(machine) ? "container" : machine.slug] || "#334e68";
  ctx.fill();
  ctx.strokeStyle = !valid ? "#ffaaaa" : ghost || active ? "#67b8ff" : "#203246";
  ctx.lineWidth = ghost || active ? 2 : 1;
  ctx.stroke();
  ctx.fillStyle = "#ffffff";
  ctx.font = "bold 11px system-ui";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const recipe = recipeForPlacement(placement);
  const labelWidth = Math.max(machine.compact_label ? 12 : 0, width - 12);
  const name = ctx.measureText(machine.name).width <= labelWidth * zoom ? machine.name
    : machine.compact_label || (machine.slug === "container" ? "C" : machine.slug === "refinery" ? "Ref." : machine.name);
  const centerX = (placement.x + w / 2) * TILE, centerY = (placement.y + h / 2) * TILE;
  const group = svgNode("g", { opacity: ghost ? 0.8 : 1, "data-machine-id": placement.id ?? "preview" });
  const labels = svgNode("g", { transform: `translate(${centerX} ${centerY}) scale(${1 / zoom})`,
    "data-symbol": "machine-label" }, group);
  ctx.font = "10px system-ui";
  const lines = recipe ? recipeLabelLines(recipe, labelWidth * zoom,
    Math.max(1, Math.min(3, Math.floor((height * zoom - 26) / 11)))) : [];
  const nameY = -lines.length * 11 / 2;
  ctx.font = "bold 11px system-ui";
  svgNode("text", { x: 0, y: nameY, fill: "#ffffff",
    "font-size": 11, "font-weight": 700, "text-anchor": "middle", "dominant-baseline": "central" },
  labels, fitLabel(name, labelWidth * zoom));
  if (recipe) {
    ctx.font = "10px system-ui";
    ctx.fillStyle = "#d5e5f2";
    lines.forEach((line, index) => svgNode("text", { x: 0, y: nameY + 12 + index * 11,
      fill: "#d5e5f2", "font-size": 10, "text-anchor": "middle", "dominant-baseline": "central" }, labels, line));
  }
  const faces = { north: [0, -1], east: [1, 0], south: [0, 1], west: [-1, 0] };
  for (const { x: px, y: py, role, side, key } of placementPorts(machine, placement.rotation)) {
    const portX = (placement.x + px + 0.5) * TILE, portY = (placement.y + py + 0.5) * TILE;
    const [dx, dy] = faces[side];
    // Marker sits just inside the machine face: green when enabled, red when turned off.
    const cx = side === "east" ? x + width - 3 : side === "west" ? x + 3 : portX;
    const cy = side === "south" ? y + height - 3 : side === "north" ? y + 3 : portY;
    const enabled = portEnabled(placement, key);
    const attributes = { fill: enabled ? "#51c889" : "#e36b74", stroke: "#10141b", "stroke-width": 0.5,
      "data-symbol": "machine-port", "data-port-key": key, "data-port-enabled": enabled,
      ...(role ? { "data-port-role": role } : {}) };
    if (role) {
      // Triangles point out of output ports and into input ports.
      const sign = role === "output" ? 1 : -1, tx = dx * sign, ty = dy * sign;
      const tip = [cx + tx * 2.5, cy + ty * 2.5], base = [cx - tx * 2, cy - ty * 2];
      svgNode("path", { ...attributes, d: `M${tip[0]} ${tip[1]} L${base[0] - ty * 3} ${base[1] - tx * 3} L${base[0] + ty * 3} ${base[1] + tx * 3} Z` }, group);
    } else {
      svgNode("rect", { ...attributes, x: cx - (dx ? 1.5 : 3), y: cy - (dy ? 1.5 : 3),
        width: dx ? 3 : 6, height: dy ? 3 : 6, rx: 1 }, group);
    }
  }
  ctx.restore();
}

function draw() {
  symbols.replaceChildren();
  drawStars();
  for (const room of rooms) drawRoom(room);
  if (preview?.type === "room") drawRoom(preview.room, true, Boolean(preview.plan.problem));
  const draggedRoom = drag?.type === "room" && drag.moved && drag.plan
    ? rooms.find(room => room.id === drag.id) : null;
  const roomPreview = draggedRoom && (drag.x !== draggedRoom.x || drag.y !== draggedRoom.y) ? drag.plan : null;
  if (roomPreview) drawRoom(roomPreview.room, true, Boolean(roomPreview.problem));
  for (const room of rooms) drawRoomName(room);
  if (roomPreview) drawRoomName(roomPreview.room);
  const visibleBelts = belts.filter(belt => belt.id !== beltDraft?.sourceId);
  const draft = beltDraft || (preview?.type === "belt" ? preview : null);
  if (draft) {
    const cells = draft.cells.filter(cell => !visibleBelts.some(belt =>
      belt.cells.some(other => other.x === cell.x && other.y === cell.y)));
    if (cells.length) visibleBelts.push({ ...draft, cells });
  }
  beltFlow = beltNetwork(visibleBelts);
  beltLayers = [svgNode("g", { "data-layer": "belt-outlines" }), svgNode("g", { "data-layer": "belt-fills" })];
  for (const belt of belts) if (belt.id !== beltDraft?.sourceId) drawBelt(belt);
  if (beltDraft) drawBelt(beltDraft, true);
  else if (preview?.type === "belt") drawBelt(preview, true);
  for (const placement of placements) {
    if (drag?.type !== "machine" || drag.id !== placement.id) drawMachine(placement);
  }
  if (roomPreview) {
    const turns = roomRotationTurns(draggedRoom, roomPreview.room.rotation);
    const ghostBelts = svgNode("g", { opacity: 0.65, "data-symbol": "room-move-belts" });
    for (const belt of belts) for (const cell of belt.cells) if (roomContains(draggedRoom, cell.x, cell.y)) {
      const moved = transformRoomPoint(cell, draggedRoom, roomPreview.room, turns);
      svgNode("rect", { x: moved.x * TILE + 3, y: moved.y * TILE + 3,
        width: TILE - 6, height: TILE - 6, fill: roomPreview.problem ? "#e36b74" : "#67b8ff" }, ghostBelts);
    }
    for (const p of roomContents(draggedRoom).placements) {
      drawMachine(transformRoomPlacement(p, draggedRoom, roomPreview.room, turns),
        true, !roomPreview.problem);
    }
  }
  if (drag?.type === "machine") {
    const placement = placements.find(p => p.id === drag.id);
    if (placement) {
      const ghost = { ...placement, x: drag.x, y: drag.y };
      drawMachine(ghost, true, canPlace(getMachine(ghost.slug), ghost.x, ghost.y, ghost.rotation, ghost.id));
    }
  } else if (!drag && preview?.type === "machine") {
    const p = preview.placement;
    drawMachine(p, true, canPlace(getMachine(p.slug), p.x, p.y, p.rotation));
  } else if (!drag && preview?.type === "underground") {
    for (const cell of preview.cells) svgNode("rect", {
      x: cell.x * TILE + 1, y: cell.y * TILE + 1, width: TILE - 2, height: TILE - 2,
      fill: "none", stroke: preview.problem ? "#e36b74" : "#67b8ff",
      "stroke-width": 2, "data-symbol": "underground-preview"
    });
  }
  if (undergroundStart) svgNode("rect", {
    x: undergroundStart.x * TILE + 1, y: undergroundStart.y * TILE + 1, width: TILE - 2, height: TILE - 2,
    fill: "#7690bd55", stroke: "#67b8ff", "data-symbol": "underground-start"
  });
  updateBuildCost();
  if (isoMode) drawIsometric();
}

const isoView = document.getElementById("iso-view");
const ISO_LEVEL_RISE = 10;
const ISO_SLAB = 4;
const ISO_MACHINE_HEIGHT = 2.5;
const ISO_LEVEL_COLORS = ["#4d6f99", "#4f8a78", "#8a6f4f", "#7a5a8f", "#8f5a64", "#5f8a4a"];
let isoMode = false;
let isoTurn = 0;
let isoSpacing = 0;
let isoFade = false;

function turnPoint(x, y, width, height, turn) {
  if (turn === 1) return [height - y, x];
  if (turn === 2) return [width - x, height - y];
  if (turn === 3) return [y, width - x];
  return [x, y];
}

function isoRect(x, y, w, h) {
  const corners = [[x, y], [x + w, y], [x, y + h], [x + w, y + h]]
    .map(([px, py]) => turnPoint(px, py, FIELD_WIDTH, FIELD_HEIGHT, isoTurn));
  const xs = corners.map(c => c[0]), ys = corners.map(c => c[1]);
  return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
}

function isoPoint(x, y, z) {
  return [(x - y) * TILE * 0.866, (x + y) * TILE * 0.5 - z * TILE];
}

function isoPoly(points, attributes, parent, bounds) {
  const projected = points.map(([x, y, z]) => isoPoint(x, y, z));
  for (const [px, py] of projected) {
    bounds.minX = Math.min(bounds.minX, px); bounds.maxX = Math.max(bounds.maxX, px);
    bounds.minY = Math.min(bounds.minY, py); bounds.maxY = Math.max(bounds.maxY, py);
  }
  return svgNode("polygon", { points: projected.map(p => p.map(v => v.toFixed(1)).join(",")).join(" "), ...attributes }, parent);
}

function shade(hex, factor) {
  const value = parseInt(hex.slice(1), 16);
  const channel = shift => Math.max(0, Math.min(255, Math.round(((value >> shift) & 255) * factor)));
  return `#${[16, 8, 0].map(channel).map(c => c.toString(16).padStart(2, "0")).join("")}`;
}

// The viewer looks toward -x/-y, so only the top, +x and +y faces are visible.
function isoBox({ x0, x1, y0, y1 }, z0, z1, color, parent, bounds, extra = {}) {
  const box = svgNode("g", extra, parent);
  const stroke = { stroke: shade(color, 0.55), "stroke-width": 0.6, "stroke-linejoin": "round" };
  isoPoly([[x1, y0, z1], [x1, y1, z1], [x1, y1, z0], [x1, y0, z0]], { fill: shade(color, 0.7), ...stroke }, box, bounds);
  isoPoly([[x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]], { fill: shade(color, 0.85), ...stroke }, box, bounds);
  isoPoly([[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], { fill: color, ...stroke }, box, bounds);
  return box;
}

function controlCenterOutline() {
  const { x, y, radius, halfEntrance } = CONTROL_CENTER_SHAPE;
  const start = CONTROL_CENTER_ARC, end = Math.PI - start;
  return [[x - halfEntrance, 0], [x + halfEntrance, 0], ...Array.from({ length: 41 }, (_, i) => {
    const angle = start + (end - start) * i / 40;
    return [x + radius * Math.cos(angle), y + radius * Math.sin(angle)];
  })];
}

function miningDroneOutline(type) {
  const { left, right, bottom } = miningDroneShape(type);
  const points = [[5, 0], [11, 0], [11, 1], [right - 2, 1]];
  const curve = (cx, cy, x, y) => {
    const [sx, sy] = points.at(-1);
    for (let i = 1; i <= 8; i++) {
      const t = i / 8, u = 1 - t;
      points.push([u * u * sx + 2 * u * t * cx + t * t * x,
        u * u * sy + 2 * u * t * cy + t * t * y]);
    }
  };
  curve(right, 1, right, 3);
  points.push([right, bottom - 3]);
  curve(right, bottom, right - 3, bottom);
  points.push([left + 3, bottom]);
  curve(left, bottom, left, bottom - 3);
  points.push([left, 3]);
  curve(left, 1, left + 2, 1);
  points.push([5, 1]);
  return points;
}

function drawIsoRoom(room, rect, z, color, parent, bounds) {
  const type = roomTypes[room.size], kind = type.kind;
  const elevator = isElevator(room);
  const attributes = { "data-iso": elevator ? "elevator" : "room", "data-room": room.id };
  if (!["dock", "control-center", "mining-drones", "spaceport", "spaceport-expansion"].includes(kind)) {
    isoBox(rect, z - ISO_SLAB, z, elevator ? "#6fb07a" : color, parent, bounds, attributes);
    return;
  }
  const [width, height] = roomTypes[room.size].dimensions;
  const inView = ([x, y]) => {
    const [rx, ry] = turnPoint(x, y, width, height, room.rotation || 0);
    return turnPoint(room.x + rx, room.y + ry, FIELD_WIDTH, FIELD_HEIGHT, isoTurn);
  };
  const outlines = {
    dock: () => DOCK_OUTLINE,
    "control-center": controlCenterOutline,
    "mining-drones": () => miningDroneOutline(type),
    spaceport: () => SPACEPORT_OUTLINE,
    "spaceport-expansion": () => SPACEPORT_EXPANSION_OUTLINE
  };
  const outline = outlines[kind]().map(inView);
  const slab = svgNode("g", attributes, parent);
  // The outline is clockwise in tile coordinates; (dy, -dx) points outward.
  const sides = outline.map((a, i) => {
    const b = outline[(i + 1) % outline.length];
    return { a, b, nx: b[1] - a[1], ny: a[0] - b[0], depth: a[0] + a[1] + b[0] + b[1] };
  }).filter(({ nx, ny }) => nx + ny > 1e-8).sort((a, b) => a.depth - b.depth);
  for (const { a, b, nx, ny } of sides) {
    const xWeight = Math.max(0, nx), yWeight = Math.max(0, ny);
    const fill = shade(color, (0.7 * xWeight + 0.85 * yWeight) / (xWeight + yWeight));
    isoPoly([[...a, z], [...b, z], [...b, z - ISO_SLAB], [...a, z - ISO_SLAB]],
      { fill, stroke: fill, "stroke-width": 0.6 }, slab, bounds);
  }
  isoPoly(outline.map(point => [...point, z]), { fill: color, stroke: shade(color, 0.55),
    "stroke-width": 0.6, "stroke-linejoin": "round" }, slab, bounds);

  const project = point => isoPoint(...inView(point), z);
  const [ox, oy] = project([0, 0]), [xx, xy] = project([1, 0]), [yx, yy] = project([0, 1]);
  const transform = `matrix(${xx - ox} ${xy - oy} ${yx - ox} ${yy - oy} ${ox} ${oy})`;
  if (kind === "dock") drawDockDetails(slab, transform);
  else if (kind === "mining-drones") drawMiningDroneDetails(type, slab, transform);
  else if (kind === "spaceport" || kind === "spaceport-expansion") drawSpaceportDetails(type, slab, transform);
  else drawControlCenterDetails(slab, transform);
}

function isoDepth(rect) { return rect.x0 + rect.x1 + rect.y0 + rect.y1; }

function drawIsometric() {
  isoView.replaceChildren();
  const bounds = { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity };
  const levelList = projectLevels();
  const rise = ISO_LEVEL_RISE + isoSpacing;
  const labels = [];
  levelList.forEach((level, index) => {
    const base = index * rise;
    const faded = isoFade && level.id !== activeLevelId;
    const group = svgNode("g", { "data-level": level.id, opacity: faded ? 0.2 : 1 }, isoView);
    group.addEventListener("click", () => openLevelFromIsometric(level.id));
    svgNode("title", {}, group, `${level.name} — click to edit`);
    const color = ISO_LEVEL_COLORS[index % ISO_LEVEL_COLORS.length];
    const roomRects = level.rooms.map(room => ({ room, rect: isoRect(room.x, room.y, ...dimensions(room)) }))
      .sort((a, b) => isoDepth(a.rect) - isoDepth(b.rect));
    // Shaft segments rise from the floor below to this floor, so they are drawn before this level's slabs.
    if (index > 0) for (const { room, rect } of roomRects) {
      if (!isElevator(room) || !levelList[index - 1].rooms.some(other => sameShaft(room, other))) continue;
      isoBox({ x0: rect.x0 + 3, x1: rect.x1 - 3, y0: rect.y0 + 3, y1: rect.y1 - 3 }, base - rise, base - ISO_SLAB,
        "#6fb07a", group, bounds, { "data-iso": "shaft", opacity: 0.45 });
    }
    for (const { room, rect } of roomRects) drawIsoRoom(room, rect, base, color, group, bounds);
    for (const { room, rect } of roomRects) if (room.name) {
      const [lx, ly] = isoPoint((rect.x0 + rect.x1) / 2, (rect.y0 + rect.y1) / 2, base + ISO_MACHINE_HEIGHT + 1);
      svgNode("text", { x: lx, y: ly, "text-anchor": "middle", "font-size": 18, fill: "#e8edf4",
        stroke: "#080d19", "stroke-width": 3, "paint-order": "stroke", "data-iso": "room-name" }, group, room.name);
    }
    if (roomRects.length) {
      const leftmost = roomRects.map(({ rect }) => isoPoint(rect.x0, rect.y1, base))
        .reduce((a, b) => (b[0] < a[0] ? b : a));
      labels.push({ id: level.id, faded, x: leftmost[0] - 12, y: leftmost[1], text: level.name, active: level.id === activeLevelId });
    }
  });
  // Labels go on top so a higher floor never hides the name of the floor below it.
  for (const label of labels) {
    const text = svgNode("text", { x: label.x, y: label.y, "text-anchor": "end", "font-size": 20, "data-level": label.id,
      "font-weight": label.active ? 700 : 400, fill: label.active ? "#67aef5" : "#aab4c4", "data-iso": "level-label",
      opacity: label.faded ? 0.4 : 1, stroke: "#080d19", "stroke-width": 4, "paint-order": "stroke" }, isoView, label.text);
    text.addEventListener("click", () => openLevelFromIsometric(label.id));
    bounds.minX = Math.min(bounds.minX, label.x - label.text.length * 12);
  }
  if (!Number.isFinite(bounds.minX)) {
    isoView.setAttribute("viewBox", "0 0 400 200");
    svgNode("text", { x: 200, y: 100, "text-anchor": "middle", fill: "#aab4c4", "font-size": 16 }, isoView,
      "Place rooms to see the station");
    return;
  }
  const pad = 40;
  isoView.setAttribute("viewBox", [bounds.minX - pad, bounds.minY - pad,
    bounds.maxX - bounds.minX + pad * 2, bounds.maxY - bounds.minY + pad * 2].map(v => v.toFixed(1)).join(" "));
}

function setIsometric(on) {
  if (on) {
    cancelPointerAction();
    setTool({ type: "select" });
    selected = null;
    updateDetails();
  }
  isoMode = on;
  document.getElementById("iso-wrap").hidden = !on;
  canvasWrap.hidden = on;
  document.getElementById("iso-controls").hidden = !on;
  document.getElementById("iso-toggle").setAttribute("aria-pressed", String(on));
  if (on) {
    drawIsometric();
    statusEl.textContent = "Station view (read-only): click a level to edit it";
  } else draw();
}

function openLevelFromIsometric(id) {
  setIsometric(false);
  if (id !== activeLevelId) switchLevel(id);
  statusEl.textContent = `Editing ${levels.find(level => level.id === id)?.name ?? "level"}`;
}

function canvasPoint(event) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: Math.floor((event.clientX - rect.left) * canvas.width / rect.width / TILE),
    y: Math.floor((event.clientY - rect.top) * canvas.height / rect.height / TILE)
  };
}

function canvasWorldPoint(event) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: (event.clientX - rect.left) * canvas.width / rect.width,
    y: (event.clientY - rect.top) * canvas.height / rect.height
  };
}

function placementAt(x, y) {
  for (let i = placements.length - 1; i >= 0; i--) {
    const p = placements[i];
    const [w, h] = machineFootprint(getMachine(p.slug), p.rotation);
    if (x >= p.x && x < p.x + w && y >= p.y && y < p.y + h) return p;
  }
  return null;
}

function roomAt(x, y) { return rooms.find(room => roomTile(room, x, y) !== null); }
function beltAt(x, y) { return belts.find(belt => belt.cells.some(cell => cell.x === x && cell.y === y)); }

function updateRoomDrag(point) {
  const room = rooms.find(item => item.id === drag.id);
  const step = isSpaceportExpansion(room) ? roomTypes[room.size].dimensions[0] : ROOM_STEP;
  const x = room.x + Math.round((point.x - drag.offsetX - room.x) / step) * step;
  const y = room.y + Math.round((point.y - drag.offsetY - room.y) / step) * step;
  if (!drag.plan || x !== drag.x || y !== drag.y || drag.rotation !== drag.plan.room.rotation) {
    drag.x = x;
    drag.y = y;
    drag.plan = roomMovePlan(room, x, y, drag.rotation);
  }
  return drag.plan;
}

function updatePreview(point) {
  if (tool.type === "underground") {
    const cells = undergroundStart ? [undergroundStart, point] : [point];
    const problem = undergroundStart ? undergroundProblem(cells, rooms, placements, belts, drawTier) : beltProblem(cells);
    preview = { type: "underground", cells, problem };
    statusEl.textContent = problem || (undergroundStart ? "Click to place underground outlet" : "Click to place underground inlet");
  } else if (tool.type === "room") {
    let room = { size: tool.size, x: Math.floor(point.x / ROOM_STEP) * ROOM_STEP, y: Math.floor(point.y / ROOM_STEP) * ROOM_STEP, rotation: previewRotation };
    if (isSpaceportExpansion(room)) {
      const nearby = spaceportExpansionSites().map(site => {
        const [w, h] = dimensions(site);
        return { site, distance: Math.hypot(point.x - site.x - w / 2, point.y - site.y - h / 2) };
      }).sort((a, b) => a.distance - b.distance)[0];
      if (nearby && nearby.distance <= ROOM_STEP) room = nearby.site;
    }
    const plan = roomPlacementPlan(room, { replaceStations: true });
    preview = { type: "room", room, plan };
    statusEl.textContent = plan.problem || (plan.replacements.size
      ? "Click to replace the empty Station 1×1 with an aligned elevator"
      : isElevator(room) ? "Click to place an aligned elevator on every level" : "Click to place room");
  } else if (tool.type === "machine") {
    const placement = { slug: tool.slug, x: point.x, y: point.y, rotation: previewRotation };
    preview = { type: "machine", placement };
    statusEl.textContent = canPlace(getMachine(placement.slug), placement.x, placement.y, placement.rotation)
      ? "Click to place machine" : "Machine needs usable, unoccupied room tiles";
  } else if (tool.type === "belt") {
    preview = { type: "belt", cells: [point], tier: drawTier };
    const belt = beltAt(point.x, point.y);
    const endpoint = belt && [belt.cells[0], belt.cells.at(-1)].some(cell => cell.x === point.x && cell.y === point.y);
    statusEl.textContent = endpoint ? "Start here to extend this belt" :
      beltProblem(preview.cells) || "Drag a belt, or click start then end; R turns the tile under the cursor";
  } else preview = null;
}

canvas.addEventListener("pointermove", event => {
  const point = canvasPoint(event);
  cursorPoint = point;
  const hovered = placementAt(point.x, point.y);
  const hoveredBelt = beltAt(point.x, point.y) && beltFlow.get(beltCellKey(point));
  const recipe = hovered && recipeForPlacement(hovered);
  const hoveredMachine = hovered && getMachine(hovered.slug);
  const portSummary = hoveredMachine?.port_layout?.ports
    ? `\n${hoveredMachine.port_layout.ports.filter(port => port.role === "input").length} input, ${hoveredMachine.port_layout.ports.filter(port => port.role === "output").length} outputs${hoveredMachine.capacity_per_min ? `\nCapacity: ${hoveredMachine.capacity_per_min}/min` : ""}`
    : "";
  canvas.title = hovered ? `${hoveredMachine.name}${portSummary}${recipe
    ? `\n${recipe.name}\n${(recipe.outputs.length ? recipe.outputs : recipe.inputs).map(item => `${recipe.outputs.length ? "" : "Consumes "}${item.name || item.item}: ${item.per_min || "rate unknown"}`).join("\n")}\n${recipe.confidence || "confidence unknown"}`
    : "\nNo recipe assigned"}` : hoveredBelt ? (hoveredBelt.belt.kind === "underground"
      ? `Underground Belt Mk${hoveredBelt.belt.tier || 1} (${hoveredBelt.index ? "outlet" : "inlet"})\n${beltHoverText(hoveredBelt)}\nTunnel capacity: ${beltCapacityOf(hoveredBelt.belt)}/min (${undergroundInfo(hoveredBelt.belt.tier || 1).confidence})`
      : beltHoverText(hoveredBelt)) : "";
  if (beltDraft && (beltDraft.clickMode || event.pointerId === beltDraft.pointerId)) {
    if (!beltDraft.clickMode &&
        Math.hypot(event.clientX - beltDraft.startX, event.clientY - beltDraft.startY) >= 4) beltDraft.moved = true;
    extendBeltDraft(point);
  } else if (drag && event.pointerId === drag.pointerId) {
    if (Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) >= 4) drag.moved = true;
    if (!drag.moved) return;
    if (drag.type === "room") {
      const plan = updateRoomDrag(point);
      statusEl.textContent = plan.problem ? `Cannot move room: ${plan.problem}`
        : `Release to ${plan.room.rotation === (rooms.find(item => item.id === drag.id).rotation || 0) ? "move" : "rotate"} room` +
          `${plan.splitCount ? `; ${plan.splitCount} crossing belt${plan.splitCount === 1 ? "" : "s"} will split` : ""}`;
    } else {
      drag.x = point.x - drag.offsetX;
      drag.y = point.y - drag.offsetY;
      const p = placements.find(item => item.id === drag.id);
      statusEl.textContent = canPlace(getMachine(p.slug), drag.x, drag.y, p.rotation, p.id)
        ? "Release to move machine" : "Cannot move here — footprint overlaps or leaves usable tiles";
    }
  } else if (!drag) updatePreview(point);
  draw();
});

canvas.addEventListener("pointerleave", () => {
  cursorPoint = null;
  canvas.title = "";
  if (!drag && !beltDraft) { preview = null; draw(); }
});

canvas.addEventListener("pointerdown", event => {
  if (event.button !== 0 || drag) return;
  const point = canvasPoint(event);
  cursorPoint = point;
  if (tool.type === "underground") {
    const info = undergroundInfo(drawTier);
    const problem = undergroundStart ? undergroundProblem([undergroundStart, point], rooms, placements, belts, drawTier) : beltProblem([point]);
    if (problem) { statusEl.textContent = problem; return; }
    if (!undergroundStart) {
      undergroundStart = point;
      selected = null;
      statusEl.textContent = `Inlet set; click an aligned outlet up to ${info.max_intervening_tiles} intervening tiles away`;
    } else {
      const belt = { id: nextId++, kind: "underground", ...(drawTier > 1 ? { tier: drawTier } : {}),
        cells: [undergroundStart, point] };
      belts.push(belt);
      undergroundStart = null;
      selected = { type: "belt", id: belt.id };
      statusEl.textContent = `Underground Belt Mk${drawTier} placed (${info.capacity_per_min}/min; ${info.confidence})`;
    }
    preview = null;
    updateDetails();
    draw();
    return;
  }
  if (beltDraft) {
    if (beltDraft.clickMode) {
      extendBeltDraft(point);
      finishBelt();
    }
    return;
  }
  const port = tool.type !== "room" && portAtPoint(canvasWorldPoint(event));
  if (port) {
    const enabled = togglePort(port.owner, port.key);
    statusEl.textContent = `Port turned ${enabled ? "on" : "off"}`;
    preview = null;
    draw();
    return;
  }
  if (tool.type === "belt") {
    let source = beltAt(point.x, point.y);
    if (source?.kind === "underground") { statusEl.textContent = "Start a surface belt beside the underground end"; return; }
    let attachment = point;
    if (!source && !hasAdjacentPort(point)) {
      const nearby = belts.filter(belt => belt.kind !== "underground" && (belt.tier || 1) === drawTier).flatMap(belt =>
        [0, belt.cells.length - 1].filter((index, i, indices) => indices.indexOf(index) === i)
          .filter(index => endpointExtendsTo(belt.cells, index, point))
          .map(index => ({ belt, cell: belt.cells[index] })));
      if (nearby.length === 1 && !hasAdjacentPort(nearby[0].cell)) {
        source = nearby[0].belt;
        attachment = nearby[0].cell;
      }
    }
    const first = source?.cells[0], last = source?.cells.at(-1);
    const prepend = first?.x === attachment.x && first?.y === attachment.y && source.cells.length > 1;
    const atEnd = source && (prepend || last.x === attachment.x && last.y === attachment.y);
    const problem = beltProblem([point], rooms, placements, belts.filter(belt => !atEnd || belt !== source));
    if (problem) { statusEl.textContent = problem; return; }
    const start = preview?.type === "belt" && preview.cells[0].x === point.x &&
      preview.cells[0].y === point.y ? { ...preview.cells[0] } : point;
    selected = null;
    preview = null;
    const cells = atEnd
      ? prepend ? reversedBeltCells(source.cells) : source.cells.map(cell => ({ ...cell }))
      : [];
    if (!atEnd || attachment.x !== point.x || attachment.y !== point.y) cells.push(start);
    beltDraft = { pointerId: event.pointerId,
      cells, sourceId: atEnd ? source.id : null, tier: atEnd ? source.tier || 1 : drawTier, prepend, anchorLength: cells.length, moved: false,
      startX: event.clientX, startY: event.clientY };
    canvas.setPointerCapture(event.pointerId);
    updateDetails();
    draw();
    return;
  }
  const existing = tool.type !== "room" && placementAt(point.x, point.y);
  if (existing) {
    const wasSelected = selected?.type === "machine" && selected.id === existing.id;
    setTool({ type: "select" });
    selected = { type: "machine", id: existing.id };
    drag = { type: "machine", id: existing.id, pointerId: event.pointerId, offsetX: point.x - existing.x, offsetY: point.y - existing.y, x: existing.x, y: existing.y,
      wasSelected, moved: false, startX: event.clientX, startY: event.clientY };
    canvas.setPointerCapture(event.pointerId);
    updateDetails();
    draw();
    return;
  }
  if (tool.type === "select") {
    const belt = beltAt(point.x, point.y);
    const room = roomAt(point.x, point.y);
    if (belt) {
      selected = selected?.type === "belt" && selected.id === belt.id ? null : { type: "belt", id: belt.id };
    } else if (room) {
      const wasSelected = selected?.type === "room" && selected.id === room.id;
      selected = { type: "room", id: room.id };
      drag = { type: "room", id: room.id, pointerId: event.pointerId,
        offsetX: point.x - room.x, offsetY: point.y - room.y, x: room.x, y: room.y,
        rotation: room.rotation || 0, wasSelected, moved: false,
        startX: event.clientX, startY: event.clientY };
      canvas.setPointerCapture(event.pointerId);
    } else selected = null;
    updateDetails();
    draw();
  } else {
    updatePreview(point);
    if (preview.type === "room") {
      const { problem, replacements } = preview.plan;
      if (problem) statusEl.textContent = `Cannot place room: ${problem}`;
      else {
        placeRoom(preview.room, replacements);
        statusEl.textContent = replacements.size
          ? "Empty Station 1×1 replaced with an elevator aligned on every level"
          : isElevator(preview.room) ? "Elevator placed on every level" : "Room placed";
      }
    } else {
      const p = preview.placement;
      if (canPlace(getMachine(p.slug), p.x, p.y, p.rotation)) {
        const placement = { ...p, id: nextId++ };
        placements.push(placement);
        selected = { type: "machine", id: placement.id };
        statusEl.textContent = `${getMachine(p.slug).name} placed`;
      } else statusEl.textContent = "Cannot place machine here";
      updateDetails();
      updatePower();
    }
    preview = null;
    draw();
  }
});

canvas.addEventListener("dblclick", event => {
  if (beltDraft || undergroundStart) return;
  const point = canvasPoint(event);
  const placement = tool.type !== "room" && placementAt(point.x, point.y);
  if (!placement) {
    const room = (tool.type === "select" || tool.type === "room") && !beltAt(point.x, point.y) && roomAt(point.x, point.y);
    if (room) openRoomNameDialog(room);
    return;
  }
  // The two preceding clicks toggled any port under the pointer twice, leaving it unchanged.
  drag = null;
  setTool({ type: "select" });
  selected = { type: "machine", id: placement.id };
  statusEl.textContent = `${getMachine(placement.slug).name} selected`;
  updateDetails();
  draw();
});

canvas.addEventListener("pointerup", event => {
  if (beltDraft && beltDraft.pointerId === event.pointerId) {
    extendBeltDraft(canvasPoint(event));
    if (!beltDraft.moved && beltDraft.cells.length === beltDraft.anchorLength) {
      beltDraft.clickMode = true;
      beltDraft.pointerId = undefined;
      statusEl.textContent = "Belt start set; move the pointer and click to finish; Escape cancels";
      draw();
      return;
    }
    finishBelt();
    return;
  }
  if (!drag || drag.pointerId !== event.pointerId) return;
  const point = canvasPoint(event);
  if (drag.type === "room") {
    const room = rooms.find(item => item.id === drag.id);
    if (!drag.moved) {
      if (drag.wasSelected) selected = null;
      statusEl.textContent = selected ? "Room selected; drag to move" : "Selection cleared";
    } else {
      const plan = updateRoomDrag(point);
      if (plan.problem) statusEl.textContent = `Move cancelled — ${plan.problem}`;
      else if (plan.room.x === room.x && plan.room.y === room.y &&
          plan.room.rotation === (room.rotation || 0)) statusEl.textContent = "Room selected; drag to move";
      else {
        applyRoomMovePlan(plan);
        statusEl.textContent = `${plan.room.rotation !== (room.rotation || 0) ? "Room rotated" : "Room moved"}` +
          `${plan.splitCount ? `; ${plan.splitCount} crossing belt${plan.splitCount === 1 ? "" : "s"} split at the boundary` : ""}`;
      }
    }
    drag = null;
    updateDetails();
    draw();
    return;
  }
  const p = placements.find(item => item.id === drag.id);
  const x = point.x - drag.offsetX, y = point.y - drag.offsetY;
  if (!drag.moved) {
    if (drag.wasSelected) selected = null;
    statusEl.textContent = selected ? `${getMachine(p.slug).name} selected` : "Selection cleared";
  } else if (canPlace(getMachine(p.slug), x, y, p.rotation, p.id)) {
    p.x = x;
    p.y = y;
    statusEl.textContent = `${getMachine(p.slug).name} moved`;
  } else statusEl.textContent = "Move cancelled — footprint overlaps or leaves usable tiles";
  drag = null;
  updateDetails();
  draw();
});

function cancelPointerAction() {
  const pointerId = beltDraft?.pointerId ?? drag?.pointerId;
  const active = Boolean(beltDraft || drag || undergroundStart);
  drag = null;
  beltDraft = null;
  undergroundStart = null;
  if (pointerId !== undefined && canvas.hasPointerCapture(pointerId)) canvas.releasePointerCapture(pointerId);
  return active;
}

for (const name of ["pointercancel", "lostpointercapture"]) {
  canvas.addEventListener(name, () => {
    if (name === "lostpointercapture" && beltDraft?.clickMode) return;
    if (cancelPointerAction()) {
      statusEl.textContent = "Drawing or move cancelled";
      draw();
    }
  });
}

function updateDetails() {
  const details = document.getElementById("selection-details");
  const recipesEl = document.getElementById("recipe-list");
  const roomFilesDisabled = !selectedRoom();
  document.getElementById("room-import").disabled = roomFilesDisabled;
  document.getElementById("room-export").disabled = roomFilesDisabled;
  document.getElementById("recipe-control").hidden = true;
  document.getElementById("belt-tier-control").hidden = true;
  if (!selected) {
    details.textContent = "Nothing selected";
    recipesEl.textContent = "Select a machine to view recipes.";
    return;
  }
  if (selected.type === "belt") {
    const belt = belts.find(item => item.id === selected.id);
    details.textContent = belt.kind === "underground"
      ? `Underground Belt Mk${belt.tier || 1}: inlet ${belt.cells[0].x}, ${belt.cells[0].y}; outlet ${belt.cells[1].x}, ${belt.cells[1].y}; capacity ${beltCapacityOf(belt)}/min (${undergroundInfo(belt.tier || 1).confidence})`
      : `${tierInfo(belt.tier || 1).name} (${beltCapacityOf(belt)}/min): ${belt.cells.length} tiles; hover a tile and press R to turn or X to remove it (provisional rules)`;
    document.getElementById("selected-belt-tier").value = String(belt.tier || 1);
    document.getElementById("belt-tier-control").hidden = false;
    recipesEl.textContent = "Select a production machine to assign a recipe.";
    return;
  }
  if (selected.type === "room") {
    const room = rooms.find(item => item.id === selected.id);
    const roomType = roomTypes[room.size];
    const roomName = roomType.name || `Station ${room.size}`;
    details.textContent = `${room.name ? `“${room.name}” — ` : ""}${roomName} at ${room.x}, ${room.y}; rotation ${(room.rotation || 0) * 90}°${roomType.confidence === "inferred" || room.size === "2x1" ? " (geometry inferred)" : ""}`;
    recipesEl.textContent = "Select a machine to view recipes.";
    return;
  }
  const p = placements.find(item => item.id === selected.id);
  const m = getMachine(p.slug);
  const portSummary = m.port_layout?.ports
    ? `; ports ${m.port_layout.ports.filter(port => port.role === "input").length} in / ${m.port_layout.ports.filter(port => port.role === "output").length} out`
    : "";
  details.textContent = `${m.name} — position ${p.x}, ${p.y}; rotation ${p.rotation * 90}°; footprint ${machineFootprint(m, p.rotation).join("×")}${portSummary}${m.capacity_per_min ? `; capacity ${m.capacity_per_min}/min` : ""}`;
  if (canAssignRecipe(m.slug)) {
    const control = document.getElementById("recipe-control");
    const select = document.getElementById("recipe-select");
    select.replaceChildren();
    const empty = document.createElement("option");
    empty.value = "";
    empty.textContent = "No recipe assigned";
    select.append(empty);
    for (const recipe of recipes.filter(recipe => recipe.machine === m.slug)) {
      const option = document.createElement("option");
      option.value = recipe.name;
      option.textContent = `${recipe.name} (${recipe.confidence || "confidence unknown"})`;
      select.append(option);
    }
    select.value = p.recipe || "";
    control.hidden = false;
  }
  showRecipes(m.slug, p.recipe);
}

function canAssignRecipe(slug) { return ["assembler", "refinery", "enrichment-chamber"].includes(slug); }

function assignRecipe(name) {
  const placement = selected?.type === "machine" && placements.find(p => p.id === selected.id);
  if (!placement || !canAssignRecipe(placement.slug)) {
    statusEl.textContent = "Select an Assembler, Refinery or Enrichment Chamber to assign a recipe";
    return;
  }
  if (name !== "" && !recipes.some(recipe => recipe.machine === placement.slug && recipe.name === name)) {
    statusEl.textContent = "Recipe does not match the selected machine";
    return;
  }
  if (name) placement.recipe = name;
  else delete placement.recipe;
  updateDetails();
  draw();
  statusEl.textContent = name ? `Recipe assigned: ${name}` : "Recipe cleared";
}

document.getElementById("recipe-select").addEventListener("change", event => assignRecipe(event.target.value));

function showRecipes(machineSlug, recipeName) {
  const el = document.getElementById("recipe-list");
  const matches = recipes.filter(recipe => recipe.machine === machineSlug && (!recipeName || recipe.name === recipeName));
  el.replaceChildren();
  if (!matches.length) {
    el.textContent = "No matching recipes in data.";
    return;
  }
  for (const recipe of matches) {
    const row = document.createElement("div");
    row.className = "recipe";
    const title = document.createElement("strong");
    title.textContent = recipe.name;
    const meta = document.createElement("span");
    meta.className = "muted";
    meta.textContent = `${recipe.craft_time || "Time unknown"} · ${recipe.confidence || "confidence unknown"}`;
    const inputs = document.createElement("div");
    inputs.textContent = `In: ${(recipe.inputs || []).map(i => `${i.name || i.item} ${i.per_min || i.count || ""}`).join(" · ") || "—"}`;
    const outputs = document.createElement("div");
    outputs.textContent = `Out: ${(recipe.outputs || []).map(i => `${i.name || i.item} ${i.per_min || i.count || ""}`).join(" · ") || "—"}`;
    row.append(title, meta, inputs, outputs);
    el.append(row);
  }
}

function updatePower() {
  let consumption = 0, unknown = 0;
  for (const placement of placements) {
    const machine = getMachine(placement.slug);
    if (typeof machine.power_mw === "number") consumption += machine.power_mw;
    else unknown++;
  }
  document.getElementById("power-total").textContent =
    `Known consumption: ${consumption} MW${unknown ? ` · ${unknown} machine${unknown === 1 ? "" : "s"} with unknown power` : ""}`;
}

function costAmount(text) {
  const match = String(text).match(/\d+(?:\.\d+)?/);
  return match ? Number(match[0]) : null;
}

// Totals wiki build costs: machines per placement, surface belts per tile, underground belts per pair.
function buildCostSummary() {
  const totals = new Map(), unknown = new Map(), tiles = new Map(), pairTiers = new Map();
  const add = (slug, label, count) => {
    const cost = allMachines.find(machine => machine.slug === slug)?.tables?.["Build cost"];
    const amounts = cost?.map(entry => [entry.item, costAmount(entry["amount required"])]);
    if (!amounts?.length || amounts.some(([, amount]) => amount === null)) {
      unknown.set(label, (unknown.get(label) || 0) + count);
      return;
    }
    for (const [item, amount] of amounts) totals.set(item, (totals.get(item) || 0) + amount * count);
  };
  for (const placement of placements) {
    const machine = getMachine(placement.slug);
    add(machine.build_cost_from || machine.slug, machine.name, 1);
  }
  for (const belt of belts) {
    if (belt.kind === "underground") pairTiers.set(belt.tier || 1, (pairTiers.get(belt.tier || 1) || 0) + 1);
    else tiles.set(belt.tier || 1, (tiles.get(belt.tier || 1) || 0) + belt.cells.length);
  }
  for (const [tier, count] of tiles) add(tierInfo(tier).machine_slug, `${tierInfo(tier).name} tile`, count);
  for (const [tier, count] of pairTiers) add(undergroundInfo(tier).build_cost_from, `Underground Belt Mk${tier} pair`, count);
  const pairs = [...pairTiers.values()].reduce((sum, count) => sum + count, 0);
  return { totals, unknown, tiles, pairs, pairTiers };
}

function updateBuildCost() {
  const { totals, unknown, tiles, pairs, pairTiers } = buildCostSummary();
  const key = JSON.stringify([placements.length, [...tiles], [...pairTiers], [...totals], [...unknown]]);
  if (key === lastBuildCostKey) return;
  lastBuildCostKey = key;
  const el = document.getElementById("build-cost");
  el.replaceChildren();
  const tileCount = [...tiles.values()].reduce((sum, count) => sum + count, 0);
  if (!placements.length && !tileCount && !pairs) {
    el.textContent = "Nothing placed";
    return;
  }
  const summary = document.createElement("div");
  summary.className = "muted";
  summary.textContent = [
    `${placements.length} machine${placements.length === 1 ? "" : "s"}`,
    tileCount ? `${tileCount} belt tile${tileCount === 1 ? "" : "s"}${tiles.size > 1 || !tiles.has(1)
      ? ` (${[...tiles].sort(([a], [b]) => a - b).map(([tier, count]) => `Mk${tier} ${count}`).join(", ")})` : ""}` : null,
    pairs ? `${pairs} underground pair${pairs === 1 ? "" : "s"}${pairTiers.size > 1 || !pairTiers.has(1)
      ? ` (${[...pairTiers].sort(([a], [b]) => a - b).map(([tier, count]) => `Mk${tier} ${count}`).join(", ")})` : ""}` : null
  ].filter(Boolean).join(" · ");
  el.append(summary);
  const list = document.createElement("ul");
  for (const [item, amount] of [...totals].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))) {
    const row = document.createElement("li");
    row.textContent = `${item} ×${amount}`;
    list.append(row);
  }
  if (totals.size) el.append(list);
  if (unknown.size) {
    const missing = document.createElement("div");
    missing.className = "muted";
    missing.textContent = `Cost unknown: ${[...unknown].map(([label, count]) => `${label} ×${count}`).join(", ")}`;
    el.append(missing);
  }
}

function updateToolButtons() {
  document.querySelectorAll(".machine-button, .room-button, #select, #belt").forEach(button => {
    const active = tool.type === "machine" || tool.type === "underground" ? button.dataset.slug === tool.slug
      : tool.type === "room" ? button.dataset.size === tool.size : button.id === tool.type;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", String(active));
  });
}

function setTool(value) {
  cancelPointerAction();
  tool = value;
  preview = null;
  selected = null;
  previewRotation = 0;
  updateToolButtons();
  updateDetails();
  draw();
}

async function fetchJson(path) {
  const response = await fetch(path, { cache: "no-cache" });
  if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
  return response.json();
}

function toggleTool(value) {
  const active = tool.type === value.type &&
    (value.type === "room" ? tool.size === value.size : tool.slug === value.slug);
  setTool(active ? { type: "select" } : value);
  statusEl.textContent = active ? "Selection cleared" : value.type === "belt"
    ? "Drag a belt, or click start then end; Escape cancels (provisional rules)"
    : value.type === "underground" ? `Click the inlet, then the outlet for Underground Belt Mk${drawTier}`
      : "Click to place; press R to rotate";
}

function machineButton(machine) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "machine-button";
  button.dataset.slug = machine.slug;
  const fixedRecipe = recipes.find(recipe => recipe.machine === machine.slug && recipe.name === machine.fixed_recipe);
  button.title = [machine.name, `${machine.footprint_tiles.join("×")} tiles`,
    machine.capacity_per_min ? `Capacity: ${machine.capacity_per_min}/min (${machine.capacity_confidence || "unverified"})` : null,
    machine.port_layout?.description, machine.port_layout?.confidence,
    ...(fixedRecipe?.inputs.map(input => `Consumes ${input.name || input.item}: ${input.per_min}`) || [])
  ].filter(Boolean).join("\n");
  const name = document.createElement("span");
  name.textContent = machine.name;
  const footprint = document.createElement("small");
  footprint.textContent = machine.footprint_tiles.join("×");
  button.append(name, footprint);
  if (machine.paired_endpoints) {
    const info = undergroundInfo(drawTier);
    name.textContent = `${machine.name} Mk${drawTier}`;
    button.title = `Click the inlet, then the outlet. Straight span up to ${info.max_intervening_tiles} intervening tiles. Capacity ${info.capacity_per_min}/min (${info.confidence}). Escape cancels.`;
  }
  button.addEventListener("click", () => toggleTool({ type: machine.paired_endpoints ? "underground" : "machine", slug: machine.slug }));
  return button;
}

function updateBeltPalette() {
  const beltMachines = machines.filter(machine => {
    if (!machine.port_layout?.ports && !machine.paired_endpoints) return false;
    const family = beltMachineFamily(machine.slug);
    return !family || machine.slug === `${family}-mk-${drawTier}`;
  });
  beltMachineList.replaceChildren(document.getElementById("belt"), ...beltMachines.map(machineButton));
  updateToolButtons();
}

async function loadData() {
  const [machineJson, recipeJson, moduleJson, roomJson, beltJson] = await Promise.all([
    fetchJson("data/machines.json"), fetchJson("data/recipes.json"), fetchJson("data/modules.json"), fetchJson("data/rooms.json"),
    fetchJson("data/belts.json")
  ]);
  if (!Array.isArray(beltJson.tiers) || !beltJson.tiers.some(item => item.tier === 1) ||
      beltJson.tiers.some(item => !Number.isInteger(item.tier) || item.tier < 1 ||
        !Number.isFinite(item.capacity_per_min) || item.capacity_per_min <= 0)) {
    throw new Error("Invalid belt tiers");
  }
  beltTiers = beltJson.tiers;
  for (const id of ["belt-tier", "selected-belt-tier"]) {
    const select = document.getElementById(id);
    select.replaceChildren(...beltTiers.map(item => {
      const option = document.createElement("option");
      option.value = String(item.tier);
      option.textContent = `${item.name.replace(/ belt$/, "")} (${item.capacity_per_min}/min)`;
      option.title = item.confidence;
      return option;
    }));
    select.value = String(drawTier);
  }
  const slugs = { "1x1": "station-1-1", "2x1": "station-2-1", "2x2": "station-2-2-a" };
  for (const [size, slug] of Object.entries(slugs)) {
    const module = moduleJson.modules.find(item => item.slug === slug);
    const dims = module?.grid_total || module?.grid_total_inferred;
    if (!Array.isArray(dims) || dims.length !== 2 || !dims.every(n => Number.isInteger(n) && n > 0)) {
      throw new Error(`Missing station dimensions: ${slug}`);
    }
    roomTypes[size] = { dimensions: dims };
  }
  for (const room of roomJson.rooms || []) {
    if (Array.isArray(room.dimensions) && room.dimensions.length === 2) {
      roomTypes[room.slug] = room;
    }
  }
  allMachines = machineJson.machines;
  machines = allMachines.filter(machine => Array.isArray(machine.footprint_tiles));
  recipes = recipeJson.recipes;
  for (const { tier } of beltTiers) {
    const info = undergroundInfo(tier);
    if (!info || !Number.isFinite(info.capacity_per_min) || info.capacity_per_min <= 0 ||
        !Number.isInteger(info.max_intervening_tiles) || info.max_intervening_tiles < 0) {
      throw new Error(`Missing underground belt data for Mk${tier}`);
    }
    for (const family of ["splitter", "belt-balancer"]) {
      if (!getMachine(`${family}-mk-${tier}`)) throw new Error(`Missing ${family} Mk${tier}`);
    }
  }
  machineList.replaceChildren();
  for (const machine of machines) {
    if (!machine.port_layout?.ports && !machine.paired_endpoints) machineList.append(machineButton(machine));
  }
  updateBeltPalette();
  for (const button of document.querySelectorAll(".room-button")) {
    button.addEventListener("click", () => toggleTool({ type: "room", size: button.dataset.size }));
  }
  setTool({ type: "select" });
  updatePower();
  statusEl.textContent = "Choose a room and place it in the star field";
}

function serializeLevel({ rooms, placements, belts }) {
  return {
    rooms: rooms.map(room => ({ ...room })),
    placements: placements.map(p => ({ ...p })),
    belts: belts.map(belt => ({ id: belt.id, ...(belt.kind ? { kind: belt.kind } : {}),
      ...(belt.tier > 1 ? { tier: belt.tier } : {}), cells: belt.cells.map(cell => ({ ...cell })) }))
  };
}

function serialize() {
  if (levels.length === 1 && activeLevelId === 0 && levels[0].name === "Main") {
    return { version: 3, ...serializeLevel({ rooms, placements, belts }) };
  }
  return {
    version: 4, activeLevel: activeLevelId,
    levels: projectLevels().map(level => ({ id: level.id, name: level.name, ...serializeLevel(level) }))
  };
}

function validDisabledPorts(owner) {
  return owner.disabledPorts === undefined ||
    Array.isArray(owner.disabledPorts) && owner.disabledPorts.every(key => typeof key === "string");
}

function validateLevelLayout(state, ids) {
  if (!state || !Array.isArray(state.placements)) throw new Error("Invalid layout");
  let restoredRooms, restoredPlacements;
  if (state.version === 1 && roomTypes[state.station]) {
    restoredRooms = [{ id: 1, size: state.station, x: INITIAL_X, y: INITIAL_Y }];
    restoredPlacements = state.placements.map((p, index) => ({ ...p, id: index + 2, x: p.x + INITIAL_X, y: p.y + INITIAL_Y }));
  } else if ((state.version === 2 || state.version === 3) && Array.isArray(state.rooms)) {
    restoredRooms = state.rooms.map(room => ({ ...room }));
    restoredPlacements = state.placements.map(p => ({ ...p }));
  } else throw new Error("Unsupported layout version");
  if (state.version === 3 && !Array.isArray(state.belts)) throw new Error("Invalid belts");
  const restoredBelts = state.version === 3 ? state.belts : [];

  function validId(id) {
    if (!Number.isSafeInteger(id) || id < 1 || ids.has(id)) return false;
    ids.add(id);
    return true;
  }
  const checkedRooms = [];
  for (const room of restoredRooms) {
    if (room.rotation === undefined) room.rotation = 0;
    if (room.name !== undefined) {
      if (typeof room.name !== "string" || room.name.length > ROOM_NAME_MAX) throw new Error("Invalid room name");
      room.name = cleanRoomName(room.name);
      if (!room.name) delete room.name;
    }
    if (!validDisabledPorts(room)) throw new Error("Invalid disabled ports");
    if (!validId(room.id) || !roomTypes[room.size] || !Number.isInteger(room.x) || !Number.isInteger(room.y) ||
        !Number.isInteger(room.rotation) || room.rotation < 0 || room.rotation > 3) throw new Error("Invalid room");
    const [w, h] = dimensions(room);
    if (room.x < 0 || room.y < 0 || room.x + w > FIELD_WIDTH || room.y + h > FIELD_HEIGHT ||
        checkedRooms.some(other => roomsOverlap(room, other))) throw new Error("Room outside field or overlapping");
    checkedRooms.push(room);
  }
  const checkedPlacements = [];
  for (const p of restoredPlacements) {
    const machine = getMachine(p.slug);
    if (!validId(p.id) || !machine || machine.paired_endpoints || !Number.isInteger(p.x) || !Number.isInteger(p.y) ||
        !Number.isInteger(p.rotation) || p.rotation < 0 || p.rotation > 3 ||
        !canPlace(machine, p.x, p.y, p.rotation, null, checkedRooms, checkedPlacements, [])) {
      throw new Error("Invalid machine placement");
    }
    if (!validDisabledPorts(p)) throw new Error("Invalid disabled ports");
    if (p.recipe !== undefined && (!canAssignRecipe(p.slug) ||
        !recipes.some(recipe => recipe.machine === p.slug && recipe.name === p.recipe))) {
      throw new Error(`Unknown or incompatible recipe for ${machine.name}`);
    }
    checkedPlacements.push(p);
  }
  const checkedBelts = [];
  for (const belt of restoredBelts) {
    if (!belt || !validId(belt.id) || !Array.isArray(belt.cells) || belt.cells.length < 1) throw new Error("Invalid belt");
    if (belt.kind !== undefined && belt.kind !== "underground") throw new Error("Invalid belt kind");
    if (belt.tier !== undefined && (!tierInfo(belt.tier) || belt.kind === "underground" && !undergroundInfo(belt.tier))) {
      throw new Error("Invalid belt tier");
    }
    const problem = placedBeltProblem(belt, checkedRooms, checkedPlacements, checkedBelts);
    if (problem) throw new Error(`Invalid belt: ${problem}`);
    checkedBelts.push({ id: belt.id, ...(belt.kind ? { kind: belt.kind } : {}),
      ...(belt.tier > 1 ? { tier: belt.tier } : {}), cells: belt.cells.map(cell => ({
      x: cell.x, y: cell.y, ...(cell.direction === undefined ? {} : { direction: cell.direction })
    })) });
  }
  return { rooms: checkedRooms, placements: checkedPlacements, belts: checkedBelts };
}

function validateProject(state) {
  const ids = new Set();
  let checkedLevels, checkedActive;
  if (state?.version === 4) {
    if (!Array.isArray(state.levels) || !state.levels.length) throw new Error("Invalid levels");
    const levelIds = new Set();
    checkedLevels = state.levels.map(level => {
      if (!level || !Number.isSafeInteger(level.id) || levelIds.has(level.id) ||
          typeof level.name !== "string" || !cleanRoomName(level.name) || level.name.length > ROOM_NAME_MAX) {
        throw new Error("Invalid level");
      }
      levelIds.add(level.id);
      return { id: level.id, name: level.id === 0 ? "Main" : cleanRoomName(level.name),
        ...validateLevelLayout({ ...level, version: 3 }, ids) };
    }).sort((a, b) => a.id - b.id);
    if (!levelIds.has(state.activeLevel)) throw new Error("Invalid active level");
    checkedActive = state.activeLevel;
    const shafts = level => level.rooms.filter(isElevator)
      .map(room => `${room.x},${room.y},${room.rotation}`).sort().join(";");
    if (checkedLevels.some(level => shafts(level) !== shafts(checkedLevels[0]))) {
      throw new Error("Elevators must align on every level");
    }
  } else {
    checkedLevels = [{ id: 0, name: "Main", ...validateLevelLayout(state, ids) }];
    checkedActive = 0;
  }
  if (!connectedLevels(checkedLevels)) throw new Error("Rooms are not connected");
  return { checkedLevels, checkedActive, checkedNextId: Math.max(0, ...ids) + 1 };
}

function restore(state) {
  const { checkedLevels, checkedActive, checkedNextId } = validateProject(state);
  layoutReplacementVersion++;
  cancelPointerAction();
  levels = checkedLevels;
  activeLevelId = checkedActive;
  ({ rooms, placements, belts } = levels.find(level => level.id === activeLevelId));
  nextId = checkedNextId;
  setTool({ type: "select" });
  updateLevelSelector();
  updatePower();
  centerField(rooms[0] || { x: INITIAL_X, y: INITIAL_Y });
}

function projectHash() {
  const bytes = new TextEncoder().encode(JSON.stringify(serialize()));
  let binary = "";
  bytes.forEach(byte => binary += String.fromCharCode(byte));
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

function restoreHash() {
  if (!location.hash.startsWith("#layout=")) return;
  try {
    const encoded = location.hash.slice(8).replaceAll("-", "+").replaceAll("_", "/");
    const bytes = Uint8Array.from(atob(encoded), c => c.charCodeAt(0));
    restore(JSON.parse(new TextDecoder().decode(bytes)));
    statusEl.textContent = "Shared layout loaded";
  } catch (error) { statusEl.textContent = `Could not read layout from URL: ${error.message}`; }
}

function centerField(point) {
  const wrap = document.querySelector(".canvas-wrap");
  wrap.scrollLeft = Math.max(0, (point.x + 8) * TILE * zoom - wrap.clientWidth / 2);
  wrap.scrollTop = Math.max(0, (point.y + 8) * TILE * zoom - wrap.clientHeight / 2);
}

function fitLayout() {
  if (!rooms.length) {
    setZoom(1);
    centerField({ x: INITIAL_X, y: INITIAL_Y });
    return;
  }
  const left = Math.min(...rooms.map(room => room.x));
  const top = Math.min(...rooms.map(room => room.y));
  const right = Math.max(...rooms.map(room => room.x + dimensions(room)[0]));
  const bottom = Math.max(...rooms.map(room => room.y + dimensions(room)[1]));
  const padding = 2 * TILE;
  setZoom(Math.min(1, canvasWrap.clientWidth / ((right - left) * TILE + 2 * padding),
    canvasWrap.clientHeight / ((bottom - top) * TILE + 2 * padding)));
  centerField({ x: (left + right) / 2 - 8, y: (top + bottom) / 2 - 8 });
}

function rotateSelected() {
  if (drag?.type === "room") {
    const room = rooms.find(item => item.id === drag.id);
    drag.rotation = ((drag.rotation ?? room.rotation ?? 0) + 1) % 4;
    if (cursorPoint) {
      drag.offsetX = cursorPoint.x - drag.x;
      drag.offsetY = cursorPoint.y - drag.y;
    }
    drag.moved = true;
    const plan = updateRoomDrag(cursorPoint || { x: drag.x + drag.offsetX, y: drag.y + drag.offsetY });
    statusEl.textContent = plan.problem ? `Cannot rotate room: ${plan.problem}`
      : `Release to rotate room to ${drag.rotation * 90}°`;
    draw();
    return;
  }
  if (drag) return;
  if (undergroundStart) { statusEl.textContent = "Choose the outlet to set underground direction"; return; }
  if (cursorPoint && tool.type !== "room") {
    const belt = beltDraft || beltAt(cursorPoint.x, cursorPoint.y) ||
      (tool.type === "belt" && preview?.type === "belt" ? preview : null);
    const index = belt ? belt.cells.findIndex(cell => cell.x === cursorPoint.x && cell.y === cursorPoint.y) : -1;
    if (index >= 0) {
      if (belt.kind === "underground") { statusEl.textContent = "Underground direction runs from inlet to outlet"; return; }
      belt.cells[index].direction = (beltDirection(belt.cells, index) + 1) % 4;
      statusEl.textContent = "Belt tile turned clockwise";
      draw();
      return;
    }
  }
  if (beltDraft) return;
  if (selected?.type === "machine") {
    const p = placements.find(item => item.id === selected.id);
    const rotation = (p.rotation + 1) % 4;
    if (canPlace(getMachine(p.slug), p.x, p.y, rotation, p.id)) {
      p.rotation = rotation;
      statusEl.textContent = "Machine rotated";
    } else statusEl.textContent = "Cannot rotate here — footprint would collide";
  } else if (selected?.type === "room") {
    const room = rooms.find(item => item.id === selected.id);
    const rotated = { ...room, rotation: ((room.rotation || 0) + 1) % 4 };
    const plan = roomMovePlan(room, room.x, room.y, rotated.rotation);
    if (!plan.problem) {
      applyRoomMovePlan(plan);
      statusEl.textContent = "Room rotated";
    } else statusEl.textContent = "Cannot rotate room: it would overlap, disconnect rooms, or block machines or belts";
  } else if (tool.type === "machine" || tool.type === "room") {
    previewRotation = (previewRotation + 1) % 4;
    if (preview?.type === "machine") preview.placement.rotation = previewRotation;
    if (preview?.type === "room") preview.room.rotation = previewRotation;
    if (tool.type === "room" && cursorPoint) updatePreview(cursorPoint);
    statusEl.textContent = `${tool.type === "room" ? "Room" : "Placement"} rotation: ${previewRotation * 90}°`;
  } else statusEl.textContent = "Select a room or machine to rotate";
  updateDetails();
  draw();
}

document.getElementById("zoom-out").addEventListener("click", () => setZoom(zoom - ZOOM_STEP));
document.getElementById("zoom-in").addEventListener("click", () => setZoom(zoom + ZOOM_STEP));
document.getElementById("zoom-reset").addEventListener("click", fitLayout);
document.getElementById("level-select").addEventListener("change", event => {
  switchLevel(Number(event.target.value));
  if (isoMode) { drawIsometric(); statusEl.textContent = "Station view (read-only): click a level to edit it"; }
});
document.getElementById("level-add").addEventListener("click", () => {
  addLevel();
  if (isoMode) drawIsometric();
});
document.getElementById("level-add-below").addEventListener("click", () => {
  addLevel(-1);
  if (isoMode) drawIsometric();
});
document.getElementById("iso-toggle").addEventListener("click", () => setIsometric(!isoMode));
document.getElementById("iso-turn").addEventListener("click", () => { isoTurn = (isoTurn + 1) % 4; drawIsometric(); });
document.getElementById("iso-spacing").addEventListener("input", event => {
  isoSpacing = Math.max(0, Math.min(40, Number(event.target.value) || 0));
  drawIsometric();
});
document.getElementById("iso-fade").addEventListener("change", event => { isoFade = event.target.checked; drawIsometric(); });
canvasWrap.addEventListener("wheel", event => {
  if (!event.ctrlKey && !event.metaKey) return;
  event.preventDefault();
  setZoom(zoom + (event.deltaY < 0 ? ZOOM_STEP : -ZOOM_STEP));
}, { passive: false });
document.getElementById("select").addEventListener("click", () => setTool({ type: "select" }));
document.getElementById("belt").addEventListener("click", () => toggleTool({ type: "belt" }));
document.getElementById("rotate").addEventListener("click", rotateSelected);
document.getElementById("belt-tier").addEventListener("change", event => {
  const tier = Number(event.target.value);
  if (!tierInfo(tier) || !undergroundInfo(tier) || drag) {
    event.target.value = String(drawTier);
    statusEl.textContent = drag ? "Finish or cancel moving before changing tier" : "Invalid belt tier";
    return;
  }
  const cancelledUnderground = tier !== drawTier && Boolean(undergroundStart);
  if (cancelledUnderground) {
    cancelPointerAction();
    preview = null;
  }
  drawTier = tier;
  const family = tool.type === "machine" && beltMachineFamily(tool.slug);
  if (family) {
    tool.slug = `${family}-mk-${tier}`;
    if (preview?.type === "machine") preview.placement.slug = tool.slug;
  }
  if (!beltDraft && preview?.type === "belt") preview.tier = tier;
  updateBeltPalette();
  draw();
  const info = tool.type === "underground" ? undergroundInfo(tier) : tierInfo(tier);
  statusEl.textContent = `Belt tools set to Mk${tier} (${info.capacity_per_min}/min${tool.type === "underground" ? `; ${info.confidence}` : ""})` +
    (cancelledUnderground ? "; unfinished underground pair cancelled" : beltDraft ? "; current belt keeps its tier" : "");
});
document.getElementById("selected-belt-tier").addEventListener("change", event => {
  const belt = selected?.type === "belt" && belts.find(item => item.id === selected.id);
  if (!belt) { statusEl.textContent = "Select a belt to change its tier"; return; }
  const tier = Number(event.target.value);
  if (!tierInfo(tier) || belt.kind === "underground" && !undergroundInfo(tier)) {
    event.target.value = String(belt.tier || 1);
    statusEl.textContent = "Invalid belt tier";
    return;
  }
  if (belt.kind === "underground") {
    const problem = undergroundProblem(belt.cells, rooms, placements, belts.filter(item => item.id !== belt.id), tier);
    if (problem) {
      event.target.value = String(belt.tier || 1);
      statusEl.textContent = `Cannot change underground tier: ${problem}`;
      return;
    }
  }
  if (tier > 1) belt.tier = tier; else delete belt.tier;
  updateDetails();
  draw();
  statusEl.textContent = belt.kind === "underground"
    ? `Underground Belt changed to Mk${tier} (${beltCapacityOf(belt)}/min; ${undergroundInfo(tier).confidence})`
    : `Belt changed to ${tierInfo(tier).name} (${tierInfo(tier).capacity_per_min}/min)`;
});
window.addEventListener("keydown", event => {
  if (document.getElementById("export-dialog").open || roomNameDialog.open || roomImportDialog.open) return;
  if (isoMode) {
    if (event.key === "Escape") setIsometric(false);
    return;
  }
  if ((event.key === "Delete" || event.key === "Backspace") &&
      !event.ctrlKey && !event.metaKey && !event.altKey && selected &&
      !event.target?.isContentEditable &&
      !["INPUT", "TEXTAREA", "SELECT"].includes(event.target?.tagName)) {
    event.preventDefault();
    deleteSelected();
    return;
  }
  if (event.key.toLowerCase() === "x" && !event.ctrlKey && !event.metaKey && !event.altKey &&
      !event.target?.isContentEditable && !["INPUT", "TEXTAREA", "SELECT"].includes(event.target?.tagName) &&
      cursorPoint && beltAt(cursorPoint.x, cursorPoint.y)) {
    event.preventDefault();
    deleteBeltTile();
    return;
  }
  if (event.key === "Escape") {
    setTool({ type: "select" });
    statusEl.textContent = "Selection cleared";
    return;
  }
  if ((event.key === "+" || event.key === "=") && !event.ctrlKey && !event.metaKey &&
      !event.altKey && !["INPUT", "TEXTAREA", "SELECT"].includes(event.target.tagName)) {
    setZoom(zoom + ZOOM_STEP);
    return;
  }
  if (event.key === "-" && !event.ctrlKey && !event.metaKey &&
      !event.altKey && !["INPUT", "TEXTAREA", "SELECT"].includes(event.target.tagName)) {
    setZoom(zoom - ZOOM_STEP);
    return;
  }
  if (event.key.toLowerCase() === "r" && !event.ctrlKey && !event.metaKey && !event.altKey &&
      !["INPUT", "TEXTAREA", "SELECT"].includes(event.target.tagName)) {
    event.preventDefault();
    rotateSelected();
  }
});

function deleteBeltTile() {
  if (drag || beltDraft || undergroundStart) { statusEl.textContent = "Finish or cancel drawing or moving first"; return; }
  const belt = cursorPoint && beltAt(cursorPoint.x, cursorPoint.y);
  if (!belt) return;
  if (belt.kind === "underground") {
    belts = belts.filter(item => item !== belt);
    if (selected?.type === "belt" && selected.id === belt.id) selected = null;
    updateDetails();
    draw();
    statusEl.textContent = "Underground belt pair removed";
    return;
  }
  const index = belt.cells.findIndex(cell => cell.x === cursorPoint.x && cell.y === cursorPoint.y);
  const parts = [
    { cells: belt.cells.slice(0, index), start: 0 },
    { cells: belt.cells.slice(index + 1), start: index + 1 }
  ].filter(part => part.cells.length).map(part => ({
    id: belt.id,
    ...(belt.tier ? { tier: belt.tier } : {}),
    cells: part.cells.map((cell, i) => {
      const direction = beltDirection(belt.cells, part.start + i);
      return direction === beltDirection(part.cells, i) ? cell : { ...cell, direction };
    })
  }));
  if (parts.length === 2) parts[1].id = nextId++;
  belts.splice(belts.indexOf(belt), 1, ...parts);
  if (!parts.length && selected?.type === "belt" && selected.id === belt.id) selected = null;
  if (preview?.type === "belt") preview = null;
  canvas.title = "";
  updateDetails();
  draw();
  statusEl.textContent = "Belt tile removed";
}

function roomRemovalPlan(room) {
  const candidates = projectLevels().map(level => ({
    ...level, rooms: level.rooms.filter(other => other.id !== room.id && !sameShaft(room, other))
  }));
  const blocked = candidates.find(level => level.placements.some(p =>
    !canPlace(getMachine(p.slug), p.x, p.y, p.rotation, p.id, level.rooms, level.placements, level.belts)) ||
      level.belts.some(belt => placedBeltProblem(belt, level.rooms, level.placements, [])));
  if (blocked) return { occupied: true, problem: `Cannot remove room: it supports machines or belts on ${blocked.name}.` };
  if (!connectedLevels(candidates)) return { problem: "Cannot remove room: it connects other rooms." };
  return { candidates };
}

function deleteSelected() {
  if (drag || beltDraft || undergroundStart) { statusEl.textContent = "Finish or cancel drawing or moving first"; return false; }
  if (!selected) { statusEl.textContent = "Select a room, machine, or belt first"; return false; }
  if (selected.type === "machine") {
    placements = placements.filter(p => p.id !== selected.id);
  } else if (selected.type === "belt") {
    belts = belts.filter(belt => belt.id !== selected.id);
  } else {
    const room = rooms.find(item => item.id === selected.id);
    if (!room) { statusEl.textContent = "Select a room first"; return false; }
    const { candidates, problem } = roomRemovalPlan(room);
    if (problem) { statusEl.textContent = problem; return false; }
    levels = candidates;
    rooms = candidates.find(level => level.id === activeLevelId).rooms;
  }
  selected = null;
  updateDetails();
  updatePower();
  draw();
  statusEl.textContent = "Selection deleted";
  return true;
}
document.getElementById("delete").addEventListener("click", deleteSelected);
document.getElementById("clear").addEventListener("click", () => {
  layoutReplacementVersion++;
  rooms = [];
  placements = [];
  belts = [];
  levels = [{ id: 0, name: "Main", rooms, placements, belts }];
  activeLevelId = 0;
  setTool({ type: "select" });
  updateLevelSelector();
  updatePower();
  statusEl.textContent = "Layout cleared";
});
document.getElementById("reset").addEventListener("click", async () => {
  const version = layoutReplacementVersion;
  try {
    const state = await fetchJson("data/default-layout.json");
    if (version !== layoutReplacementVersion) return;
    restore(state);
    fitLayout();
    statusEl.textContent = "Layout reset: Dock above Station 1x1 above Control Center";
  } catch (error) { statusEl.textContent = `Reset failed: ${error.message}`; }
});
const exampleSelect = document.getElementById("example-select");
const exampleDirectoryApi = "https://api.github.com/repos/bremonline/main-sequence-layout/contents/examples?ref=main";
let exampleNames = new Set();
let exampleListingFailed = false;
let exampleListing = false;

function isExampleName(name) {
  return typeof name === "string" && /\.json$/i.test(name) && !/[\/\\]/.test(name);
}

async function discoverExamples() {
  if (!location.hostname?.endsWith(".github.io")) {
    const response = await fetch("examples/", { cache: "no-cache" });
    if (response.ok) {
      const directory = new DOMParser().parseFromString(await response.text(), "text/html");
      return [...directory.querySelectorAll("a[href]")]
        .map(link => link.getAttribute("href"))
        .filter(href => href && !/[\/\\?#]/.test(href))
        .map(href => decodeURIComponent(href))
        .filter(isExampleName);
    }
    if (response.status !== 403 && response.status !== 404) {
      throw new Error(`examples/: HTTP ${response.status}`);
    }
  }
  const entries = await fetchJson(exampleDirectoryApi);
  if (!Array.isArray(entries)) throw new Error("Invalid examples directory response from GitHub");
  return entries.filter(entry => entry.type === "file" && isExampleName(entry.name)).map(entry => entry.name);
}

async function loadExamples() {
  if (exampleListing) return;
  exampleListing = true;
  exampleSelect.disabled = true;
  const retrying = exampleListingFailed;
  const placeholder = document.createElement("option");
  placeholder.value = "";
  try {
    exampleNames = new Set((await discoverExamples()).sort((a, b) => a.localeCompare(b)));
    placeholder.textContent = exampleNames.size ? "Select an example" : "No examples found";
    const options = [...exampleNames].map(name => {
      const option = document.createElement("option");
      option.value = name;
      option.textContent = name.replace(/\.json$/i, "");
      return option;
    });
    exampleSelect.replaceChildren(placeholder, ...options);
    exampleSelect.value = "";
    exampleListingFailed = false;
    if (retrying) statusEl.textContent = exampleNames.size ? "Examples available" : "No examples found";
  } catch (error) {
    exampleNames.clear();
    exampleListingFailed = true;
    placeholder.textContent = "Examples unavailable — click to retry";
    exampleSelect.replaceChildren(placeholder);
    exampleSelect.value = "";
    statusEl.textContent = `Examples unavailable: ${error.message}`;
  } finally {
    exampleListing = false;
    exampleSelect.disabled = !exampleListingFailed && !exampleNames.size;
  }
}

exampleSelect.addEventListener("focus", () => exampleListingFailed ? loadExamples() : undefined);
exampleSelect.addEventListener("change", async event => {
  const name = event.target.value;
  event.target.value = "";
  if (!name) return;
  if (!exampleNames.has(name)) {
    statusEl.textContent = "Example load failed: invalid example selection";
    return;
  }
  const originalLayout = JSON.stringify(serialize());
  const originalReplacementVersion = layoutReplacementVersion;
  event.target.disabled = true;
  statusEl.textContent = `Loading example: ${name}`;
  try {
    const layout = await fetchJson(`examples/${encodeURIComponent(name)}`);
    if (layoutReplacementVersion !== originalReplacementVersion || JSON.stringify(serialize()) !== originalLayout) {
      statusEl.textContent = "Example load cancelled: the layout was changed or reloaded while loading";
      return;
    }
    restore(layout);
    fitLayout();
    statusEl.textContent = `Example loaded: ${name}`;
  } catch (error) {
    statusEl.textContent = `Example load failed: ${error.message}`;
  } finally {
    event.target.disabled = false;
  }
});
const roomNameDialog = document.getElementById("room-name-dialog");
const roomNameInput = document.getElementById("room-name-input");
const roomNameDelete = document.getElementById("room-name-delete");
const roomNameDeleteStatus = document.getElementById("room-name-delete-status");
let namingRoomId = null;
function openRoomNameDialog(room) {
  namingRoomId = room.id;
  selected = { type: "room", id: room.id };
  roomNameInput.value = room.name || "";
  const { occupied, problem } = roomRemovalPlan(room);
  const elevator = isElevator(room);
  roomNameDelete.textContent = elevator ? "Delete elevator" : "Delete room";
  roomNameDelete.hidden = Boolean(occupied);
  roomNameDelete.disabled = Boolean(problem);
  roomNameDeleteStatus.textContent = problem || (elevator ? "Deleting this elevator removes its shaft from every level." : "");
  roomNameDeleteStatus.hidden = !roomNameDeleteStatus.textContent;
  roomNameDialog.returnValue = "";
  updateDetails();
  draw();
  roomNameDialog.showModal();
  roomNameInput.select();
}
document.getElementById("room-name-cancel").addEventListener("click", () => roomNameDialog.close());
roomNameDelete.addEventListener("click", () => {
  if (selected?.type !== "room" || selected.id !== namingRoomId) {
    roomNameDeleteStatus.textContent = "This room is no longer selected.";
  } else if (deleteSelected()) {
    roomNameDialog.close("delete");
    return;
  } else roomNameDeleteStatus.textContent = statusEl.textContent;
  roomNameDeleteStatus.hidden = false;
});
document.getElementById("room-name-form").addEventListener("submit", event => {
  event.preventDefault();
  const room = rooms.find(item => item.id === namingRoomId);
  if (room) {
    const name = cleanRoomName(roomNameInput.value);
    if (name) room.name = name; else delete room.name;
    statusEl.textContent = name ? `Room named “${name}”` : "Room name removed";
    updateDetails();
    draw();
  }
  roomNameDialog.close("save");
});
roomNameDialog.addEventListener("close", () => { namingRoomId = null; });
function downloadJson(filename, data) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function selectedRoom() {
  return selected?.type === "room" ? rooms.find(room => room.id === selected.id) : null;
}

function roomImportTarget() {
  const room = selectedRoom();
  if (!room) throw new Error("Select a room to replace");
  if (drag || beltDraft || undergroundStart) throw new Error("Finish or cancel drawing or moving first");
  return { roomId: room.id, levelId: activeLevelId, version: layoutReplacementVersion, layout: JSON.stringify(serialize()) };
}

function checkRoomImportTarget(target) {
  if (!target || target.levelId !== activeLevelId || target.roomId !== selectedRoom()?.id ||
      target.version !== layoutReplacementVersion || target.layout !== JSON.stringify(serialize())) {
    throw new Error("Room import cancelled: the selection or layout changed");
  }
  if (drag || beltDraft || undergroundStart) throw new Error("Finish or cancel drawing or moving first");
}

function roomImportPlan(target, template) {
  checkRoomImportTarget(target);
  const room = selectedRoom();
  const contents = roomContents(room);
  if (contents.skipped) throw new Error("Move or remove machines and belts crossing the room boundary before importing");
  const imported = templateAt(template, room.x, room.y);
  let newId = nextId;
  const removedPlacements = new Set(contents.placements.map(p => p.id));
  const removedBelts = new Set(contents.belts.map(belt => belt.id));
  const candidateLevels = projectLevels().map(level => {
    if (level.id === activeLevelId) {
      return {
        ...level,
        rooms: level.rooms.map(other => other.id === room.id ? { ...imported.room, id: room.id } : other),
        placements: [...level.placements.filter(p => !removedPlacements.has(p.id)),
          ...imported.placements.map(p => ({ ...p, id: newId++ }))],
        belts: [...level.belts.filter(belt => !removedBelts.has(belt.id)),
          ...imported.belts.map(belt => ({ ...belt, id: newId++ }))]
      };
    }
    const shaft = isElevator(room) && level.rooms.find(other => sameShaft(room, other));
    if (!isElevator(imported.room)) {
      return shaft ? { ...level, rooms: level.rooms.filter(other => other !== shaft) } : level;
    }
    const station = !shaft && level.rooms.find(other => other.size === "1x1" && other.x === room.x && other.y === room.y);
    if (station) {
      const otherContents = roomContents(station, level.placements, level.belts);
      if (otherContents.placements.length || otherContents.belts.length || otherContents.skipped) {
        throw new Error(`Station 1×1 on ${level.name} is not empty: remove its machines and belts first`);
      }
    }
    const replaced = shaft || station;
    const elevator = { size: imported.room.size, rotation: imported.room.rotation, x: room.x, y: room.y,
      id: replaced?.id ?? newId++, ...(replaced?.name ? { name: replaced.name } : {}) };
    return { ...level, rooms: replaced
      ? level.rooms.map(other => other === replaced ? elevator : other) : [...level.rooms, elevator] };
  });
  const state = { version: 4, activeLevel: activeLevelId, levels: candidateLevels };
  validateProject(state);
  return { state, machines: contents.placements.length, belts: contents.belts.length };
}

function applyRoomImport(target, template) {
  const { state } = roomImportPlan(target, template);
  const { scrollLeft, scrollTop } = canvasWrap;
  restore(state);
  canvasWrap.scrollLeft = scrollLeft;
  canvasWrap.scrollTop = scrollTop;
  selected = { type: "room", id: target.roomId };
  updateDetails();
  draw();
  statusEl.textContent = `Room replaced with “${template.name}”`;
}

const roomImportDialog = document.getElementById("room-import-dialog");
let roomFileTarget = null;
let pendingRoomImport = null;
let roomImportLoading = false;

// Lets the browser paint the loading state before slow synchronous validation/redraw.
function nextPaint() {
  return new Promise(resolve => typeof requestAnimationFrame === "function"
    ? requestAnimationFrame(() => setTimeout(resolve, 0)) : resolve());
}

function showRoomImportDialog(mode, message, title = "Importing room…") {
  roomImportLoading = mode === "loading";
  document.getElementById("room-import-title").textContent =
    roomImportLoading ? title : "Replace occupied room?";
  document.getElementById("room-import-warning").textContent = message;
  document.getElementById("room-import-actions").hidden = roomImportLoading;
  document.getElementById("room-import-spinner").hidden = !roomImportLoading;
  roomImportDialog.setAttribute("aria-busy", String(roomImportLoading));
  if (roomImportLoading) statusEl.textContent = message;
  if (!roomImportDialog.open) {
    roomImportDialog.returnValue = "";
    roomImportDialog.showModal();
  }
}

async function finishRoomImport(target, template) {
  showRoomImportDialog("loading", `Loading “${template.name}” into the selected room…`);
  await nextPaint();
  applyRoomImport(target, template);
  roomImportDialog.close("replace");
}

function failRoomImport(error) {
  if (roomImportDialog.open) roomImportDialog.close("failed");
  statusEl.textContent = `Room import failed: ${error.message}`;
}

document.getElementById("room-export").addEventListener("click", () => {
  const room = selectedRoom();
  if (!room) { statusEl.textContent = "Select a room to export it"; return; }
  const name = room.name || roomTypes[room.size].name || `Station ${room.size}`;
  const { template, skipped } = roomTemplate(room, name);
  const filename = `${name.replace(/[^\w-]+/g, "-").replace(/^-+|-+$/g, "").toLowerCase() || "room"}.room.json`;
  downloadJson(filename, template);
  statusEl.textContent = `Room exported as ${filename}` +
    (skipped ? `; ${skipped} item${skipped === 1 ? "" : "s"} crossing the room edge not included` : "");
});
document.getElementById("room-import").addEventListener("click", () => {
  try {
    roomFileTarget = roomImportTarget();
    document.getElementById("room-import-file").click();
  } catch (error) { statusEl.textContent = `Room import failed: ${error.message}`; }
});
document.getElementById("room-import-file").addEventListener("change", async event => {
  const file = event.target.files[0];
  if (!file) return;
  const target = roomFileTarget;
  roomFileTarget = null;
  event.target.value = "";
  showRoomImportDialog("loading", `Loading “${file.name}”…`);
  try {
    const template = parseRoomTemplate(JSON.parse(await file.text()));
    await nextPaint();
    const plan = roomImportPlan(target, template);
    if (plan.machines || plan.belts) {
      pendingRoomImport = { target, template };
      showRoomImportDialog("confirm",
        `Replace the selected room with “${template.name}”? This removes its ${plan.machines} machine(s) and ${plan.belts} belt route(s). This cannot be undone.`);
    } else await finishRoomImport(target, template);
  } catch (error) { failRoomImport(error); }
});
document.getElementById("room-import-cancel").addEventListener("click", () => roomImportDialog.close());
roomImportDialog.addEventListener("cancel", event => { if (roomImportLoading) event.preventDefault(); });
roomImportDialog.addEventListener("close", () => {
  if (!["replace", "failed"].includes(roomImportDialog.returnValue)) statusEl.textContent = "Room import cancelled";
  roomImportLoading = false;
  pendingRoomImport = null;
});
document.getElementById("room-import-form").addEventListener("submit", async event => {
  event.preventDefault();
  const pending = pendingRoomImport;
  pendingRoomImport = null;
  try {
    if (!pending) throw new Error("No room import is pending");
    await finishRoomImport(pending.target, pending.template);
  } catch (error) { failRoomImport(error); }
});

const exportDialog = document.getElementById("export-dialog");
const exportFilename = document.getElementById("export-filename");
document.getElementById("export").addEventListener("click", () => {
  exportFilename.value = "main-sequence-layout.json";
  exportFilename.setCustomValidity("");
  exportDialog.returnValue = "";
  exportDialog.showModal();
  exportFilename.select();
});
document.getElementById("export-cancel").addEventListener("click", () => exportDialog.close());
exportDialog.addEventListener("keydown", event => {
  if (event.key !== "Escape") return;
  event.preventDefault();
  event.stopPropagation();
  exportDialog.close();
});
exportDialog.addEventListener("close", () => {
  if (exportDialog.returnValue !== "export") statusEl.textContent = "Export cancelled";
});
exportFilename.addEventListener("input", () => exportFilename.setCustomValidity(""));
document.getElementById("export-form").addEventListener("submit", event => {
  event.preventDefault();
  const name = exportFilename.value.trim();
  if (!name) {
    exportFilename.setCustomValidity("Enter a filename");
    exportFilename.reportValidity();
    return;
  }
  const blob = new Blob([JSON.stringify(serialize(), null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = /\.json$/i.test(name) ? name : `${name}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  statusEl.textContent = `Layout exported as ${link.download}`;
  exportDialog.close("export");
});
document.getElementById("import").addEventListener("click", () => document.getElementById("import-file").click());
document.getElementById("import-file").addEventListener("change", async event => {
  const file = event.target.files[0];
  if (!file) return;
  event.target.value = "";
  showRoomImportDialog("loading", `Loading “${file.name}”…`, "Importing layout…");
  try {
    const state = JSON.parse(await file.text());
    await nextPaint();
    restore(state);
    roomImportDialog.close("replace");
    statusEl.textContent = "Layout imported";
  } catch (error) {
    if (roomImportDialog.open) roomImportDialog.close("failed");
    statusEl.textContent = `Import failed: ${error.message}`;
  }
});
document.getElementById("share").addEventListener("click", async () => {
  history.replaceState(null, "", `#layout=${projectHash()}`);
  try {
    await navigator.clipboard.writeText(location.href);
    statusEl.textContent = "Share link copied";
  } catch (_) { statusEl.textContent = "Share link added to address bar"; }
});

centerField({ x: INITIAL_X, y: INITIAL_Y });
loadData().then(async () => {
  if (location.hash.startsWith("#layout=")) restoreHash();
  else {
    restore(await fetchJson("data/default-layout.json"));
    fitLayout();
    statusEl.textContent = "Starter layout loaded: Dock above Station 1x1 above Control Center";
  }
  await loadExamples();
}).catch(error => {
  statusEl.textContent = `Data failed to load: ${error.message}`;
});
