const assert = require("node:assert/strict");
const { readFileSync, readdirSync } = require("node:fs");
const { join } = require("node:path");
const { test } = require("node:test");
const vm = require("node:vm");

async function app(hash = "") {
  const root = join(__dirname, "..");
  const elements = new Map();
  function element() {
    return {
      style: {}, dataset: {}, children: [], listeners: {}, attributes: {},
      classList: { toggle() {} },
      clientWidth: 800, clientHeight: 600, scrollLeft: 0, scrollTop: 0,
      addEventListener(name, callback) { this.listeners[name] = callback; },
      setAttribute(name, value) { this.attributes[name] = value; },
      append(...children) { this.children.push(...children); },
      replaceChildren(...children) { this.children = children; },
      getContext() {
        return new Proxy({}, {
          get(target, key) {
            if (key === "measureText") return text => ({ width: text.length * 6 });
            return target[key] ?? (() => {});
          }
        });
      },
      getBoundingClientRect() { return { left: 0, top: 0, width: 2048, height: 1536 }; },
      setPointerCapture() {},
      hasPointerCapture() { return false; }
    };
  }
  const get = id => {
    if (!elements.has(id)) elements.set(id, element());
    return elements.get(id);
  };
  const context = vm.createContext({
    document: {
      getElementById: get,
      querySelector: get,
      querySelectorAll: () => [],
      createElement: element,
      createElementNS(namespace, tag) { return { ...element(), namespaceURI: namespace, tagName: tag }; }
    },
    window: element(),
    location: { hash },
    TextEncoder, TextDecoder, btoa, atob, Blob,
    fetch: async path => {
      if (path === "examples/") return { ok: false, status: 404 };
      if (path === "https://api.github.com/repos/bremonline/main-sequence-layout/contents/examples?ref=main") {
        return { ok: true, json: async () => readdirSync(join(root, "examples"), { withFileTypes: true })
          .map(file => ({ name: file.name, type: file.isFile() ? "file" : "dir" })) };
      }
      return { ok: true, json: async () => JSON.parse(readFileSync(join(root, decodeURIComponent(path)), "utf8")) };
    }
  });
  vm.runInContext(readFileSync(join(root, "app.js"), "utf8"), context);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(vm.runInContext("machines.length", context), 15);
  return {
    run: code => vm.runInContext(code, context),
    pointerAt(name, x, y) {
      get("layout-canvas").listeners[name]({ button: 0, pointerId: 1, clientX: x, clientY: y });
    },
    pointer(name, x, y) {
      get("layout-canvas").listeners[name]({
        button: 0, pointerId: 1, clientX: x * 16 + 8, clientY: y * 16 + 8
      });
    }
  };
}

test("belt machines are grouped beside belts with confirmed footprints and port roles", async () => {
  const { run } = await app();
  assert.equal(run('document.getElementById("machine-list").children.length'), 8);
  assert.equal(run('document.getElementById("belt-machine-list").children.length'), 4);
  assert.equal(run('document.getElementById("belt-machine-list").children[0] === document.getElementById("belt")'), true);
  assert.equal(run('machineFootprint(getMachine("splitter-mk-1")).join("x")'), "1x1");
  assert.equal(run('machineFootprint(getMachine("belt-balancer-mk-1")).join("x")'), "2x1");
  assert.equal(run('machinePorts(getMachine("splitter-mk-1")).filter(p=>p.role==="input").length'), 1);
  assert.equal(run('machinePorts(getMachine("splitter-mk-1")).filter(p=>p.role==="output").length'), 3);
  assert.equal(run('machinePorts(getMachine("belt-balancer-mk-1")).filter(p=>p.role==="input").length'), 2);
  assert.equal(run('machinePorts(getMachine("belt-balancer-mk-1")).filter(p=>p.role==="output").length'), 2);
  assert.equal(run('machinePorts(getMachine("splitter-mk-1"),1).find(p=>p.role==="input").side'), "east");
});

test("one belt tier controls the palette without changing the active tool or preview rotation", async () => {
  const { run, pointer } = await app();
  run('restore({version:3,rooms:[{id:1,size:"1x1",x:48,y:32}],placements:[],belts:[]})');
  const changeTier = tier => {
    const select = run('document.getElementById("belt-tier")');
    select.value = String(tier);
    select.listeners.change({ target: select });
  };
  for (const tier of [1, 2, 3]) {
    changeTier(tier);
    assert.equal(run("tool.type"), "select");
    const slugs = JSON.parse(run('JSON.stringify(document.getElementById("belt-machine-list").children.slice(1).map(b=>b.dataset.slug))'));
    assert.deepEqual(slugs.sort(), ["underground-belt", `belt-balancer-mk-${tier}`, `splitter-mk-${tier}`].sort());
    const label = run('document.getElementById("belt-machine-list").children.find(b=>b.dataset.slug==="underground-belt").children[0].textContent');
    assert.match(label, new RegExp(`Mk${tier}`));
    assert.equal(label.includes("unverified"), false);
    const title = run('document.getElementById("belt-machine-list").children.find(b=>b.dataset.slug==="underground-belt").title');
    if (tier > 1) assert.match(title, /unverified/);
  }
  run(`document.getElementById("belt-machine-list").children.find(b=>b.dataset.slug==="splitter-mk-3").listeners.click();
    updatePreview({x:52,y:37});rotateSelected()`);
  changeTier(2);
  assert.equal(run("tool.slug"), "splitter-mk-2");
  assert.equal(run("preview.placement.slug"), "splitter-mk-2");
  assert.equal(run("preview.placement.rotation"), 1);
  pointer("pointerdown", 52, 37);
  assert.equal(run("placements[0].slug"), "splitter-mk-2");
  assert.equal(run("placements[0].rotation"), 1);
  run(`document.getElementById("belt-machine-list").children.find(b=>b.dataset.slug==="belt-balancer-mk-2").listeners.click();
    updatePreview({x:56,y:38});rotateSelected()`);
  changeTier(1);
  assert.equal(run("tool.slug"), "belt-balancer-mk-1");
  assert.equal(run("preview.placement.rotation"), 1);
  pointer("pointerdown", 56, 38);
  assert.equal(run("placements[1].slug"), "belt-balancer-mk-1");
  assert.equal(run("placements[1].rotation"), 1);
});

test("changing the shared tier keeps surface drafts and cancels unfinished underground pairs", async () => {
  const { run, pointer } = await app();
  run('restore({version:3,rooms:[{id:1,size:"1x1",x:32,y:32}],placements:[],belts:[]})');
  const changeTier = tier => {
    const select = run('document.getElementById("belt-tier")');
    select.value = String(tier);
    select.listeners.change({ target: select });
  };
  changeTier(2);
  run('document.getElementById("belt").listeners.click()');
  pointer("pointerdown", 35, 35); pointer("pointerup", 35, 35);
  assert.equal(run("beltDraft.clickMode"), true);
  changeTier(3);
  assert.equal(run("tool.type"), "belt");
  assert.equal(run("beltDraft.tier"), 2);
  assert.match(run('document.getElementById("status").textContent'), /current belt keeps its tier/);
  pointer("pointermove", 38, 35); pointer("pointerdown", 38, 35);
  assert.equal(run("belts[0].tier"), 2);
  pointer("pointermove", 35, 37);
  changeTier(1);
  assert.equal(run("preview.tier"), 1);
  changeTier(3);
  run('document.getElementById("belt-machine-list").children.find(b=>b.dataset.slug==="underground-belt").listeners.click()');
  pointer("pointerdown", 34, 39);
  changeTier(3);
  assert.notEqual(run("undergroundStart"), null);
  changeTier(1);
  assert.equal(run("tool.type"), "underground");
  assert.equal(run("undergroundStart"), null);
  assert.match(run('document.getElementById("status").textContent'), /unfinished underground pair cancelled/);
  pointer("pointerdown", 34, 40);
  assert.equal(run("belts.length"), 1);
  pointer("pointerdown", 40, 40);
  assert.equal(run("belts[1].tier"), undefined);
});

test("export asks for a filename, adds the JSON extension, and respects cancellation", async () => {
  const { run } = await app();
  const layout = run("JSON.stringify(serialize())");
  run(`globalThis.downloads=[];
    Object.assign(document.getElementById("export-dialog"),{
      showModal(){this.open=true;},
      close(value){this.open=false;if(value!==undefined)this.returnValue=value;this.listeners.close();}
    });
    Object.assign(document.getElementById("export-filename"),{
      select(){},
      setCustomValidity(message){this.validationMessage=message;},
      reportValidity(){return !this.validationMessage;}
    });
    globalThis.URL={
      createObjectURL(blob){globalThis.exportedBlob=blob;return "blob:layout";},
      revokeObjectURL(url){globalThis.revokedURL=url;}
    };
    globalThis.setTimeout=callback=>callback();
    document.createElement=()=>({click(){downloads.push({name:this.download,href:this.href});}});`);
  for (const [filename, expected] of [
    ["My factory", "My factory.json"],
    ["  Titanium setup.json  ", "Titanium setup.json"],
    ["Station.JSON", "Station.JSON"]
  ]) {
    run('document.getElementById("export").listeners.click()');
    assert.equal(run('document.getElementById("export-dialog").open'), true);
    assert.equal(run('document.getElementById("export-filename").value'), "main-sequence-layout.json");
    run(`document.getElementById("export-filename").value=${JSON.stringify(filename)};
      document.getElementById("export-form").listeners.submit({preventDefault(){}})`);
    assert.equal(run('document.getElementById("export-dialog").open'), false);
    assert.equal(run("downloads.at(-1).name"), expected);
    assert.equal(run("downloads.at(-1).href"), "blob:layout");
    assert.equal(run("exportedBlob.type"), "application/json");
    assert.equal(JSON.stringify(JSON.parse(await run("exportedBlob.text()"))), layout);
    assert.equal(run("revokedURL"), "blob:layout");
  }
  run(`document.getElementById("export").listeners.click();
    selected={type:"room",id:1};
    window.listeners.keydown({key:"Escape",target:{tagName:"INPUT"}})`);
  assert.equal(run("selected.id"), 1);
  run('document.getElementById("export-cancel").listeners.click()');
  assert.equal(run("downloads.length"), 3);
  assert.equal(run('document.getElementById("export-dialog").open'), false);
  assert.match(run('document.getElementById("status").textContent'), /cancelled/i);
  run(`document.getElementById("export").listeners.click();
    document.getElementById("export-dialog").listeners.keydown({
      key:"Escape",preventDefault(){},stopPropagation(){}
    })`);
  assert.equal(run('document.getElementById("export-dialog").open'), false);
  assert.equal(run("selected.id"), 1);
  assert.equal(run("downloads.length"), 3);
  for (const filename of ["", "   "]) {
    run(`document.getElementById("export").listeners.click();
      document.getElementById("export-filename").value=${JSON.stringify(filename)};
      document.getElementById("export-form").listeners.submit({preventDefault(){}})`);
    assert.equal(run("downloads.length"), 3);
    assert.equal(run('document.getElementById("export-dialog").open'), true);
    assert.match(run('document.getElementById("export-filename").validationMessage'), /filename/i);
    run('document.getElementById("export-filename").listeners.input()');
    assert.equal(run('document.getElementById("export-filename").validationMessage'), "");
  }
});

test("the examples dropdown loads each selected layout and allows loading it again", async () => {
  const { run } = await app();
  const options = JSON.parse(run('JSON.stringify(document.getElementById("example-select").children.map(option=>option.value))'));
  for (const name of ["Computational60.json", "HullResearch60.json"]) {
    assert.ok(options.includes(name), name);
    await run(`document.getElementById("example-select").value=${JSON.stringify(name)};
      document.getElementById("example-select").listeners.change({target:document.getElementById("example-select")})`);
    const expected = JSON.parse(readFileSync(join(__dirname, "..", "examples", name), "utf8"));
    assert.deepEqual(JSON.parse(run("JSON.stringify(serialize())")), expected);
    assert.match(run("statusEl.textContent"), /example loaded/i);
    assert.equal(run('document.getElementById("example-select").value'), "");
  }
  run('document.getElementById("clear").listeners.click()');
  await run(`document.getElementById("example-select").value="HullResearch60.json";
    document.getElementById("example-select").listeners.change({target:document.getElementById("example-select")})`);
  assert.deepEqual(JSON.parse(run("JSON.stringify(serialize())")),
    JSON.parse(readFileSync(join(__dirname, "..", "examples", "HullResearch60.json"), "utf8")));
});

test("example discovery lists local directory entries and GitHub Pages files without hardcoded names", async () => {
  const { run } = await app();
  run(`globalThis.originalFetch=fetch;
  globalThis.DOMParser=class {
    parseFromString(text) {
      return {querySelectorAll:()=>JSON.parse(text).map(href=>({getAttribute:()=>href}))};
    }
  };
  globalThis.fetch=async path=>{
    if(path!=="examples/") throw new Error("Unexpected listing request");
    return {ok:true,text:async()=>JSON.stringify([
      "Zeta.json","Alpha%20Layout.json","Zeta.json","subdir/skip.json",
      "%2E%2E%2Fsecret.json","notes.txt"
    ])};
  }`);
  await run("loadExamples()");
  assert.deepEqual(JSON.parse(run('JSON.stringify(document.getElementById("example-select").children.map(o=>o.value))')),
    ["", "Alpha Layout.json", "Zeta.json"]);

  run(`globalThis.requestedPath="";
    globalThis.fetch=async path=>{
      requestedPath=path;
      return originalFetch("examples/HullResearch60.json");
    }`);
  await run(`document.getElementById("example-select").value="Alpha Layout.json";
    document.getElementById("example-select").listeners.change({target:document.getElementById("example-select")})`);
  assert.equal(run("requestedPath"), "examples/Alpha%20Layout.json");
  assert.deepEqual(JSON.parse(run("JSON.stringify(serialize())")),
    JSON.parse(readFileSync(join(__dirname, "..", "examples", "HullResearch60.json"), "utf8")));

  run(`location.hostname="bremonline.github.io";
    globalThis.fetch=async path=>{
      if(!path.startsWith("https://api.github.com/repos/bremonline/main-sequence-layout/contents/examples")) {
        throw new Error("Unexpected GitHub Pages listing request");
      }
      return {ok:true,json:async()=>[
        {name:"New Example.json",type:"file"},{name:"folder.json",type:"dir"},
        {name:"../outside.json",type:"file"},{name:"notes.txt",type:"file"}
      ]};
    }`);
  await run("loadExamples()");
  assert.deepEqual(JSON.parse(run('JSON.stringify(document.getElementById("example-select").children.map(o=>o.value))')),
    ["", "New Example.json"]);
});

test("example errors are reported without replacing the current layout", async () => {
  const { run } = await app();
  const original = run("JSON.stringify(serialize())");
  run('globalThis.originalFetch=fetch;globalThis.fetch=async()=>({ok:false,status:503})');
  await run(`document.getElementById("example-select").value="Computational60.json";
    document.getElementById("example-select").listeners.change({target:document.getElementById("example-select")})`);
  assert.equal(run("JSON.stringify(serialize())"), original);
  assert.match(run("statusEl.textContent"), /example.*failed.*503/i);
  assert.equal(run('document.getElementById("example-select").disabled'), false);

  run('globalThis.fetch=async()=>({ok:true,json:async()=>({version:3,rooms:[],placements:[{}],belts:[]})})');
  await run(`document.getElementById("example-select").value="Computational60.json";
    document.getElementById("example-select").listeners.change({target:document.getElementById("example-select")})`);
  assert.equal(run("JSON.stringify(serialize())"), original);
  assert.match(run("statusEl.textContent"), /example.*failed/i);

  run('globalThis.fetch=async()=>({ok:false,status:403})');
  await run("loadExamples()");
  assert.match(run("statusEl.textContent"), /examples.*403/i);
  assert.match(run('document.getElementById("example-select").children[0].textContent'), /unavailable/i);
  run("globalThis.fetch=originalFetch");
  await run('document.getElementById("example-select").listeners.focus()');
  assert.ok(run('document.getElementById("example-select").children.some(o=>o.value==="Computational60.json")'));
});

test("an example response does not overwrite a layout edited or reloaded while it was loading", async () => {
  const { run } = await app();
  run(`globalThis.originalFetch=fetch;
    globalThis.fetch=()=>new Promise(resolve=>globalThis.finishExampleFetch=resolve)`);
  const loading = run(`document.getElementById("example-select").value="Computational60.json";
    document.getElementById("example-select").listeners.change({target:document.getElementById("example-select")})`);
  assert.equal(run('document.getElementById("example-select").disabled'), true);
  run('document.getElementById("clear").listeners.click()');
  run('finishExampleFetch(originalFetch("examples/Computational60.json"))');
  await loading;
  assert.equal(run("rooms.length"), 0);
  assert.match(run("statusEl.textContent"), /cancelled.*layout.*changed or reloaded/i);
  assert.equal(run('document.getElementById("example-select").disabled'), false);

  const replaced = run(`document.getElementById("example-select").value="Computational60.json";
    document.getElementById("example-select").listeners.change({target:document.getElementById("example-select")})`);
  run('restore({version:3,rooms:[],placements:[],belts:[]})');
  run('finishExampleFetch(originalFetch("examples/Computational60.json"))');
  await replaced;
  assert.equal(run("rooms.length"), 0);
  assert.match(run("statusEl.textContent"), /cancelled.*layout.*changed or reloaded/i);
});

test("belt machine ports connect on their role-specific sides and render role triangles", async () => {
  const { run } = await app();
  run(`restore({version:3,rooms:[{id:1,size:"1x1",x:48,y:32}],
    placements:[{id:2,slug:"splitter-mk-1",x:52,y:40,rotation:0},
      {id:3,slug:"belt-balancer-mk-1",x:55,y:40,rotation:0}],belts:[]});
    globalThis.flattenSVG=node=>[node,...node.children.flatMap(flattenSVG)];draw()`);
  assert.equal(run('portConnection({x:52,y:39},{x:52,y:38}).role'), "input");
  assert.equal(run('portConnection({x:53,y:40},{x:54,y:40}).role'), "output");
  assert.equal(run('portConnection({x:55,y:39},{x:55,y:38}).role'), "input");
  assert.equal(run('portConnection({x:55,y:41},{x:55,y:42}).role'), "output");
  assert.equal(run('flattenSVG(symbols).filter(n=>n.attributes["data-port-role"]==="input").length'), 3);
  assert.equal(run('flattenSVG(symbols).filter(n=>n.attributes["data-port-role"]==="output").length'), 5);
  assert.equal(run(`new Set(flattenSVG(symbols).find(n=>n.attributes["data-machine-id"]==="2").children
    .filter(n=>n.attributes["data-port-role"]==="output")
    .map(n=>n.attributes.d)).size`), 3);
  assert.equal(run('flattenSVG(symbols).filter(n=>n.attributes["data-symbol"]==="machine-port").every(n=>n.attributes.fill==="#51c889")'), true);
  assert.equal(run('flattenSVG(symbols).some(n=>n.attributes["data-symbol"]==="orientation")'), false);
});

test("parallel balancer belts stay separate when drawn to or from adjacent ports", async () => {
  const { run, pointer } = await app();
  const directions = { north: [0,-1], east: [1,0], south: [0,1], west: [-1,0] };
  for (let rotation = 0; rotation < 4; rotation++) {
    for (const role of ["input", "output"]) for (const fromPort of [true, false]) {
      for (const clickMode of [false, true]) {
        run(`restore({version:3,rooms:[{id:1,size:"1x1",x:48,y:32}],
          placements:[{id:2,slug:"belt-balancer-mk-1",x:55,y:39,rotation:${rotation}}],belts:[]});
          setTool({type:"belt"})`);
        const ports = JSON.parse(run(`JSON.stringify(machinePorts(getMachine("belt-balancer-mk-1"),${rotation})
          .filter(port=>port.role==="${role}"))`));
        const ends = ports.map(port => {
          const [dx, dy] = directions[port.side];
          return { near: {x:55 + port.x + dx, y:39 + port.y + dy},
            far: {x:55 + port.x + 4 * dx, y:39 + port.y + 4 * dy} };
        });
        for (const { near, far } of ends) {
          const [start, end] = fromPort ? [near, far] : [far, near];
          pointer("pointermove", start.x, start.y);
          pointer("pointerdown", start.x, start.y);
          if (clickMode) pointer("pointerup", start.x, start.y);
          pointer("pointermove", end.x, end.y);
          if (clickMode) pointer("pointerdown", end.x, end.y);
          pointer("pointerup", end.x, end.y);
        }
        const scenario = `rotation ${rotation}, ${role}, fromPort ${fromPort}, click ${clickMode}`;
        assert.equal(run("belts.length"), 2, scenario);
        assert.equal(run("belts.every(belt=>belt.cells.length===4)"), true, scenario);
        for (const { near } of ends) {
          assert.equal(run(`beltConnections(beltAt(${near.x},${near.y}).cells)
            .some(port=>port.placement?.id===2 && port.role==="${role}" &&
              port.cell.x===${near.x} && port.cell.y===${near.y})`), true, scenario);
        }
        const [a, b] = ends.map(({ near }) => `${near.x},${near.y}`);
        assert.equal(run(`beltFlow.get("${a}").neighbors.has("${b}")`), false, scenario);
        run("restore(serialize())");
        assert.equal(run("belts.length"), 2, scenario);
      }
    }
  }
});

test("port-connected endpoints resist incidental joins but allow explicit extension", async () => {
  const { run, pointer } = await app();
  const reset = () => run(`restore({version:3,rooms:[{id:1,size:"1x1",x:48,y:32}],
    placements:[{id:2,slug:"belt-balancer-mk-1",x:56,y:38,rotation:1}],
    belts:[{id:3,cells:[{x:52,y:38},{x:53,y:38},{x:54,y:38},{x:55,y:38}]}]});
    setTool({type:"belt"})`);
  reset();
  pointer("pointerdown",55,37);
  assert.equal(run("beltDraft.sourceId"), null);
  pointer("pointerup",55,35);
  assert.equal(run("belts.length"), 2);
  assert.equal(run("belts[0].cells.length"), 4);
  reset();
  pointer("pointerdown",55,38);
  pointer("pointerup",55,37);
  assert.equal(run("belts.length"), 1);
  assert.equal(run("belts[0].cells.length"), 5);
  reset();
  pointer("pointerdown",55,35);
  pointer("pointerup",55,38);
  assert.equal(run("belts.length"), 1);
  assert.equal(run("belts[0].cells.length"), 7);
});

test("underground belts place in two clicks across six intervening tiles, save, and cancel safely", async () => {
  const { run, pointer } = await app();
  run(`restore({version:3,rooms:[{id:1,size:"2x2",x:32,y:32}],
    placements:[{id:2,slug:"container",x:39,y:39,rotation:0}],
    belts:[{id:3,cells:[{x:42,y:38},{x:42,y:39},{x:42,y:40}]}]});
    setTool({type:"underground",slug:"underground-belt"})`);
  pointer("pointerdown",37,40);
  pointer("pointerup",37,40);
  assert.equal(run("belts.length"),1);
  assert.equal(run("undergroundStart.x"),37);
  assert.equal(run("serialize().belts.length"),1);
  for (const [x,y] of [[45,40],[44,41],[37,40],[42,40]]) {
    pointer("pointerdown",x,y);
    assert.equal(run("belts.length"),1);
    assert.notEqual(run("undergroundStart"),null);
  }
  pointer("pointerdown",44,40);
  assert.equal(run("belts.length"),2);
  assert.equal(run("belts[1].kind"),"underground");
  assert.equal(run("undergroundStart"),null);
  run("globalThis.savedUnderground=JSON.stringify(serialize());restore(JSON.parse(savedUnderground))");
  assert.equal(run("JSON.stringify(serialize())"),run("savedUnderground"));
  run('globalThis.nodes=node=>[node,...node.children.flatMap(nodes)]');
  assert.equal(run('nodes(symbols).filter(n=>n.attributes["data-symbol"]==="underground-link").length'),1);
  run('selected={type:"room",id:1};deleteSelected()');
  assert.equal(run("rooms.length"),1);
  run('setTool({type:"underground",slug:"underground-belt"})');
  pointer("pointerdown",36,45);
  run('window.listeners.keydown({key:"Escape"})');
  assert.equal(run("undergroundStart"),null);
  assert.equal(run("belts.length"),2);
  pointer("pointermove",44,40);
  run('window.listeners.keydown({key:"x",target:{tagName:"BODY"},preventDefault(){}})');
  assert.equal(run("belts.length"),1);
});

test("each underground tier places within its range and survives layout and room-file round trips", async () => {
  const { run, pointer } = await app();
  run('globalThis.nodes=node=>[node,...node.children.flatMap(nodes)]');
  for (const tier of [1, 2, 3]) {
    run(`restore({version:3,rooms:[{id:1,size:"1x1",x:32,y:32}],placements:[],belts:[]});
      document.getElementById("belt-tier").listeners.change({target:{value:"${tier}"}});
      document.getElementById("belt-machine-list").children.find(b=>b.dataset.slug==="underground-belt").listeners.click()`);
    const title = run('document.getElementById("belt-machine-list").children.find(b=>b.dataset.slug==="underground-belt").title');
    assert.match(title, new RegExp(`Capacity ${tier * 60}/min`));
    if (tier > 1) assert.match(title, /unverified/);
    pointer("pointerdown", 35, 35);
    pointer("pointerdown", 43, 35);
    assert.equal(run("belts.length"), 0);
    assert.match(run('document.getElementById("status").textContent'), /at most 6 intervening tiles/);
    pointer("pointerdown", 42, 35);
    assert.equal(run("belts[0].tier"), tier === 1 ? undefined : tier);
    assert.equal(run("beltCapacityOf(belts[0])"), tier * 60);
    assert.match(run('document.getElementById("selection-details").textContent'), new RegExp(`Underground Belt Mk${tier}.*capacity ${tier * 60}/min`));
    if (tier > 1) assert.match(run('document.getElementById("selection-details").textContent'), /unverified/);
    assert.equal(run(`nodes(symbols).filter(n=>n.attributes["data-symbol"]==="belt-arrow" && n.attributes["data-tier"]==="${tier}").length`), 2);
    run("globalThis.savedTunnel=JSON.stringify(serialize());restore(JSON.parse(savedTunnel))");
    assert.equal(run("JSON.stringify(serialize())"), run("savedTunnel"));
    run(`globalThis.savedRoom=parseRoomTemplate(roomTemplate(rooms[0],"Tunnel").template);
      globalThis.targetRoom=placeRoom({size:"1x1",x:48,y:32,rotation:0});
      selected={type:"room",id:targetRoom.id};
      applyRoomImport(roomImportTarget(),savedRoom)`);
    assert.equal(run("belts.length"), 2);
    assert.equal(run("belts[1].tier"), tier === 1 ? undefined : tier);
    assert.equal(run("JSON.stringify(belts[1].cells)"), '[{"x":51,"y":35},{"x":58,"y":35}]');
  }
});

test("underground flow connects machines, surface belts, and splitters in every direction with a 60/min limit", async () => {
  const { run } = await app();
  run(`recipes.push({name:"Tunnel source",machine:"refinery",inputs:[],
    outputs:[{item:"ore",per_min:"90/min"}]})`);
  for (const [dx,dy,rotation] of [[1,0,3],[0,1,0],[-1,0,1],[0,-1,2]]) {
    const first={x:45,y:45},second={x:45+5*dx,y:45+5*dy};
    const source={x:first.x-4*dx-1,y:first.y-4*dy-1};
    const splitter={x:second.x+2*dx,y:second.y+2*dy};
    const fixture={version:3,rooms:[{id:1,size:"2x2",x:32,y:32}],
      placements:[{id:2,slug:"refinery",...source,rotation:0,recipe:"Tunnel source"},
        {id:3,slug:"splitter-mk-1",...splitter,rotation}],
      belts:[{id:4,cells:[{x:first.x-2*dx,y:first.y-2*dy},{x:first.x-dx,y:first.y-dy}]},
        {id:5,kind:"underground",cells:[first,second]},
        {id:6,cells:[{x:second.x+dx,y:second.y+dy,direction:dx>0?0:dy>0?1:dx<0?2:3}]},
        {id:7,cells:[{x:splitter.x+dx,y:splitter.y+dy},{x:splitter.x+2*dx,y:splitter.y+2*dy}]}]};
    run(`restore(${JSON.stringify(fixture)})`);
    for (const cell of [first,second,fixture.belts[2].cells[0],fixture.belts[3].cells[1]]) {
      assert.equal(run(`beltFlow.get("${cell.x},${cell.y}").total`),60);
      assert.equal(run(`beltFlow.get("${cell.x},${cell.y}").unknown`),false);
    }
  }
  run(`restore({version:3,rooms:[{id:1,size:"2x2",x:32,y:32}],
    placements:[{id:2,slug:"refinery",x:36,y:39,rotation:0,recipe:"Tunnel source"},
      {id:3,slug:"splitter-mk-1",x:46,y:40,rotation:3}],
    belts:[{id:4,kind:"underground",cells:[{x:39,y:40},{x:45,y:40}]},
      {id:5,cells:[{x:47,y:40},{x:48,y:40}]}]})`);
  assert.equal(run('beltFlow.get("48,40").total'),60);
  run(`recipes.find(r=>r.name==="Tunnel source").outputs=[
    {item:"ore",per_min:"60/min"},{item:"water",per_min:"30/min"}];draw()`);
  assert.equal(run('beltFlow.get("48,40").rates.get("ore")'),40);
  assert.equal(run('beltFlow.get("48,40").rates.get("water")'),20);
  run('delete placements[0].recipe;draw()');
  assert.equal(run('beltFlow.get("48,40").unknown'),true);
});

test("splitter output feeds linked underground pairs directly into machine demand", async () => {
  const { run } = await app();
  run(`restore({version:3,rooms:[{id:1,size:"2x2",x:32,y:32}],
    placements:[{id:2,slug:"splitter-mk-1",x:39,y:40,rotation:3},
      {id:3,slug:"assembler",x:51,y:39,rotation:0,recipe:"Hull Plate Titanium Crafting"}],
    belts:[{id:4,cells:[{x:37,y:40},{x:38,y:40}]},
      {id:5,kind:"underground",cells:[{x:40,y:40},{x:45,y:40}]},
      {id:6,kind:"underground",cells:[{x:46,y:40},{x:50,y:40}]}]})`);
  for (const cell of ["38,40","40,40","45,40","46,40","50,40"]) {
    assert.equal(run(`beltFlow.get("${cell}").total`),30);
    assert.equal(run(`beltFlow.get("${cell}").load`),"equal");
  }
});

test("underground restore rejects malformed pairs atomically and allows occupied hidden spans", async () => {
  const { run } = await app();
  run("globalThis.beforeTunnel=JSON.stringify(serialize())");
  for (const cells of [
    [{x:52,y:36}], [{x:52,y:36},{x:52,y:36}],
    [{x:52,y:36},{x:60,y:36}], [{x:52,y:36},{x:55,y:39}],
    [{x:52,y:36,direction:0},{x:55,y:36}]
  ]) {
    assert.throws(()=>run(`restore({version:3,rooms:[{id:1,size:"1x1",x:48,y:32}],
      placements:[],belts:[{id:2,kind:"underground",cells:${JSON.stringify(cells)}}]})`), /Invalid belt/);
    assert.equal(run("JSON.stringify(serialize())"),run("beforeTunnel"));
  }
});

test("underground inputs infer feasible demand but never infer flow exceeding tunnel capacity", async () => {
  const { run } = await app();
  run(`restore({version:3,rooms:[{id:1,size:"2x2",x:32,y:32}],
    placements:[{id:2,slug:"assembler",x:48,y:39,rotation:0,recipe:"Hull Plate Titanium Crafting"}],
    belts:[{id:3,kind:"underground",cells:[{x:40,y:40},{x:47,y:40}]}]})`);
  for (const cell of ["40,40","47,40"]) {
    assert.equal(run(`beltFlow.get("${cell}").total`),30);
    assert.equal(run(`beltFlow.get("${cell}").inferred`),true);
  }
  run('recipes.find(r=>r.name==="Hull Plate Titanium Crafting").inputs[0].per_min="90/min";draw()');
  for (const cell of ["40,40","47,40"]) {
    assert.equal(run(`beltFlow.get("${cell}").unknown`),true);
    assert.ok(run(`beltFlow.get("${cell}").total`)<=60);
  }
});

test("underground tier capacity caps known flows and bounds inferred demand", async () => {
  const { run, pointer } = await app();
  run(`recipes.push({name:"Tier tunnel source",machine:"refinery",inputs:[],
    outputs:[{item:"ore",per_min:"160/min"},{item:"water",per_min:"80/min"}]})`);
  for (const tier of [1, 2, 3]) {
    const capacity = tier * 60;
    run(`restore({version:3,rooms:[{id:1,size:"2x2",x:32,y:32}],
      placements:[{id:2,slug:"refinery",x:36,y:39,rotation:0,recipe:"Tier tunnel source"}],
      belts:[{id:3,kind:"underground",tier:${tier},cells:[{x:39,y:40},{x:45,y:40}]},
        {id:4,tier:3,cells:[{x:46,y:40},{x:47,y:40}]}]})`);
    for (const cell of ["39,40", "45,40", "46,40"]) {
      assert.equal(run(`beltFlow.get("${cell}").total`), capacity);
      assert.equal(run(`beltFlow.get("${cell}").rates.get("ore")`), capacity * 2 / 3);
      assert.equal(run(`beltFlow.get("${cell}").rates.get("water")`), capacity / 3);
      assert.equal(run(`beltFlow.get("${cell}").unknown`), false);
    }
    pointer("pointermove", 45, 40);
    assert.match(run("canvas.title"), new RegExp(`Tunnel capacity: ${capacity}/min`));
    if (tier > 1) assert.match(run("canvas.title"), /unverified/);
    run(`recipes.find(r=>r.name==="Hull Plate Titanium Crafting").inputs[0].per_min="${capacity}/min";
      restore({version:3,rooms:[{id:1,size:"2x2",x:32,y:32}],
        placements:[{id:2,slug:"assembler",x:48,y:39,rotation:0,recipe:"Hull Plate Titanium Crafting"}],
        belts:[{id:3,kind:"underground",tier:${tier},cells:[{x:40,y:40},{x:47,y:40}]}]})`);
    for (const cell of ["40,40", "47,40"]) {
      assert.equal(run(`beltFlow.get("${cell}").total`), capacity);
      assert.equal(run(`beltFlow.get("${cell}").inferred`), true);
    }
    run(`recipes.find(r=>r.name==="Hull Plate Titanium Crafting").inputs[0].per_min="${capacity + 1}/min";draw()`);
    for (const cell of ["40,40", "47,40"]) assert.equal(run(`beltFlow.get("${cell}").unknown`), true);
  }
});

test("selected underground tiers update costs and reject invalid or out-of-range changes", async () => {
  const { run } = await app();
  run(`restore({version:3,rooms:[{id:1,size:"1x1",x:32,y:32}],placements:[],
    belts:[{id:2,kind:"underground",cells:[{x:35,y:34},{x:40,y:34}]},
      {id:3,kind:"underground",tier:2,cells:[{x:35,y:36},{x:40,y:36}]},
      {id:4,kind:"underground",tier:3,cells:[{x:35,y:38},{x:40,y:38}]}]});
    selected={type:"belt",id:4};updateDetails()`);
  const cost = () => JSON.parse(run("JSON.stringify(Object.fromEntries(buildCostSummary().totals))"));
  assert.deepEqual(cost(), { "Lightweight Frames": 6, "Basic Motor": 8, "Servomotor": 10, "Maglev Coupling": 12 });
  assert.equal(run('document.getElementById("build-cost").children[0].textContent'),
    "0 machines · 3 underground pairs (Mk1 1, Mk2 1, Mk3 1)");
  const select = run('document.getElementById("selected-belt-tier")');
  select.value = "2";
  select.listeners.change({ target: select });
  assert.equal(run("belts[2].tier"), 2);
  assert.equal(run("beltCapacityOf(belts[2])"), 120);
  assert.deepEqual(cost(), { "Lightweight Frames": 6, "Basic Motor": 8, "Servomotor": 20 });
  select.value = "1";
  select.listeners.change({ target: select });
  assert.equal(run('"tier" in belts[2]'), false);
  assert.equal(run("beltCapacityOf(belts[2])"), 60);
  select.value = "4";
  select.listeners.change({ target: select });
  assert.equal(select.value, "1");
  assert.match(run('document.getElementById("status").textContent'), /Invalid belt tier/);
  run('undergroundInfo(2).max_intervening_tiles=2');
  select.value = "2";
  select.listeners.change({ target: select });
  assert.equal(select.value, "1");
  assert.equal(run("belts[2].tier"), undefined);
  assert.match(run('document.getElementById("status").textContent'), /Cannot change underground tier:.*at most 2 intervening tiles/);
});

test("underground tier data rejects invalid capacity or range but missing costs remain unknown", async () => {
  const { run } = await app();
  run(`globalThis.originalFetch=fetch;
    fetch=async (path,options)=>{
      const response=await originalFetch(path,options);
      if(path!=="data/machines.json")return response;
      const data=await response.json();mutateMachines(data);
      return {ok:true,json:async()=>data};
    }`);
  for (const change of [
    'm.tiers=m.tiers.filter(t=>t.tier!==2)',
    'm.tiers.find(t=>t.tier===2).capacity_per_min=0',
    'm.tiers.find(t=>t.tier===2).max_intervening_tiles=-1'
  ]) {
    run(`globalThis.mutateMachines=data=>{const m=data.machines.find(m=>m.slug==="underground-belt");${change}}`);
    await assert.rejects(run("loadData()"), /Missing underground belt data for Mk2/);
  }
  run('globalThis.mutateMachines=data=>{data.machines=data.machines.filter(m=>m.slug!=="underground-belt-mk-2")}');
  await run("loadData()");
  run(`restore({version:3,rooms:[{id:1,size:"1x1",x:32,y:32}],placements:[],
    belts:[{id:2,kind:"underground",tier:2,cells:[{x:35,y:34},{x:40,y:34}]}]})`);
  assert.equal(run('buildCostSummary().unknown.get("Underground Belt Mk2 pair")'), 1);
  assert.match(run('document.getElementById("build-cost").children.at(-1).textContent'), /Cost unknown: Underground Belt Mk2 pair/);
});

test("palette selections toggle off and Escape clears selection", async () => {
  const { run } = await app();
  for (const value of ['{type:"room",size:"dock"}', '{type:"machine",slug:"assembler"}']) {
    run(`toggleTool(${value})`);
    assert.notEqual(run("tool.type"), "select");
    run(`toggleTool(${value})`);
    assert.equal(run("tool.type"), "select");
  }
  run('toggleTool({type:"room",size:"dock"}); window.listeners.keydown({key:"Escape"})');
  assert.equal(run("tool.type"), "select");
  assert.equal(run("selected"), null);
});

test("Delete and Mac Backspace delete selections with existing safeguards", async () => {
  const { run } = await app();
  run(`restore({version:3,rooms:[{id:1,size:"1x1",x:48,y:32}],
    placements:[{id:2,slug:"container",x:50,y:34,rotation:0}],
    belts:[{id:3,cells:[{x:55,y:36}]}]});
    globalThis.prevented=0;
    globalThis.pressDelete=(key="Delete",target={tagName:"BODY"},extra={})=>
      window.listeners.keydown({key,target,preventDefault(){prevented++},...extra});
    selected={type:"machine",id:2};`);
  for (const tag of ["INPUT","TEXTAREA","SELECT"]) run(`pressDelete("Delete",{tagName:"${tag}"})`);
  run('pressDelete("Delete",{tagName:"DIV",isContentEditable:true});pressDelete("Delete",{tagName:"BODY"},{metaKey:true})');
  assert.equal(run("placements.length"),1);
  assert.equal(run("prevented"),0);
  run('pressDelete()');
  assert.equal(run("placements.length"),0);
  assert.equal(run("selected"),null);
  run('selected={type:"room",id:1};pressDelete()');
  assert.equal(run("rooms.length"),1);
  assert.match(run("statusEl.textContent"),/Cannot remove room/);
  run('selected={type:"belt",id:3};beltDraft={cells:[{x:56,y:36}]};pressDelete()');
  assert.equal(run("belts.length"),1);
  assert.match(run("statusEl.textContent"),/Finish or cancel/);
  run('beltDraft=null;pressDelete("Backspace")');
  assert.equal(run("belts.length"),0);
  run('selected={type:"room",id:1};pressDelete()');
  assert.equal(run("rooms.length"),0);
  const count = run("prevented");
  run('pressDelete()');
  assert.equal(run("prevented"),count);
});

test("starter view fits all three rooms with padding and Reset refits", async () => {
  const { run } = await app();
  assert.equal(run("zoom"), 600 / (52 * 16));
  assert.equal(run("canvasWrap.scrollTop"), 40 * 16 * run("zoom") - 300);
  assert.equal(run('document.getElementById("zoom-level").textContent'), "72%");
  run('setZoom(2); document.getElementById("zoom-reset").listeners.click()');
  assert.equal(run("zoom"), 600 / (52 * 16));
  assert.equal(run("(64 * 16 * zoom - canvasWrap.scrollTop) <= canvasWrap.clientHeight"), true);
  assert.equal(run("(16 * 16 * zoom - canvasWrap.scrollTop) >= 0"), true);
});

test("buttons, keyboard, and wheel zoom preserve the center of the visible canvas", async () => {
  const { run } = await app();
  run(`setZoom(1);canvasWrap.scrollLeft=400;canvasWrap.scrollTop=300;
    globalThis.center=()=>[(canvasWrap.scrollLeft+canvasWrap.clientWidth/2)/zoom,
      (canvasWrap.scrollTop+canvasWrap.clientHeight/2)/zoom];`);
  const center = run("JSON.stringify(center())");
  for (const action of [
    'document.getElementById("zoom-in").listeners.click()',
    'document.getElementById("zoom-out").listeners.click()',
    'window.listeners.keydown({key:"+",target:{tagName:"BODY"}})',
    'canvasWrap.listeners.wheel({ctrlKey:true,deltaY:-1,clientX:0,clientY:0,preventDefault(){}})',
    'canvasWrap.listeners.wheel({metaKey:true,deltaY:1,clientX:799,clientY:599,preventDefault(){}})'
  ]) {
    const zoom = run("zoom");
    run(action);
    assert.notEqual(run("zoom"), zoom);
    assert.equal(run("JSON.stringify(center())"), center);
  }
});

test("labels fit their available space without horizontal compression", async () => {
  const { run } = await app();
  assert.equal(run('fitLabel("Assembler", 60)'), "Assembler");
  assert.equal(run('fitLabel("Assembler", 42)'), "Asse...");
  assert.equal(run('fitLabel("Assembler", 10)'), "");
  const lines = JSON.parse(run('JSON.stringify(productLines("Hydrogen Fuel", 48))'));
  assert.deepEqual(lines, ["Hydrogen", "Fuel"]);
  const shortened = JSON.parse(run('JSON.stringify(productLines("Long product name with extra words", 48))'));
  assert.equal(shortened.length, 2);
  assert.ok(shortened.every(line => line.length * 6 <= 48));
  assert.equal(run('productLines("Hydrogen Fuel", 30, 1).length'), 1);
});

test("labels and symbols use SVG without accumulating across redraws or changing the layout", async () => {
  const { run } = await app();
  run(`restore({version:3,rooms:[{id:1,size:"1x1",x:48,y:32}],
    placements:[{id:2,slug:"refinery",x:50,y:34,rotation:0,recipe:"Hydrogen Fuel Fuel"}],
    belts:[{id:3,cells:[{x:55,y:36}]}]});
    globalThis.beforeSymbols=JSON.stringify(serialize());
    globalThis.flattenSVG=node=>[node,...node.children.flatMap(flattenSVG)];
    globalThis.initialNodes=flattenSVG(symbols).length; draw();`);
  assert.equal(run("flattenSVG(symbols).length"), run("initialNodes"));
  assert.equal(run('flattenSVG(symbols).filter(n=>n.tagName==="text").length'), 2);
  assert.equal(run('flattenSVG(symbols).filter(n=>n.attributes["data-symbol"]==="machine-port").length'), 4);
  assert.equal(run('flattenSVG(symbols).filter(n=>n.attributes["data-symbol"]==="belt-arrow").length'), 1);
  assert.equal(run('flattenSVG(symbols).slice(1).every(n=>n.namespaceURI==="http://www.w3.org/2000/svg")'), true);
  run("setZoom(2.5)");
  assert.equal(run("JSON.stringify(serialize())"), run("beforeSymbols"));
  assert.equal(run('flattenSVG(symbols).filter(n=>n.attributes["data-symbol"]==="machine-port").length'), 4);
});

test("labels counter-scale zoom to reveal more text and container corners show both edges", async () => {
  const { run } = await app();
  run(`restore({version:3,rooms:[{id:1,size:"1x1",x:48,y:32}],
    placements:[{id:2,slug:"refinery",x:50,y:34,rotation:0,recipe:"Hydrogen Fuel Fuel"},
      {id:3,slug:"container",x:56,y:34,rotation:0}],belts:[]});
    globalThis.nodes=node=>[node,...node.children.flatMap(nodes)];setZoom(1)`);
  assert.equal(run('nodes(symbols).find(n=>n.attributes["data-machine-id"]==="2").children[0].attributes.transform.endsWith("scale(1)")'), true);
  const short = run('nodes(symbols).filter(n=>n.tagName==="text").map(n=>n.textContent).join("|")');
  run("setZoom(2.5)");
  assert.equal(run('nodes(symbols).find(n=>n.attributes["data-machine-id"]==="2").children[0].attributes.transform.endsWith("scale(0.4)")'), true);
  const full = run('nodes(symbols).filter(n=>n.tagName==="text").map(n=>n.textContent).join("|")');
  assert.ok(full.includes("Refinery"));
  assert.ok(full.includes("Hydrogen Fuel"));
  assert.notEqual(short, full);
  assert.equal(run('nodes(symbols).find(n=>n.attributes["data-machine-id"]==="3").children.filter(n=>n.attributes["data-symbol"]==="machine-port").length'), 8);
});

test("Fit layout frames wide factories below 50% without changing saved geometry", async () => {
  const { run } = await app();
  run(`restore({version:3,rooms:Array.from({length:8},(_,i)=>({
    id:i+1,size:"1x1",x:i*16,y:32,rotation:0
  })),placements:[],belts:[]}); globalThis.beforeFit=JSON.stringify(serialize());
  canvasWrap.clientWidth=360;fitLayout()`);
  assert.equal(run("zoom"), 360 / (132 * 16));
  assert.equal(run("JSON.stringify(serialize())"), run("beforeFit"));
  assert.equal(run("128*TILE*zoom <= canvasWrap.clientWidth"), true);
});

test("hover gives full machine and recipe information for compact labels", async () => {
  const { run, pointer } = await app();
  run(`restore({version:3,rooms:[{id:1,size:"1x1",x:48,y:32}],
    placements:[{id:2,slug:"refinery",x:50,y:34,rotation:0,recipe:"Hydrogen Fuel Fuel"}],belts:[]})`);
  pointer("pointermove", 51, 35);
  assert.match(run("canvas.title"), /Refinery/);
  assert.match(run("canvas.title"), /Hydrogen Fuel/);
  assert.match(run("canvas.title"), /confirmed/);
  pointer("pointerleave", 51, 35);
  assert.equal(run("canvas.title"), "");
});

test("room rotation updates dimensions, openings, and saved orientation", async () => {
  const { run } = await app();
  run('restore({version:2,rooms:[{id:1,size:"2x1",x:48,y:32}],placements:[]}); selected={type:"room",id:1}; rotateSelected()');
  assert.equal(run("dimensions(rooms[0]).join(',')"), "16,32");
  assert.equal(run("openingOnEdge(rooms[0],53,32)"), true);
  assert.equal(run("openingOnEdge(rooms[0],48,37)"), false);
  run("restore(serialize())");
  assert.equal(run("rooms[0].rotation"), 1);
  assert.throws(() => run('restore({version:2,rooms:[{id:1,size:"dock",x:48,y:32,rotation:4}],placements:[]})'), /Invalid room/);
});

test("dock and control center previews rotate, including before hovering", async () => {
  const { run } = await app();
  for (const size of ["dock", "control-center"]) {
    run(`setTool({type:"room",size:"${size}"}); rotateSelected(); updatePreview({x:48,y:32})`);
    assert.equal(run("preview.room.rotation"), 1);
    assert.equal(run("openingOnEdge(preview.room,63,39)"), true);
    assert.equal(run("openingOnEdge(preview.room,55,32)"), false);
    run("rotateSelected()");
    assert.equal(run("preview.room.rotation"), 2);
  }
});

test("R rotates room placement previews and dragging rooms without turning their contents", async () => {
  const { run, pointer } = await app();
  run(`restore({version:3,rooms:[],placements:[],belts:[]});
    setTool({type:"room",size:"2x1"});updatePreview({x:16,y:16});
    window.listeners.keydown({key:"r",target:{tagName:"BODY"},preventDefault(){}});
    globalThis.previewSize=dimensions(preview.room).join(",")`);
  assert.equal(run("preview.room.rotation"), 1);
  assert.equal(run("previewSize"), "16,32");
  assert.match(run('document.getElementById("status").textContent'), /Room rotation: 90°/);
  pointer("pointerdown", 16, 16);
  assert.equal(run("rooms[0].rotation"), 1);
  assert.equal(run("dimensions(rooms[0]).join(',')"), "16,32");
  run(`belts=[{id:2,cells:[{x:20,y:20},{x:21,y:20}]}];
    setTool({type:"room",size:"1x1"});cursorPoint={x:20,y:20};updatePreview(cursorPoint);
    window.listeners.keydown({key:"r",target:{tagName:"BODY"},preventDefault(){}})`);
  assert.equal(run("preview.room.rotation"), 1);
  assert.equal(run("beltDirection(belts[0].cells,0)"), 0);

  run(`restore({version:3,rooms:[{id:1,size:"1x1",x:32,y:32},{id:2,size:"1x1",x:48,y:32}],
    placements:[{id:3,slug:"assembler",x:34,y:34,rotation:0},
      {id:4,slug:"research",x:40,y:40,rotation:0},{id:5,slug:"computational-research",x:40,y:43,rotation:0}],
    belts:[{id:6,tier:2,cells:[{x:39,y:36},{x:39,y:37},{x:40,y:37,direction:0}]}]});
    globalThis.beforeRotation=JSON.stringify(serialize());
    globalThis.beltDirections=belts[0].cells.map((_,i)=>beltDirection(belts[0].cells,i));
    setTool({type:"select"})`);
  pointer("pointerdown", 33, 33);
  pointer("pointermove", 33, 33);
  run('window.listeners.keydown({key:"r",target:{tagName:"BODY"},preventDefault(){}})');
  assert.equal(run("drag.rotation"), 1);
  assert.equal(run("drag.plan.problem"), null);
  assert.equal(run("JSON.stringify(serialize())"), run("beforeRotation"));
  pointer("pointerup", 33, 33);
  assert.equal(run("rooms[0].rotation"), 1);
  assert.deepEqual(JSON.parse(run('JSON.stringify(placements.map(p=>[p.slug,p.x,p.y,p.rotation]))')), [
    ["assembler",41,34,0], ["research",37,40,1], ["computational-research",34,40,1]
  ]);
  assert.equal(run("JSON.stringify(belts[0].cells.map((_,i)=>beltDirection(belts[0].cells,i)))"),
    run("JSON.stringify(beltDirections)"));
  assert.equal(run("belts[0].tier"), 2);
  assert.equal(run('document.getElementById("status").textContent'), "Room rotated");
});

test("R rotates a moved Control Center until its entrance faces the connected station", async () => {
  const { run, pointer } = await app();
  run(`restore({version:3,rooms:[{id:1,size:"1x1",x:32,y:32},
    {id:2,size:"control-center",x:32,y:48,rotation:0}],placements:[],belts:[]})`);
  pointer("pointerdown", 33, 49);
  pointer("pointermove", 49, 33);
  run(`const pressR=()=>window.listeners.keydown({
    key:"r",target:{tagName:"BODY"},preventDefault(){}
  }); pressR();globalThis.firstTurn=drag.plan.problem;
     pressR();globalThis.secondTurn=drag.plan.problem;
     pressR();globalThis.thirdTurn=drag.plan.problem`);
  assert.match(run("firstTurn"), /disconnect/);
  assert.match(run("secondTurn"), /disconnect/);
  assert.equal(run("thirdTurn"), null);
  pointer("pointerup", 49, 33);
  assert.equal(run("rooms[1].x"), 48);
  assert.equal(run("rooms[1].y"), 32);
  assert.equal(run("rooms[1].rotation"), 3);
  assert.equal(run("roomsConnect(rooms[0],rooms[1])"), true);
  assert.equal(run("allRoomsConnected(rooms)"), true);
  assert.match(run('document.getElementById("status").textContent'), /Room rotated/);
});

test("dragging a rotated dock cycles through all four orientations, including zero", async () => {
  const { run, pointer } = await app();
  for (const rotation of [1, 2, 3]) {
    run(`restore({version:3,rooms:[{id:1,size:"dock",x:48,y:32,rotation:${rotation}}],
      placements:[],belts:[]})`);
    pointer("pointerdown", 50, 34);
    for (let turn = 1; turn <= 8; turn++) {
      run('window.listeners.keydown({key:"r",target:{tagName:"BODY"},preventDefault(){}})');
      assert.equal(run("drag.rotation"), (rotation + turn) % 4);
      assert.equal(run("drag.plan.room.rotation"), (rotation + turn) % 4);
    }
    pointer("pointerup", 50, 34);
    assert.equal(run("rooms[0].rotation"), rotation);
  }
});

test("room rotation cannot disconnect rooms or invalidate machines", async () => {
  const { run } = await app();
  run('restore({version:2,rooms:[{id:1,size:"1x1",x:48,y:32},{id:2,size:"dock",x:48,y:48}],placements:[]}); selected={type:"room",id:2}; rotateSelected()');
  assert.equal(run("rooms[1].rotation"), 0);
  assert.match(run('document.getElementById("status").textContent'), /Cannot rotate room/);
  run('restore({version:2,rooms:[{id:1,size:"2x1",x:48,y:32}],placements:[{id:2,slug:"assembler",x:70,y:34,rotation:0}]}); selected={type:"room",id:1}; rotateSelected()');
  assert.equal(run("rooms[0].rotation"), 1);
  assert.equal(run("placements[0].rotation"), 0);
  assert.equal(run("canPlace(getMachine(placements[0].slug),placements[0].x,placements[0].y,placements[0].rotation,placements[0].id)"), true);
});

test("dragging a room moves its contents and keeps the preview non-destructive", async () => {
  const { run, pointer } = await app();
  run(`restore({version:3,rooms:[{id:1,size:"1x1",x:32,y:32,name:"Fuel"}],
    placements:[{id:2,slug:"refinery",x:34,y:34,rotation:0,recipe:"Hydrogen Fuel Fuel",disabledPorts:["1,0,north"]}],
    belts:[{id:3,tier:2,cells:[{x:38,y:36},{x:39,y:36,direction:1},{x:39,y:37}]},
      {id:4,kind:"underground",tier:3,cells:[{x:42,y:36},{x:42,y:41}]}]});
    globalThis.beforeMove = JSON.stringify(serialize());
    globalThis.nodes = node => [node,...node.children.flatMap(nodes)];`);
  pointer("pointerdown", 45, 45);
  assert.equal(run("selected.type"), "room");
  pointer("pointerup", 45, 45);
  pointer("pointerdown", 45, 45);
  pointer("pointermove", 61, 45);
  assert.equal(run("JSON.stringify(serialize())"), run("beforeMove"));
  assert.equal(run("drag.plan.room.x"), 48);
  assert.ok(run('nodes(symbols).some(n=>n.attributes["data-symbol"]==="room-move-belts")'));
  pointer("pointerup", 61, 45);
  assert.equal(run("selected.id"), 1);
  assert.equal(run("rooms[0].x"), 48);
  assert.equal(run("rooms[0].name"), "Fuel");
  assert.equal(run("placements[0].x"), 50);
  assert.equal(run("placements[0].recipe"), "Hydrogen Fuel Fuel");
  assert.equal(run('placements[0].disabledPorts[0]'), "1,0,north");
  assert.equal(run("belts[0].cells[0].x"), 54);
  assert.equal(run("belts[0].cells[1].direction"), 1);
  assert.equal(run("belts[0].tier"), 2);
  assert.equal(run("belts[1].cells[0].x"), 58);
  assert.equal(run("belts[1].cells[1].y"), 41);
  assert.equal(run("belts[1].tier"), 3);
  run("globalThis.savedMove=JSON.stringify(serialize());restore(JSON.parse(savedMove))");
  assert.equal(run("JSON.stringify(serialize())"), run("savedMove"));
});

test("moving a room splits crossing surface belts and preserves each tile's direction", async () => {
  const { run, pointer } = await app();
  run(`restore({version:3,rooms:[{id:1,size:"1x1",x:32,y:32},{id:2,size:"1x1",x:48,y:32}],
    placements:[],belts:[{id:3,tier:3,cells:[
      {x:46,y:37},{x:47,y:37},{x:47,y:38},{x:48,y:38},{x:49,y:38},
      {x:49,y:39},{x:48,y:39},{x:47,y:39},{x:46,y:39}]}]});
    globalThis.directions = belts[0].cells.map((_,i)=>beltDirection(belts[0].cells,i));`);
  pointer("pointerdown", 34, 34);
  pointer("pointermove", 50, 50);
  assert.match(run('document.getElementById("status").textContent'), /1 crossing belt will split/);
  pointer("pointerup", 50, 50);
  assert.equal(run("rooms[0].x"), 48);
  assert.equal(run("rooms[0].y"), 48);
  assert.equal(run("belts.length"), 3);
  assert.equal(run("new Set(belts.map(b=>b.id)).size"), 3);
  assert.equal(run("belts.every(b=>b.tier===3)"), true);
  assert.equal(run("belts[0].cells[2].direction"), 0);
  assert.equal(run("JSON.stringify(belts.flatMap(b=>b.cells.map((_,i)=>beltDirection(b.cells,i))))"),
    run("JSON.stringify(directions)"));
  assert.equal(run("belts[0].cells[0].x"), 62);
  assert.equal(run("belts[1].cells[0].x"), 48);
  assert.equal(run("belts[2].cells[0].x"), 63);
  assert.match(run('document.getElementById("status").textContent'), /split at the boundary/);
  run("globalThis.savedSplit=JSON.stringify(serialize());restore(JSON.parse(savedSplit))");
  assert.equal(run("JSON.stringify(serialize())"), run("savedSplit"));
});

test("room moves cancel without changing the layout when connections or contents prevent them", async () => {
  const { run, pointer } = await app();
  for (const [contents, reason] of [
    ['placements:[{id:3,slug:"container",x:47,y:38,rotation:0}],belts:[]', /machine crosses/],
    ['placements:[],belts:[{id:3,kind:"underground",cells:[{x:46,y:39},{x:50,y:39}]}]', /underground belt crosses/]
  ]) {
    run(`restore({version:3,rooms:[{id:1,size:"1x1",x:32,y:32},{id:2,size:"1x1",x:48,y:32}],${contents}});
      globalThis.beforeBlocked=JSON.stringify(serialize())`);
    pointer("pointerdown", 34, 34);
    pointer("pointermove", 50, 50);
    pointer("pointerup", 50, 50);
    assert.equal(run("JSON.stringify(serialize())"), run("beforeBlocked"));
    assert.match(run('document.getElementById("status").textContent'), reason);
  }
  run(`restore({version:3,rooms:[{id:1,size:"1x1",x:32,y:32},{id:2,size:"1x1",x:48,y:32},
    {id:3,size:"1x1",x:64,y:32}],placements:[],belts:[]});
    globalThis.beforeBlocked=JSON.stringify(serialize())`);
  pointer("pointerdown", 50, 34);
  pointer("pointermove", 34, 18);
  pointer("pointerup", 34, 18);
  assert.equal(run("JSON.stringify(serialize())"), run("beforeBlocked"));
  assert.match(run('document.getElementById("status").textContent'), /disconnect/);
  pointer("pointerdown", 34, 34);
  pointer("pointermove", 34, 50);
  run('window.listeners.keydown({key:"Escape",target:{tagName:"BODY"}})');
  assert.equal(run("drag"), null);
  assert.equal(run("JSON.stringify(serialize())"), run("beforeBlocked"));
});

test("dock and control center are unbuildable in every orientation but still connect", async () => {
  const { run } = await app();
  assert.equal(run("allRoomsConnected(rooms)"), true);
  assert.equal(run('roomTypes.dock.body_width_tiles'), 11);
  for (const size of ["dock", "control-center"]) {
    for (let rotation = 0; rotation < 4; rotation++) {
      run(`restore({version:3,rooms:[{id:1,size:"${size}",x:48,y:32,rotation:${rotation}}],placements:[],belts:[]})`);
      assert.equal(run(`Array.from({length:256},(_,i)=>
        tileIsUsable(48+i%16,32+Math.floor(i/16))).some(Boolean)`), false);
      assert.equal(run('canPlace(getMachine("container"),54,38)'), false);
      assert.match(run("beltProblem([{x:55,y:39}])"), /usable/);
    }
    assert.throws(() => run(`restore({version:3,
      rooms:[{id:1,size:"${size}",x:48,y:32}],placements:[],
      belts:[{id:2,cells:[{x:55,y:32}]}]})`), /Invalid belt/);
    assert.throws(() => run(`restore({version:3,
      rooms:[{id:1,size:"${size}",x:48,y:32}],
      placements:[{id:2,slug:"container",x:54,y:38,rotation:0}],belts:[]})`), /Invalid machine placement/);
  }
});

test("elevators allow building only on the six outermost opening tiles of each side", async () => {
  const { run } = await app();
  for (let rotation = 0; rotation < 4; rotation++) {
    run(`restore({version:3,rooms:[{id:1,size:"elevator",x:32,y:32,rotation:${rotation}}],
      placements:[],belts:[]})`);
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
      const usable = ((x === 0 || x === 15) && y >= 5 && y <= 10) ||
        ((y === 0 || y === 15) && x >= 5 && x <= 10);
      assert.equal(run(`tileIsUsable(${32 + x},${32 + y})`), usable);
    }
    assert.equal(run('canPlace(getMachine("splitter-mk-1"),37,32)'), true);
    assert.equal(run('canPlace(getMachine("container"),37,32)'), false);
    assert.equal(run("beltProblem([{x:37,y:32},{x:38,y:32}])"), null);
    assert.match(run("beltProblem([{x:37,y:32},{x:37,y:33}])"), /usable/);
    assert.equal(run('canAddRoom({size:"1x1",x:48,y:32,rotation:0})'), true);
  }
});

test("Main starts at zero and levels extend above and below with inherited elevator shafts", async () => {
  const { run } = await app();
  assert.equal(run("activeLevelId"), 0);
  assert.equal(run('document.getElementById("level-select").children[0].textContent'), "Main");
  run(`restore({version:3,rooms:[{id:1,size:"elevator",x:48,y:32,rotation:1,name:"Central"}],
    placements:[],belts:[]});
    document.getElementById("level-add-below").listeners.click();
    document.getElementById("level-add-below").listeners.click();
    document.getElementById("level-add").listeners.click();
    document.getElementById("level-add").listeners.click()`);
  assert.equal(run("activeLevelId"), 2);
  assert.deepEqual(JSON.parse(run("JSON.stringify(projectLevels().map(level=>[level.id,level.name]))")),
    [[-2, "Level -2"], [-1, "Level -1"], [0, "Main"], [1, "Level 1"], [2, "Level 2"]]);
  assert.equal(run("projectLevels().every(level=>level.rooms.length===1&&level.rooms[0].rotation===1&&level.rooms[0].name==='Central')"), true);
  assert.equal(run("new Set(projectLevels().flatMap(level=>level.rooms.map(room=>room.id))).size"), 5);
  run(`switchLevel(-1);globalThis.signedProject=JSON.stringify(serialize());
    globalThis.signedHash=projectHash();
    globalThis.unordered=serialize();unordered.levels.reverse();restore(unordered)`);
  assert.equal(run("JSON.stringify(serialize())"), run("signedProject"));
  run(`setIsometric(true)`);
  assert.deepEqual(JSON.parse(run(`JSON.stringify(isoView.children.filter(node=>node.tagName==="g").map(node=>node.attributes["data-level"]))`)),
    ["-2", "-1", "0", "1", "2"]);
  run(`setIsometric(false);document.getElementById("clear").listeners.click()`);
  assert.equal(run("activeLevelId"), 0);
  assert.equal(run("levels.length"), 1);
  assert.equal(run("levels[0].name"), "Main");
  assert.equal(run("serialize().version"), 3);
  run(`location.hash="#layout="+signedHash;restoreHash()`);
  assert.equal(run("JSON.stringify(serialize())"), run("signedProject"));
  run("switchLevel(0);globalThis.mainSelected=JSON.stringify(serialize());restore(serialize())");
  assert.equal(run("JSON.stringify(serialize())"), run("mainSelected"));
});

test("level controls isolate editing, cancel drafts, and preserve every level through saves and share links", async () => {
  const { run, pointer } = await app();
  run(`restore({version:3,rooms:[{id:1,size:"1x1",x:32,y:32}],
    placements:[{id:2,slug:"refinery",x:34,y:34,rotation:0}],
    belts:[{id:3,tier:2,cells:[{x:40,y:40}]}]});
    document.getElementById("level-add").listeners.click()`);
  assert.equal(run("activeLevelId"), 1);
  assert.equal(run("rooms.length+placements.length+belts.length"), 0);
  run('setTool({type:"room",size:"1x1"})');
  pointer("pointerdown", 32, 32);
  run('setTool({type:"machine",slug:"container"})');
  pointer("pointerdown", 34, 34);
  run('setTool({type:"belt"})');
  pointer("pointerdown", 40, 40);
  pointer("pointerup", 40, 40);
  assert.notEqual(run("beltDraft"), null);
  run('document.getElementById("level-select").listeners.change({target:{value:"0"}})');
  assert.equal(run("beltDraft"), null);
  assert.equal(run("selected"), null);
  assert.equal(run("placements[0].slug"), "refinery");
  assert.equal(run("belts[0].tier"), 2);
  run(`globalThis.savedProject=JSON.stringify(serialize());
    globalThis.sharedProject=projectHash();
    document.getElementById("clear").listeners.click()`);
  assert.equal(run("levels.length"), 1);
  run("restore(JSON.parse(savedProject))");
  assert.equal(run("JSON.stringify(serialize())"), run("savedProject"));
  run('switchLevel(1)');
  assert.equal(run("placements[0].slug"), "container");
  assert.equal(run("belts.length"), 0);
  run('location.hash="#layout="+sharedProject;restoreHash()');
  assert.equal(run("JSON.stringify(serialize())"), run("savedProject"));
  assert.equal(run('document.getElementById("level-select").children.length'), 2);
});

test("elevator shafts are placed on existing levels and copied into newly added levels atomically", async () => {
  const { run, pointer } = await app();
  run(`restore({version:3,rooms:[{id:1,size:"1x1",x:32,y:32}],placements:[],belts:[]});
    addLevel();switchLevel(0);setTool({type:"room",size:"elevator"})`);
  pointer("pointerdown", 48, 32);
  assert.equal(run("projectLevels().every(level=>level.rooms.some(room=>isElevator(room)&&room.x===48&&room.y===32))"), true);
  run("addLevel()");
  assert.equal(run("rooms.length"), 1);
  assert.equal(run("rooms[0].size"), "elevator");
  assert.equal(run("new Set(projectLevels().flatMap(level=>level.rooms.map(room=>room.id))).size"),
    run("projectLevels().reduce((sum,level)=>sum+level.rooms.length,0)"));
  run("selected={type:'room',id:rooms[0].id};rotateSelected()");
  assert.equal(run("projectLevels().every(level=>level.rooms.filter(isElevator).every(room=>room.rotation===1))"), true);
  run(`switchLevel(1);placeRoom({size:"1x1",x:32,y:32,rotation:0});
    placeRoom({size:"1x1",x:32,y:48,rotation:0});
    switchLevel(0);setTool({type:"room",size:"elevator"});
    globalThis.beforeBlockedShaft=JSON.stringify(serialize())`);
  pointer("pointerdown", 32, 48);
  assert.match(run('document.getElementById("status").textContent'), /Level 1/);
  assert.equal(run("JSON.stringify(serialize())"), run("beforeBlockedShaft"));
});

test("the Elevator tool replaces an empty Station 1×1 without breaking its room connections", async () => {
  const { run, pointer } = await app();
  run(`rooms[0].name = "Central hub";
    setTool({type:"room",size:"elevator"});
    globalThis.beforeReplacement = JSON.stringify(serialize())`);
  pointer("pointermove", 55, 39);
  assert.match(run("statusEl.textContent"), /Click to replace the empty Station 1×1/);
  assert.equal(run("JSON.stringify(serialize())"), run("beforeReplacement"));
  pointer("pointerdown", 55, 39);
  assert.deepEqual(JSON.parse(run("JSON.stringify(rooms[0])")),
    { id: 1, size: "elevator", x: 48, y: 32, rotation: 0, name: "Central hub" });
  assert.equal(run("rooms.length"), 3);
  assert.equal(run("rooms.slice(1).every(room=>roomsConnect(rooms[0],room))"), true);
  assert.equal(run("tileIsUsable(55,39)"), false);
  assert.match(run("statusEl.textContent"), /replaced/);
});

test("an elevator replacement is atomic across levels and blocks machines and crossing belts", async () => {
  const { run, pointer } = await app();
  run(`restore({version:4,activeLevel:1,levels:[
    {id:1,name:"Level 1",rooms:[{id:1,size:"1x1",x:48,y:32,name:"Lower"}],
      placements:[{id:2,slug:"container",x:53,y:38,rotation:0}],belts:[]},
    {id:2,name:"Level 2",rooms:[{id:3,size:"1x1",x:48,y:32,name:"Upper"},{id:4,size:"1x1",x:32,y:32}],
      placements:[],belts:[{id:5,cells:[{x:47,y:39},{x:48,y:39}]}]},
    {id:3,name:"Level 3",rooms:[],placements:[],belts:[]}
  ]})`);
  for (const [level, removeType, removeId] of [[1, "machine", 2], [2, "belt", 5]]) {
    run(`setTool({type:"room",size:"elevator"})`);
    const before = run("JSON.stringify(serialize())");
    pointer("pointerdown", 55, 39);
    assert.match(run("statusEl.textContent"), new RegExp(`Level ${level} is not empty`));
    assert.equal(run("JSON.stringify(serialize())"), before);
    run(`switchLevel(${level});selected={type:"${removeType}",id:${removeId}};deleteSelected();switchLevel(1)`);
  }
  run(`setTool({type:"room",size:"elevator"});rotateSelected()`);
  pointer("pointerdown", 55, 39);
  const shafts = JSON.parse(run("JSON.stringify(projectLevels().map(level=>level.rooms.find(isElevator)))"));
  assert.deepEqual(shafts, [
    { id: 1, size: "elevator", x: 48, y: 32, rotation: 1, name: "Lower" },
    { id: 3, size: "elevator", x: 48, y: 32, rotation: 1, name: "Upper" },
    { id: 6, size: "elevator", x: 48, y: 32, rotation: 1 }
  ]);
  assert.equal(run("projectLevels()[1].rooms[1].id"), 4);
  const converted = run("JSON.stringify(serialize())");
  run("restore(serialize())");
  assert.equal(run("JSON.stringify(serialize())"), converted);
});

test("moving and deleting an elevator updates every level without dropping other-level contents", async () => {
  const { run, pointer } = await app();
  run(`restore({version:3,rooms:[{id:1,size:"1x1",x:32,y:32},
    {id:2,size:"elevator",x:48,y:32,rotation:0}],placements:[],
    belts:[{id:3,tier:2,cells:[{x:48,y:37},{x:48,y:38}]}]});
    addLevel();placeRoom({size:"1x1",x:32,y:32,rotation:0});
    belts.push({id:nextId++,cells:[{x:48,y:40}]});
    placeRoom({size:"1x1",x:32,y:48,rotation:0});
    switchLevel(0);globalThis.beforeMove=JSON.stringify(serialize());
    globalThis.blockedMove=roomMovePlan(rooms.find(isElevator),32,48)`);
  assert.match(run("blockedMove.problem"), /Level 1/);
  assert.equal(run("JSON.stringify(serialize())"), run("beforeMove"));
  run(`switchLevel(1);selected={type:"room",id:rooms.find(room=>room.x===32&&room.y===48).id};
    deleteSelected();switchLevel(0)`);
  pointer("pointerdown", 49, 33);
  pointer("pointermove", 33, 49);
  pointer("pointerup", 33, 49);
  assert.equal(run("projectLevels().every(level=>level.rooms.some(room=>isElevator(room)&&room.x===32&&room.y===48))"), true);
  assert.equal(run("belts[0].cells.map(cell=>cell.x+','+cell.y).join(';')"), "32,53;32,54");
  run(`belts=[];selected={type:"room",id:rooms.find(isElevator).id};
    globalThis.beforeDelete=JSON.stringify(serialize());deleteSelected()`);
  assert.match(run('document.getElementById("status").textContent'), /Level 1/);
  assert.equal(run("JSON.stringify(serialize())"), run("beforeDelete"));
  run("switchLevel(1)");
  assert.equal(run("belts[0].cells[0].x+','+belts[0].cells[0].y"), "32,56");
  run("belts=[];switchLevel(0);selected={type:'room',id:rooms.find(isElevator).id};deleteSelected()");
  assert.equal(run("projectLevels().some(level=>level.rooms.some(isElevator))"), false);
});

test("room connectivity can pass through another level but cannot be broken by deletion", async () => {
  const { run } = await app();
  run(`restore({version:3,rooms:[{id:1,size:"elevator",x:16,y:32},
    {id:2,size:"1x1",x:32,y:32},{id:3,size:"elevator",x:48,y:32}],placements:[],belts:[]});
    addLevel();globalThis.connectedProject=JSON.stringify(serialize())`);
  assert.equal(run("rooms.length"), 2);
  assert.equal(run("roomsConnect(rooms[0],rooms[1])"), false);
  assert.equal(run("allRoomsConnected(rooms)"), true);
  run("restore(JSON.parse(connectedProject));switchLevel(0);selected={type:'room',id:2};deleteSelected()");
  assert.match(run('document.getElementById("status").textContent'), /Cannot remove/);
  assert.equal(run("rooms.length"), 3);
});

test("invalid multilevel imports preserve the project and enforce aligned shafts and unique IDs", async () => {
  const { run } = await app();
  run(`restore({version:3,rooms:[{id:1,size:"elevator",x:32,y:32}],placements:[],belts:[]});
    addLevel();globalThis.validProject=JSON.stringify(serialize())`);
  for (const mutation of [
    "bad.levels=[]",
    "bad.levels[1].id=bad.levels[0].id",
    "bad.levels[1].id=-1.5",
    "bad.levels[1].id=Number.MIN_SAFE_INTEGER-1",
    "bad.activeLevel=99",
    "bad.levels[1].rooms=[]",
    "bad.levels[1].rooms[0].x+=16",
    "bad.levels[1].rooms[0].id=bad.levels[0].rooms[0].id",
    "bad.levels[1].placements=[{id:10,slug:'container',x:34,y:34,rotation:0}]",
    "bad.levels[1].belts=[{id:10,cells:[{x:34,y:34}]}]"
  ]) {
    run(`globalThis.bad=JSON.parse(validProject);${mutation}`);
    assert.throws(() => run("restore(bad)"));
    assert.equal(run("JSON.stringify(serialize())"), run("validProject"));
  }
});

test("the docked ship stays inside the dock and rotates with it", async () => {
  const { run } = await app();
  run("globalThis.nodes=node=>[node,...node.children.flatMap(nodes)]");
  for (let rotation = 0; rotation < 4; rotation++) {
    run(`restore({version:3,rooms:[{id:1,size:"dock",x:48,y:32,rotation:${rotation}}],
      placements:[],belts:[]});selected={type:"room",id:1};
      globalThis.beforeDrawing=JSON.stringify(serialize());draw()`);
    const ship = run('nodes(symbols).find(n=>n.attributes["data-symbol"]==="ship")');
    assert.equal(ship.tagName, "svg");
    const [x, y, width, height] = ["x", "y", "width", "height"].map(key => Number(ship.attributes[key]));
    assert.ok(x >= 0 && y >= 0 && width > 0 && height > 0 && x + width <= 16 && y + height <= 16);
    assert.match(run('symbols.children.find(n=>nodes(n).some(child=>child.attributes["data-symbol"]==="ship")).attributes.transform'),
      new RegExp(`rotate\\(${rotation * 90}\\)`));
    assert.equal(run("JSON.stringify(serialize())"), run("beforeDrawing"));
  }
});

test("control center draws a circular body and entrance in each room orientation", async () => {
  const { run } = await app();
  run(`globalThis.nodes=node=>[node,...node.children.flatMap(nodes)];
    globalThis.arcs=[];ctx.arc=(...args)=>arcs.push(args)`);
  for (let rotation = 0; rotation < 4; rotation++) {
    run(`restore({version:3,rooms:[{id:1,size:"control-center",x:48,y:32,rotation:${rotation}}],
      placements:[],belts:[]});globalThis.beforeDrawing=JSON.stringify(serialize());arcs=[];draw()`);
    assert.equal(run("arcs.some(([, , , start, end])=>end-start>Math.PI)"), true);
    assert.equal(run('nodes(symbols).filter(n=>n.attributes["data-symbol"]==="control-center").length'), 1);
    assert.equal(run('nodes(symbols).filter(n=>n.attributes["data-symbol"]==="control-entrance").length'), 1);
    assert.match(run('symbols.children.find(n=>nodes(n).some(child=>child.attributes["data-symbol"]==="control-center")).attributes.transform'),
      new RegExp(`rotate\\(${rotation * 90}\\)`));
    assert.equal(run("JSON.stringify(serialize())"), run("beforeDrawing"));
  }
});

test("selected machines toggle on click but remain draggable", async () => {
  const { run, pointer } = await app();
  run('restore({version:2,rooms:[{id:1,size:"1x1",x:48,y:32}],placements:[{id:2,slug:"assembler",x:50,y:34,rotation:0}]})');
  pointer("pointerdown", 52, 36);
  pointer("pointerup", 52, 36);
  assert.equal(run("selected.id"), 2);
  run("rotateSelected()");
  assert.equal(run("placements[0].rotation"), 1);
  pointer("pointerdown", 52, 36);
  pointer("pointerup", 52, 36);
  assert.equal(run("selected"), null);
  pointer("pointerdown", 52, 36);
  pointer("pointerup", 52, 36);
  pointer("pointerdown", 52, 36);
  pointer("pointermove", 53, 37);
  pointer("pointerup", 53, 37);
  assert.equal(run("selected.id"), 2);
  assert.equal(run("placements[0].x"), 51);
  assert.equal(run("placements[0].y"), 35);
  pointer("pointerdown", 60, 44);
  pointer("pointerup", 60, 44);
  assert.equal(run("selected.type"), "room");
  pointer("pointerdown", 60, 44);
  pointer("pointerup", 60, 44);
  assert.equal(run("selected"), null);
});

test("recipes are per-machine, machine-compatible, clearable, and persistent", async () => {
  const { run } = await app();
  run(`restore({version:2,rooms:[{id:1,size:"1x1",x:48,y:32}],placements:[
    {id:2,slug:"assembler",x:50,y:34,rotation:0},
    {id:3,slug:"refinery",x:58,y:34,rotation:0},
    {id:4,slug:"assembler",x:50,y:41,rotation:0}
  ]}); selected={type:"machine",id:2}; updateDetails()`);
  assert.equal(run('document.getElementById("recipe-control").hidden'), false);
  assert.equal(run('document.getElementById("recipe-select").children.length'),
    run('recipes.filter(r=>r.machine==="assembler").length + 1'));
  run('document.getElementById("recipe-select").listeners.change({target:{value:"Hull Plate Titanium Crafting"}})');
  assert.equal(run("placements[0].recipe"), "Hull Plate Titanium Crafting");
  assert.equal(run("placements[2].recipe"), undefined);
  assert.equal(run('document.getElementById("recipe-list").children.length'), 1);
  run('assignRecipe("Cobalt Plates Ore Refining")');
  assert.equal(run("placements[0].recipe"), "Hull Plate Titanium Crafting");
  assert.match(run('document.getElementById("status").textContent'), /does not match/);
  run('selected={type:"machine",id:3}; updateDetails(); assignRecipe("Cobalt Plates Ore Refining")');
  assert.equal(run("placements[1].recipe"), "Cobalt Plates Ore Refining");
  assert.equal(run('document.getElementById("recipe-select").children.length'),
    run('recipes.filter(r=>r.machine==="refinery").length + 1'));
  run('globalThis.savedProject=JSON.stringify(serialize()); assignRecipe(""); restore(JSON.parse(savedProject))');
  assert.equal(run("placements[0].recipe"), "Hull Plate Titanium Crafting");
  assert.equal(run("placements[1].recipe"), "Cobalt Plates Ore Refining");
  run('selected={type:"machine",id:2}; assignRecipe("")');
  assert.equal(run("placements[0].recipe"), undefined);
  run('selected={type:"room",id:1}; updateDetails()');
  assert.equal(run('document.getElementById("recipe-control").hidden'), true);
});

test("belts interpolate gaps and corners, retrace, and preserve drawing direction", async () => {
  const { run, pointer } = await app();
  run('restore({version:2,rooms:[{id:1,size:"1x1",x:48,y:32}],placements:[]}); toggleTool({type:"belt"})');
  pointer("pointerdown", 50, 34);
  pointer("pointermove", 54, 36);
  assert.equal(run('beltDraft.cells.map(c=>`${c.x},${c.y}`).join(";")'),
    "50,34;51,34;52,34;53,34;54,34;54,35;54,36");
  pointer("pointermove", 54, 35);
  assert.equal(run("beltDraft.cells.length"), 6);
  pointer("pointerup", 54, 35);
  assert.equal(run("belts.length"), 1);
  assert.equal(run("selected.type"), "belt");
  assert.equal(run("belts[0].cells[0].x"), 50);
  assert.equal(run("belts[0].cells.at(-1).y"), 35);
  run('setTool({type:"select"})');
  pointer("pointerdown", 52, 34);
  assert.equal(run("selected.type"), "belt");
  pointer("pointerdown", 52, 34);
  assert.equal(run("selected"), null);
  pointer("pointerdown", 52, 34);
  run('document.getElementById("delete").listeners.click()');
  assert.equal(run("belts.length"), 0);
});

test("belts reject walls, space, machines, crossings, and gaps", async () => {
  const { run, pointer } = await app();
  run('restore({version:2,rooms:[{id:1,size:"1x1",x:48,y:32}],placements:[{id:2,slug:"assembler",x:52,y:38,rotation:0}]})');
  assert.match(run("beltProblem([{x:48,y:33}])"), /usable/);
  assert.match(run("beltProblem([{x:47,y:35}])"), /usable/);
  assert.match(run("beltProblem([{x:52,y:38}])"), /machines/);
  assert.match(run("beltProblem([{x:50,y:34},{x:51,y:35}])"), /orthogonally/);
  assert.match(run("beltProblem([{x:50,y:34},{x:51,y:34},{x:50,y:34}])"), /overlap/);
  assert.equal(run("beltProblem([{x:53,y:32},{x:53,y:33}])"), null);
  run('setTool({type:"belt"})');
  pointer("pointerdown", 50, 34);
  pointer("pointerup", 50, 34);
  assert.equal(run("belts.length"), 0);
  assert.equal(run("beltDraft.clickMode"), true);
  run('setTool({type:"belt"})');
  pointer("pointerdown", 50, 34);
  pointer("pointerup", 54, 34);
  assert.equal(run("belts.length"), 1);
  pointer("pointerdown", 52, 33);
  pointer("pointerup", 52, 36);
  assert.equal(run("belts.length"), 1);
  assert.match(run('document.getElementById("status").textContent'), /overlap or cross/);
  pointer("pointerdown", 50, 36);
  pointer("pointerup", 54, 40);
  assert.equal(run("belts.length"), 1);
  assert.match(run('document.getElementById("status").textContent'), /machines/);
});

test("quick clicks start and finish a belt without holding a button", async () => {
  const { run, pointer } = await app();
  run('restore({version:2,rooms:[{id:1,size:"1x1",x:48,y:32}],placements:[]}); setTool({type:"belt"})');
  pointer("pointerdown", 50, 34);
  pointer("pointerup", 50, 34);
  assert.equal(run("beltDraft.clickMode"), true);
  pointer("lostpointercapture", 50, 34);
  assert.equal(run("beltDraft.clickMode"), true);
  pointer("pointermove", 54, 36);
  assert.equal(run("belts.length"), 0);
  assert.equal(run("beltDraft.cells.length"), 7);
  pointer("pointerdown", 54, 36);
  pointer("pointerup", 54, 36);
  assert.equal(run("belts.length"), 1);
  assert.equal(run("belts[0].cells.length"), 7);
  assert.equal(run("beltDraft"), null);
});

test("single-tile belts can be placed, turned, saved, and restored", async () => {
  const { run, pointer } = await app();
  run('restore({version:2,rooms:[{id:1,size:"1x1",x:48,y:32}],placements:[]}); setTool({type:"belt"})');
  pointer("pointermove", 50, 34);
  run("rotateSelected()");
  pointer("pointerdown", 50, 34);
  pointer("pointerup", 50, 34);
  assert.equal(run("belts.length"), 0);
  pointer("pointerdown", 50, 34);
  pointer("pointerup", 50, 34);
  assert.equal(run("belts.length"), 1);
  assert.equal(run("belts[0].cells.length"), 1);
  assert.equal(run("belts[0].cells[0].direction"), 1);
  run("rotateSelected(); restore(serialize())");
  assert.equal(run("belts[0].cells[0].direction"), 2);
  run('globalThis.savedProject=JSON.stringify(serialize());document.getElementById("clear").listeners.click();restore(JSON.parse(savedProject))');
  assert.equal(run("belts[0].cells.length"), 1);
  assert.equal(run("belts[0].cells[0].direction"), 2);
});

test("new sessions load dock above station above control center, while shared layouts override it", async () => {
  const starter = await app();
  assert.equal(starter.run("rooms.length"), 3);
  assert.equal(starter.run("placements.length"), 0);
  assert.equal(starter.run("belts.length"), 0);
  assert.equal(starter.run("rooms.slice().sort((a,b)=>a.y-b.y).map(r=>r.size).join(',')"), "dock,1x1,control-center");
  assert.equal(starter.run("rooms.every(r=>r.x===48)"), true);
  assert.equal(starter.run("roomsConnect(rooms[0], rooms[1])"), true);
  assert.equal(starter.run("roomsConnect(rooms[0], rooms[2])"), true);
  assert.equal(starter.run("allRoomsConnected(rooms)"), true);
  starter.run('document.getElementById("clear").listeners.click()');
  assert.equal(starter.run("rooms.length"), 0);
  const empty = { version: 3, rooms: [], placements: [], belts: [] };
  const shared = await app(`#layout=${Buffer.from(JSON.stringify(empty)).toString("base64url")}`);
  assert.equal(shared.run("rooms.length"), 0);
  assert.equal(shared.run('document.getElementById("status").textContent'), "Shared layout loaded");
});

test("click-mode routes reject crossings and cancel cleanly", async () => {
  const { run, pointer } = await app();
  run(`restore({version:3,rooms:[{id:1,size:"1x1",x:48,y:32}],placements:[],
    belts:[{id:2,cells:[{x:52,y:34},{x:52,y:35}]}]}); setTool({type:"belt"})`);
  pointer("pointerdown", 50, 34);
  pointer("pointerup", 50, 34);
  pointer("pointermove", 54, 34);
  pointer("pointerdown", 54, 34);
  pointer("pointerup", 54, 34);
  assert.equal(run("belts.length"), 1);
  assert.match(run('document.getElementById("status").textContent'), /overlap or cross/);
  pointer("pointerdown", 50, 36);
  pointer("pointerup", 50, 36);
  run('window.listeners.keydown({key:"Escape"})');
  assert.equal(run("beltDraft"), null);
  assert.equal(run("belts.length"), 1);
});

test("R turns only the belt tile under the cursor and facings persist", async () => {
  const { run, pointer } = await app();
  run(`restore({version:3,rooms:[{id:1,size:"1x1",x:48,y:32}],placements:[],
    belts:[{id:2,cells:[{x:50,y:34},{x:51,y:34},{x:52,y:34}]}]})`);
  pointer("pointermove", 51, 34);
  run('window.listeners.keydown({key:"r",target:{tagName:"CANVAS"},preventDefault(){}})');
  assert.equal(run("belts[0].cells[0].direction"), undefined);
  assert.equal(run("belts[0].cells[1].direction"), 1);
  assert.equal(run("belts[0].cells[2].direction"), undefined);
  assert.equal(run("belts[0].cells.map((c,i)=>beltDirection(belts[0].cells,i)).join(',')"), "0,1,0");
  run("restore(serialize())");
  assert.equal(run("belts[0].cells[1].direction"), 1);
  run('globalThis.savedProject=JSON.stringify(serialize()); belts[0].cells[1].direction=2; restore(JSON.parse(savedProject))');
  assert.equal(run("belts[0].cells[1].direction"), 1);
  run("rotateSelected(); rotateSelected(); rotateSelected()");
  assert.equal(run("belts[0].cells[1].direction"), 0);
  pointer("pointerleave", 51, 34);
  run("rotateSelected()");
  assert.equal(run("belts[0].cells[1].direction"), 0);
  run('globalThis.bad=serialize();bad.belts[0].cells[1].direction=4');
  assert.throws(() => run("restore(bad)"), /direction/);
});

test("X removes a hovered belt tile, preserves facing, and splits the route", async () => {
  const { run, pointer } = await app();
  run(`restore({version:3,rooms:[{id:1,size:"1x1",x:48,y:32}],placements:[],
    belts:[{id:2,cells:[{x:50,y:36},{x:51,y:36},{x:51,y:37},{x:51,y:38}]},
      {id:3,cells:[{x:58,y:36}]}]});
    selected={type:"belt",id:2};updateDetails();
    globalThis.pressX=()=>window.listeners.keydown({key:"x",target:{tagName:"BODY"},preventDefault(){}})`);
  pointer("pointermove",51,37);
  run("pressX()");
  assert.equal(run("belts.length"), 3);
  assert.equal(run("belts[0].id"), 2);
  assert.equal(run('belts[0].cells.map(c=>`${c.x},${c.y}`).join(";")'), "50,36;51,36");
  assert.equal(run('beltDirection(belts[0].cells,1)'), 1);
  assert.equal(run("belts[1].id"), 4);
  assert.equal(run('belts[1].cells.map(c=>`${c.x},${c.y}`).join(";")'), "51,38");
  assert.equal(run('beltDirection(belts[1].cells,0)'), 1);
  assert.equal(run("belts[2].id"), 3);
  assert.equal(run("selected.id"), 2);
  assert.match(run('document.getElementById("selection-details").textContent'), /2 tiles/);
  assert.equal(run("canvas.title"), "");
  const saved = run("JSON.stringify(serialize())");
  run("restore(serialize())");
  assert.equal(run("JSON.stringify(serialize())"), saved);
  assert.equal(run('beltDirection(belts[1].cells,0)'), 1);
  run('selected={type:"belt",id:2};updateDetails()');
  pointer("pointermove",50,36);
  run("pressX()");
  assert.equal(run("belts[0].cells.length"), 1);
  assert.equal(run("beltDirection(belts[0].cells,0)"), 1);
  pointer("pointermove",51,36);
  run("pressX()");
  assert.equal(run("belts.length"), 2);
  assert.equal(run("selected"), null);
});

test("X respects editable fields, modifiers, active edits, and belt previews", async () => {
  const { run, pointer } = await app();
  run(`restore({version:3,rooms:[{id:1,size:"1x1",x:48,y:32}],placements:[],
    belts:[{id:2,cells:[{x:52,y:36},{x:53,y:36},{x:54,y:36}]}]});
    globalThis.prevented=0;
    globalThis.pressX=(target={tagName:"BODY"},extra={})=>
      window.listeners.keydown({key:"x",target,preventDefault(){prevented++},...extra})`);
  pointer("pointermove",53,36);
  for (const tag of ["INPUT","TEXTAREA","SELECT"]) run(`pressX({tagName:"${tag}"})`);
  run('pressX({tagName:"DIV",isContentEditable:true})');
  for (const key of ["ctrlKey", "metaKey", "altKey"]) run(`pressX({tagName:"BODY"},{${key}:true})`);
  assert.equal(run("belts[0].cells.length"), 3);
  assert.equal(run("prevented"), 0);
  run('setTool({type:"belt"})');
  pointer("pointerdown",50,34);
  pointer("pointermove",53,36);
  run("pressX()");
  assert.equal(run("belts[0].cells.length"), 3);
  assert.match(run("statusEl.textContent"), /Finish or cancel/);
  run('window.listeners.keydown({key:"Escape"});setTool({type:"belt"})');
  pointer("pointermove",53,36);
  run('pressX({tagName:"BODY"},{key:"X",shiftKey:true})');
  assert.equal(run("belts.length"), 2);
  assert.equal(run("preview"), null);
  assert.equal(run('beltFlow.has("53,36")'), false);
});

test("R turns draft tiles in drag and click modes without changing the route", async () => {
  const { run, pointer } = await app();
  for (const clickMode of [false, true]) {
    run('restore({version:2,rooms:[{id:1,size:"1x1",x:48,y:32}],placements:[]}); setTool({type:"belt"})');
    pointer("pointerdown", 50, 34);
    if (clickMode) pointer("pointerup", 50, 34);
    pointer("pointermove", 52, 34);
    run("rotateSelected()");
    assert.equal(run("beltDraft.cells[2].direction"), 1);
    assert.equal(run("beltDraft.cells[0].direction"), undefined);
    if (clickMode) pointer("pointerdown", 52, 34);
    pointer("pointerup", 52, 34);
    assert.equal(run("belts[0].cells[2].direction"), 1);
    assert.equal(run("belts[0].cells.length"), 3);
  }
});

test("belt drafts cancel on Escape, tool changes, pointer cancellation, and capture loss", async () => {
  const { run, pointer } = await app();
  run('restore({version:2,rooms:[{id:1,size:"1x1",x:48,y:32}],placements:[]})');
  for (const cancel of [
    () => run('window.listeners.keydown({key:"Escape"})'),
    () => run('setTool({type:"machine",slug:"assembler"})'),
    () => pointer("pointercancel", 52, 34),
    () => pointer("lostpointercapture", 52, 34)
  ]) {
    run('setTool({type:"belt"})');
    pointer("pointerdown", 50, 34);
    pointer("pointermove", 52, 34);
    cancel();
    assert.equal(run("beltDraft"), null);
    assert.equal(run("belts.length"), 0);
    pointer("pointerup", 52, 34);
    assert.equal(run("belts.length"), 0);
  }
});

test("belt collisions apply to machine placement, room deletion, and room rotation", async () => {
  const { run } = await app();
  run(`restore({version:3,rooms:[{id:1,size:"2x1",x:48,y:32}],placements:[],
    belts:[{id:2,cells:[{x:70,y:34},{x:71,y:34}]}]})`);
  assert.equal(run('canPlace(getMachine("assembler"),68,33)'), false);
  run('selected={type:"room",id:1}; rotateSelected()');
  assert.equal(run("rooms[0].rotation"), 1);
  run('document.getElementById("delete").listeners.click()');
  assert.equal(run("rooms.length"), 1);
  run('selected={type:"belt",id:2}; document.getElementById("delete").listeners.click(); selected={type:"room",id:1}; rotateSelected()');
  assert.equal(run("rooms[0].rotation"), 2);
  run('document.getElementById("clear").listeners.click()');
  assert.equal(run("belts.length"), 0);
});

test("dragging a machine onto belts is rejected without losing its recipe", async () => {
  const { run, pointer } = await app();
  run(`restore({version:3,rooms:[{id:1,size:"1x1",x:48,y:32}],
    placements:[{id:2,slug:"assembler",x:52,y:34,rotation:0,recipe:"Hull Plate Titanium Crafting"}],
    belts:[{id:3,cells:[{x:50,y:35},{x:51,y:35}]}]})`);
  pointer("pointerdown", 54, 36);
  pointer("pointermove", 52, 36);
  pointer("pointerup", 52, 36);
  assert.equal(run("placements[0].x"), 52);
  assert.equal(run("placements[0].recipe"), "Hull Plate Titanium Crafting");
  assert.match(run('document.getElementById("status").textContent'), /Move cancelled/);
});

test("belts can run through matching openings between adjacent rooms", async () => {
  const { run, pointer } = await app();
  run(`restore({version:2,rooms:[
    {id:1,size:"1x1",x:48,y:32},{id:2,size:"1x1",x:64,y:32}
  ],placements:[]}); setTool({type:"belt"})`);
  pointer("pointerdown", 62, 39);
  pointer("pointerup", 65, 39);
  assert.equal(run("belts.length"), 1);
  assert.equal(run("belts[0].cells.length"), 4);
  run("restore(serialize())");
  assert.equal(run("belts[0].cells.length"), 4);
});

test("belt endpoints connect only beside a port and along the route direction", async () => {
  const { run } = await app();
  run('restore({version:2,rooms:[{id:1,size:"1x1",x:48,y:32}],placements:[{id:2,slug:"assembler",x:52,y:34,rotation:0}]})');
  assert.equal(run("endpointPort({x:51,y:35},{x:50,y:35})"), true);
  assert.equal(run("endpointPort({x:51,y:36},{x:50,y:36})"), false);
  assert.equal(run("endpointPort({x:51,y:35},{x:51,y:36})"), false);
  run("placements[0].rotation=1");
  assert.equal(run("endpointPort({x:51,y:35},{x:50,y:35})"), true);
});

test("belts passing parallel beside a port connect, and clicking a port toggles it", async () => {
  const { run, pointerAt } = await app();
  run(`recipes.push({name:"Side source",machine:"refinery",inputs:[],outputs:[{item:"ore",per_min:"20/min"}]});
    restore({version:3,rooms:[{id:1,size:"1x1",x:48,y:32}],
    placements:[{id:2,slug:"refinery",x:52,y:36,rotation:0,recipe:"Side source"}],
    belts:[{id:3,cells:[{x:51,y:35},{x:51,y:36},{x:51,y:37},{x:51,y:38},{x:51,y:39}]}]});
    globalThis.nodes=node=>[node,...node.children.flatMap(nodes)];`);
  assert.equal(run("beltConnections(belts[0].cells).length"),1);
  assert.equal(run("beltConnections(belts[0].cells)[0].cell.y"),37);
  assert.equal(run('beltFlow.get("51,39").total'),20);
  const marker = 'nodes(symbols).find(n=>n.attributes["data-symbol"]==="machine-port"&&n.attributes["data-port-key"]==="0,1,west")';
  assert.equal(run(`${marker}.attributes.fill`),"#51c889");
  pointerAt("pointerdown",52*16+2,37*16+8);
  pointerAt("pointerup",52*16+2,37*16+8);
  assert.deepEqual(JSON.parse(run("JSON.stringify(placements[0].disabledPorts)")),["0,1,west"]);
  assert.equal(run("drag"),null);
  assert.equal(run(`${marker}.attributes.fill`),"#e36b74");
  assert.equal(run("beltConnections(belts[0].cells).length"),0);
  assert.equal(run('beltFlow.get("51,39").unknown'),true);
  run("placements[0].rotation=2;draw()");
  assert.equal(run('portConnection({x:55,y:37},{x:56,y:37})'),null);
  run("placements[0].rotation=0;globalThis.savedPorts=JSON.stringify(serialize());restore(JSON.parse(savedPorts))");
  assert.deepEqual(JSON.parse(run("JSON.stringify(placements[0].disabledPorts)")),["0,1,west"]);
  pointerAt("pointerdown",52*16+2,37*16+8);
  assert.equal(run("placements[0].disabledPorts"),undefined);
  assert.equal(run('beltFlow.get("51,39").total'),20);
  pointerAt("pointerdown",53*16+8,37*16+8);
  assert.equal(run("placements[0].disabledPorts"),undefined);
  assert.equal(run("drag.id"),2);
});

test("dock ports toggle off by clicking and stop connecting", async () => {
  const { run, pointerAt } = await app();
  run(`restore({version:3,rooms:[{id:1,size:"1x1",x:48,y:32},{id:2,size:"dock",x:48,y:16,rotation:2}],
    placements:[],belts:[{id:3,cells:[{x:55,y:32},{x:55,y:33}]}]});
    globalThis.nodes=node=>[node,...node.children.flatMap(nodes)];`);
  assert.equal(run("beltConnections(belts[0].cells)[0].room.id"),2);
  const port = JSON.parse(run("JSON.stringify(dockPortTiles(rooms[1]).find(p=>p.x===55))"));
  pointerAt("pointerdown",port.x*16+8,port.y*16+8);
  assert.deepEqual(JSON.parse(run("JSON.stringify(rooms[1].disabledPorts)")),[String(port.key)]);
  assert.equal(run("beltConnections(belts[0].cells).length"),0);
  assert.equal(run(`nodes(symbols).find(n=>n.attributes["data-symbol"]==="dock-arrow"&&n.attributes["data-port-key"]==="${port.key}").attributes.stroke`),"#c8323f");
});

test("research has one rotating input port and persists", async () => {
  const { run, pointer } = await app();
  run(`restore({version:3,rooms:[{id:1,size:"1x1",x:48,y:32}],placements:[],belts:[]});
    setTool({type:"machine",slug:"research"})`);
  pointer("pointerdown", 52, 36);
  pointer("pointerup", 52, 36);
  assert.equal(run("placements[0].slug"), "research");
  assert.equal(run('machineFootprint(getMachine("research")).join(",")'), "3,3");
  run('globalThis.nodes=node=>[node,...node.children.flatMap(nodes)];selected={type:"machine",id:placements[0].id}');
  const ports = [[1, 2], [0, 1], [1, 0], [2, 1]];
  const outward = [[0, 1], [-1, 0], [0, -1], [1, 0]];
  for (let rotation = 0; rotation < 4; rotation++) {
    assert.equal(run("placements[0].rotation"), rotation);
    assert.equal(run('nodes(symbols).filter(n=>n.attributes["data-symbol"]==="machine-port").length'), 1);
    assert.equal(run('rotatedPort(footprintCells(getMachine("research"))[0],getMachine("research"),placements[0].rotation).join(",")'), ports[rotation].join(","));
    const [dx, dy] = outward[rotation], [px, py] = ports[rotation];
    const cell = { x: 52 + px + dx, y: 36 + py + dy };
    const neighbor = { x: cell.x + dx, y: cell.y + dy };
    assert.equal(run(`endpointPort(${JSON.stringify(cell)},${JSON.stringify(neighbor)})`), true);
    assert.equal(run(`endpointPort({x:${53 - dx * 2},y:${37 - dy * 2}},
      {x:${53 - dx * 3},y:${37 - dy * 3}})`), false);
    run("rotateSelected()");
  }
  run("globalThis.savedResearch=JSON.stringify(serialize());restore(JSON.parse(savedResearch))");
  assert.equal(run("JSON.stringify(serialize())"), run("savedResearch"));
});

test("both research machines consume their fixed item at 6 per minute without assigning a recipe", async () => {
  const { run, pointer } = await app();
  for (const [slug, item, name] of [
    ["research", "hull-plate", "Materials Research"],
    ["computational-research", "basic-circuits", "Computational Research"]
  ]) {
    run(`restore({version:3,rooms:[{id:1,size:"2x2",x:32,y:32}],
      placements:[{id:2,slug:"${slug}",x:44,y:40,rotation:0}],
      belts:[{id:3,cells:[{x:45,y:46},{x:45,y:45},{x:45,y:44},{x:45,y:43}]}]})`);
    for (const y of [43,44,45,46]) {
      assert.equal(run(`beltFlow.get("45,${y}").rates.get("${item}")`), 6);
      assert.equal(run(`beltFlow.get("45,${y}").load`), "equal");
    }
    assert.equal(run('getMachine(placements[0].slug).name'), name);
    assert.equal(run("placements[0].recipe"), undefined);
    assert.match(run(`document.getElementById("machine-list").children.find(b=>b.dataset.slug==="${slug}").title`), /Consumes .*6\/min/);
    pointer("pointermove",45,41);
    assert.match(run("canvas.title"), /Consumes .*6\/min/);
    run("restore(serialize())");
    assert.equal(run('beltFlow.get("45,43").total'), 6);
    run(`recipes.push({name:"Research feed ${slug}",machine:"refinery",inputs:[],
      outputs:[{item:"${item}",per_min:"20/min"}]});
      placements.push({id:4,slug:"refinery",x:44,y:47,rotation:0,recipe:"Research feed ${slug}"});draw()`);
    assert.equal(run('beltFlow.get("45,46").total'), 6);
    assert.equal(run('beltFlow.get("45,43").unknown'), false);
  }
});

test("large containers have 16 toggleable port faces and split incoming flow between connected outputs", async () => {
  const { run } = await app();
  run(`recipes.push({name:"Container feed",machine:"refinery",inputs:[],
    outputs:[{item:"ore",per_min:"30/min"}]});
    restore({version:3,rooms:[{id:1,size:"2x2",x:32,y:32}],
      placements:[{id:2,slug:"refinery",x:36,y:39,rotation:0,recipe:"Container feed"},
        {id:3,slug:"large-container",x:42,y:40,rotation:0}],
      belts:[{id:4,cells:[{x:39,y:40},{x:40,y:40},{x:41,y:40}]},
        {id:5,cells:[{x:46,y:40},{x:47,y:40}]},
        {id:6,cells:[{x:43,y:44},{x:43,y:45}]}]})`);
  assert.equal(run('machineFootprint(getMachine("large-container")).join("x")'), "4x4");
  assert.equal(run('placementPorts(getMachine("large-container")).length'), 16);
  assert.equal(run('beltFlow.get("47,40").total'), 15);
  assert.equal(run('beltFlow.get("43,45").total'), 15);
  run('togglePort(placements[1],"3,0,east");restore(serialize())');
  assert.equal(run('portConnection({x:46,y:40},{x:47,y:40})'), null);
  assert.equal(run('beltFlow.get("43,45").total'), 30);
});

test("belt connectors meet port faces on every edge and unknown rates stay amber", async () => {
  const { run } = await app();
  run(`restore({version:3,rooms:[{id:1,size:"1x1",x:48,y:32}],
    placements:[{id:2,slug:"container",x:50,y:34,rotation:0},
      {id:3,slug:"container",x:54,y:34,rotation:1}],
    belts:[{id:4,cells:[{x:52,y:34},{x:53,y:34}]}]});
    globalThis.nodes=node=>[node,...node.children.flatMap(nodes)];
    globalThis.strokes=[];ctx.stroke=()=>strokes.push(ctx.strokeStyle);
    selected={type:"belt",id:4};draw();`);
  assert.equal(run('nodes(symbols).find(n=>n.attributes["data-belt-id"]==="4").attributes["data-connected"]'), "true");
  assert.equal(run('nodes(symbols).find(n=>n.attributes["data-symbol"]==="belt-track"&&n.attributes["stroke-width"]==="8").attributes.stroke'), "#d5a649");
  assert.equal(run('nodes(symbols).filter(n=>n.attributes["data-symbol"]==="belt-track").length'), 4);
  for (const [cell, neighbor, point] of [
    [{ x: 49, y: 34 }, { x: 48, y: 34 }, { x: 803, y: 552 }],
    [{ x: 52, y: 34 }, { x: 53, y: 34 }, { x: 829, y: 552 }],
    [{ x: 50, y: 33 }, { x: 50, y: 32 }, { x: 808, y: 547 }],
    [{ x: 50, y: 36 }, { x: 50, y: 37 }, { x: 808, y: 573 }]
  ]) {
    const connection = JSON.parse(run(`JSON.stringify(portConnection(${JSON.stringify(cell)},${JSON.stringify(neighbor)}))`));
    assert.equal(connection.x, point.x);
    assert.equal(connection.y, point.y);
    assert.equal(connection.placement.id, 2);
  }
  run("placements[1].y+=3;draw()");
  assert.equal(run('nodes(symbols).find(n=>n.attributes["data-belt-id"]==="4").attributes["data-connected"]'), "false");
  run("placements[1].y-=3;placements[1].x=53;belts[0].cells.pop();draw()");
  assert.equal(run('nodes(symbols).find(n=>n.attributes["data-belt-id"]==="4").attributes["data-connected"]'), "true");
  run("belts[0].cells[0].direction=1;draw()");
  assert.equal(run('nodes(symbols).find(n=>n.attributes["data-belt-id"]==="4").attributes["data-connected"]'), "true");
  run(`placements.pop();belts[0].cells=[
    {x:50,y:33},{x:50,y:32},{x:51,y:32},{x:52,y:32},
    {x:53,y:32},{x:53,y:33},{x:53,y:34},{x:52,y:34}];draw()`);
  assert.equal(run('beltConnections(belts[0].cells).every(c=>c?.placement.id===2)'), true);
  assert.equal(run('nodes(symbols).find(n=>n.attributes["data-belt-id"]==="4").attributes["data-connected"]'), "false");
});

test("belt ends turn sideways into adjacent ports with a continuous full-width outline", async () => {
  const { run } = await app();
  run(`restore({version:3,rooms:[{id:1,size:"1x1",x:48,y:32}],
    placements:[{id:2,slug:"refinery",x:50,y:34,rotation:0},
      {id:3,slug:"container",x:53,y:37,rotation:0}],
    belts:[{id:4,cells:[{x:51,y:37},{x:52,y:37}]}]});
    globalThis.nodes=node=>[node,...node.children.flatMap(nodes)];`);
  assert.equal(run("beltConnections(belts[0].cells).length"), 2);
  assert.equal(run('nodes(symbols).find(n=>n.attributes["data-belt-id"]==="4").attributes["data-connected"]'), "true");
  const tracks = JSON.parse(run('JSON.stringify(nodes(symbols).filter(n=>n.attributes["data-symbol"]==="belt-track").map(n=>n.attributes))'));
  assert.equal(tracks[0].d, "M832 600 L824 600 L824 590");
  assert.equal(tracks[2].d, "M832 600 L824 600 L824 592");
  assert.equal(tracks[1].d, "M832 600 L840 600 L850 600");
  assert.equal(tracks[3].d, "M832 600 L840 600 L848 600");
  assert.equal(tracks[0]["stroke-width"], "12");
  assert.equal(tracks[2]["stroke-width"], "8");
  assert.equal(tracks[0]["stroke-linejoin"], "round");
});

test("recipe labels include exact source rates only when all text fits", async () => {
  const { run } = await app();
  run('globalThis.labelRecipe={outputs:[{name:"Hydrogen Fuel",per_min:"60/min"}]}');
  assert.equal(run('recipeLabelLines(labelRecipe,200,1).join(" ")'), "Hydrogen Fuel 60/min");
  assert.equal(run('recipeLabelLines(labelRecipe,80,2).join(" ")'), "Hydrogen Fuel 60/min");
  assert.equal(run('recipeLabelLines(labelRecipe,80,1).join(" ")'), "Hydrogen Fuel");
  run('labelRecipe.outputs[0].per_min=null');
  assert.equal(run('recipeLabelLines(labelRecipe,200,1).join(" ")'), "Hydrogen Fuel");
  run('labelRecipe.outputs[0].per_min="0/min"');
  assert.equal(run('recipeLabelLines(labelRecipe,200,1).join(" ")'), "Hydrogen Fuel 0/min");
  run('labelRecipe.outputs.push({name:"Water",per_min:"5/min"})');
  assert.equal(run('recipeLabelLines(labelRecipe,300,1).join(" ")'), "Hydrogen Fuel 0/min + Water 5/min");
});

test("belts extend from either endpoint, merge touching ends and cancel atomically", async () => {
  const { run, pointer } = await app();
  const reset = () => run(`restore({version:3,rooms:[{id:1,size:"1x1",x:48,y:32}],
    placements:[],belts:[{id:2,cells:[{x:52,y:36,direction:1},{x:53,y:36},{x:54,y:36}]}]});
    setTool({type:"belt"})`);
  reset();
  pointer("pointerdown",54,36);
  pointer("pointerup",56,36);
  assert.equal(run("belts.length"),1);
  assert.equal(run("belts[0].id"),2);
  assert.equal(run("belts[0].cells.length"),5);
  assert.equal(run("belts[0].cells[0].direction"),1);
  reset();
  pointer("pointerdown",52,36);
  pointer("pointerup",52,36);
  assert.equal(run("beltDraft.clickMode"),true);
  pointer("pointermove",50,36);
  pointer("pointerdown",50,36);
  assert.equal(run("belts[0].cells[0].x"),50);
  assert.equal(run("belts[0].cells.at(-1).x"),54);
  assert.equal(run("belts[0].cells.find(c=>c.x===52).direction"),1);
  reset();
  const saved = run("JSON.stringify(serialize())");
  pointer("pointerdown",54,36);
  pointer("pointermove",57,36);
  run('window.listeners.keydown({key:"Escape"})');
  assert.equal(run("JSON.stringify(serialize())"),saved);
  reset();
  pointer("pointerdown",53,36);
  assert.equal(run("beltDraft"),null);
  reset();
  run("belts.push({id:3,cells:[{x:57,y:37},{x:57,y:38}]})");
  pointer("pointerdown",54,36);
  pointer("pointerup",57,36);
  assert.equal(run("belts.length"),1);
  assert.equal(run("belts[0].cells.at(-1).y"),38);
  run("restore(serialize())");
  assert.equal(run("belts.length"),1);
  reset();
  run("belts.push({id:3,cells:[{x:57,y:36},{x:58,y:36}]})");
  pointer("pointerdown",54,36);
  pointer("pointerup",57,36);
  assert.equal(run("belts.length"),1);
  assert.equal(run("belts[0].cells.at(-1).x"),58);
});

test("starting beside a unique belt endpoint attaches the draft immediately", async () => {
  const { run, pointer } = await app();
  for (const [startX, finishX] of [[55,57],[51,49]]) {
    run(`restore({version:3,rooms:[{id:1,size:"1x1",x:48,y:32}],
      placements:[],belts:[{id:2,cells:[{x:52,y:36},{x:53,y:36},{x:54,y:36}]}]});
      setTool({type:"belt"});globalThis.beforeAttach=JSON.stringify(serialize())`);
    pointer("pointerdown",startX,36);
    assert.equal(run("beltDraft.sourceId"),2);
    assert.equal(run("beltDraft.cells.length"),4);
    assert.equal(run("draftBeltProblem(beltDraft.cells)"),null);
    assert.equal(run("JSON.stringify(serialize())"),run("beforeAttach"));
    pointer("pointerup",startX,36);
    assert.equal(run("beltDraft.clickMode"),true);
    pointer("pointermove",finishX,36);
    pointer("pointerdown",finishX,36);
    assert.equal(run("belts.length"),1);
    assert.equal(run("belts[0].cells.length"),6);
    assert.equal(run("belts[0].id"),2);
  }
});

test("mining drone bays connect, toggle ports and round-trip in every orientation", async () => {
  const { run, pointer } = await app();
  for (const tier of [1, 2]) {
    for (let rotation = 0; rotation < 4; rotation++) {
      run(`globalThis.bay = {id:2,size:"mining-drones-mk-${tier}",rotation:${rotation},
          x:${[48, 32, 48, 64][rotation]},y:${[48, 32, 16, 32][rotation]}};
        globalThis.port = dockPortTiles(bay)[0];
        globalThis.inward = [[0,1],[-1,0],[0,-1],[1,0]][${rotation}];
        globalThis.cell = {x:port.x-inward[0],y:port.y-inward[1]};
        globalThis.neighbor = {x:cell.x-inward[0],y:cell.y-inward[1]};
        restore({version:3,rooms:[{id:1,size:"1x1",x:48,y:32},bay],placements:[],
          belts:[{id:3,cells:[cell,neighbor]}]});
        globalThis.nodes = node => [node,...node.children.flatMap(nodes)];`);
      assert.equal(run("portConnection(cell,neighbor).room.id"), 2);
      assert.equal(run("tileIsUsable(port.x,port.y)"), false);
      assert.equal(run("canPlace(getMachine('container'),bay.x+6,bay.y+6)"), false);
      assert.equal(run('nodes(symbols).filter(n=>n.attributes["data-symbol"]==="mining-drone").length'), 2);
      const port = JSON.parse(run("JSON.stringify(port)"));
      pointer("pointerdown", port.x, port.y);
      assert.equal(run("portConnection(cell,neighbor)"), null);
      run("globalThis.savedBay=JSON.stringify(serialize());restore(JSON.parse(savedBay))");
      assert.equal(run("JSON.stringify(serialize())"), run("savedBay"));
      assert.equal(run("dockPortTiles(rooms[1]).length"), 2);
      assert.equal(run("portConnection(cell,neighbor)"), null);
    }
  }
});

test("dock ports connect belts to machines in all four orientations", async () => {
  const { run } = await app();
  for (let rotation = 0; rotation < 4; rotation++) {
    run(`restore({version:3,rooms:[{id:1,size:"1x1",x:48,y:32}],
      placements:[{id:3,slug:"refinery",x:54,y:34,rotation:0}],
      belts:[{id:4,cells:[{x:55,y:32},{x:55,y:33}]}]});
      rooms.push({id:2,size:"dock",x:48,y:16,rotation:2});draw();
      globalThis.nodes=node=>[node,...node.children.flatMap(nodes)];`);
    assert.equal(run('nodes(symbols).find(n=>n.attributes["data-belt-id"]==="4").attributes["data-connected"]'), "true");
    run(`rooms[1].rotation=${rotation};
      globalThis.dockPort=rotatedPort([7,0],{footprint_tiles:roomTypes.dock.dimensions},${rotation});
      globalThis.inward=[[0,1],[-1,0],[0,-1],[1,0]][${rotation}];
      globalThis.cell={x:48+dockPort[0]-inward[0],y:16+dockPort[1]-inward[1]};
      globalThis.neighbor={x:cell.x-inward[0],y:cell.y-inward[1]};`);
    assert.equal(run("portConnection(cell,neighbor).room.id"),2);
    assert.equal(run("tileIsUsable(48+dockPort[0],16+dockPort[1])"),false);
    run("cell={x:cell.x-inward[0],y:cell.y-inward[1]};neighbor={x:neighbor.x-inward[0],y:neighbor.y-inward[1]}");
    assert.equal(run("portConnection(cell,neighbor)"),null);
  }
});

async function flowApp() {
  const instance = await app();
  instance.run(`recipes.push(
    {name:"Test source",machine:"refinery",inputs:[],outputs:[{item:"ore",name:"Ore",per_min:"30/min"}],confidence:"unverified"},
    {name:"Test sink",machine:"refinery",inputs:[{item:"ore",per_min:"60/min"}],outputs:[{item:"plate",per_min:"10/min"}],confidence:"unverified"});
    restore({version:3,rooms:[{id:1,size:"2x2",x:32,y:32}],
      placements:[{id:2,slug:"refinery",x:36,y:34,rotation:0,recipe:"Test source"},
        {id:3,slug:"refinery",x:42,y:34,rotation:0,recipe:"Test source"},
        {id:4,slug:"refinery",x:48,y:39,rotation:0,recipe:"Test sink"}],
      belts:[{id:5,cells:[{x:37,y:37},{x:37,y:38},{x:37,y:39}]},
        {id:6,cells:Array.from({length:11},(_,i)=>({x:37+i,y:40}))}]});
    globalThis.nodes=node=>[node,...node.children.flatMap(nodes)];`);
  return instance;
}

test("ending into a belt interior creates a persistent junction and adds downstream quantities", async () => {
  const { run, pointer } = await flowApp();
  run('setTool({type:"belt"})');
  pointer("pointerdown",43,37);
  pointer("pointermove",43,40);
  assert.equal(run("draftBeltProblem(beltDraft.cells)"),null);
  pointer("pointerup",43,40);
  assert.equal(run("belts.length"),3);
  assert.equal(run('document.getElementById("status").textContent'),"Belt merged into downstream route");
  assert.equal(run('beltFlow.get("43,40").rates.get("ore")'),60);
  assert.equal(run('beltFlow.get("42,40").rates.get("ore")'),30);
  assert.equal(run('beltFlow.get("43,39").rates.get("ore")'),30);
  assert.equal(run('beltFlow.get("43,40").load'),"equal");
  assert.equal(run('beltFlow.get("42,40").load'),"below");
  assert.equal(run('nodes(symbols).find(n=>n.attributes["data-cell"]==="43,40"&&n.attributes["stroke-width"]==="8").attributes.stroke'),"#51c889");
  assert.equal(run('nodes(symbols).find(n=>n.attributes["data-cell"]==="42,40"&&n.attributes["stroke-width"]==="8").attributes.stroke'),"#a6afb8");
  run('globalThis.beforeFlow=JSON.stringify(serialize());restore(JSON.parse(beforeFlow))');
  assert.equal(run("JSON.stringify(serialize())"),run("beforeFlow"));
  assert.equal(run('beltFlow.get("43,40").total'),60);
});

test("belt flow is capped by the receiving recipe input demand", async () => {
  const { run } = await flowApp();
  run('recipes.find(r=>r.name==="Test sink").inputs[0].per_min="15/min";draw()');
  assert.equal(run('beltFlow.get("40,40").target'),15);
  assert.equal(run('beltFlow.get("40,40").total'),15);
  assert.equal(run('beltFlow.get("40,40").rates.get("ore")'),15);
  assert.equal(run('beltFlow.get("40,40").load'),"equal");
  run('recipes.find(r=>r.name==="Test source").outputs[0].per_min="15/min";draw()');
  assert.equal(run('beltFlow.get("40,40").load'),"equal");
  assert.equal(run('beltFlow.get("40,40").total'),15);
  run('recipes.find(r=>r.name==="Test source").outputs[0].per_min="10/min";draw()');
  assert.equal(run('beltFlow.get("40,40").load'),"below");
  run('recipes.find(r=>r.name==="Test sink").inputs[0].per_min="90/min";draw()');
  assert.equal(run('beltFlow.get("40,40").target'),60);
  run('recipes.find(r=>r.name==="Test source").outputs[0].per_min="61/min";draw()');
  assert.equal(run('beltFlow.get("40,40").load'),"above");
  run('delete placements[2].recipe;draw()');
  assert.equal(run('beltFlow.get("40,40").target'),60);
  run('recipes.find(r=>r.name==="Test source").outputs[0].per_min="60/min";draw()');
  assert.equal(run('beltFlow.get("40,40").load'),"equal");
  run('delete placements[0].recipe;draw()');
  assert.equal(run('beltFlow.get("40,40").load'),"unknown");
});

test("recipe demand limits all tiles along the belt feeding a machine", async () => {
  const { run, pointer } = await flowApp();
  run('recipes.find(r=>r.name==="Test sink").inputs[0].per_min="15/min";draw()');
  for (let x = 37; x <= 47; x++) {
    assert.equal(run(`beltFlow.get("${x},40").total`),15,`tile ${x},40`);
  }
  pointer("pointermove",44,40);
  assert.match(run("canvas.title"),/Belt flow: 15\/min/);
});

test("separate same-item feeds share a machine's total recipe demand", async () => {
  const { run } = await flowApp();
  run(`recipes.find(r=>r.name==="Test sink").inputs[0].per_min="15/min";
    belts.push({id:7,cells:[
      {x:43,y:37},{x:44,y:37},{x:45,y:37},{x:46,y:37},
      {x:47,y:37},{x:48,y:37},{x:49,y:37},{x:49,y:38}
    ]});draw()`);
  assert.equal(run('beltFlow.get("47,40").total'),7.5);
  assert.equal(run('beltFlow.get("49,38").total'),7.5);
  assert.equal(run('beltFlow.get("47,40").total + beltFlow.get("49,38").total'),15);
});

test("hovering belts shows per-tile flow, target and unknown contributions", async () => {
  const { run, pointer } = await flowApp();
  pointer("pointermove",40,40);
  assert.match(run("canvas.title"),/Belt flow: 30\/min/);
  assert.match(run("canvas.title"),/Ore: 30\/min/);
  assert.match(run("canvas.title"),/Target: 60\/min/);
  assert.match(run("canvas.title"),/Mk1 belt capacity: 60\/min/);
  run('delete placements[0].recipe;delete placements[2].recipe;draw()');
  pointer("pointermove",40,40);
  assert.match(run("canvas.title"),/Belt flow: unknown/);
  pointer("pointermove",60,60);
  assert.equal(run("canvas.title"),"");
});

test("unknown supply is backtracked from downstream machine demand through splitters", async () => {
  const { run, pointer } = await app();
  const recipe = "Titanium Plates Ore Refining";
  run(`restore({version:3,rooms:[{id:1,size:"2x2",x:32,y:32}],
    placements:[{id:2,slug:"splitter-mk-1",x:40,y:40,rotation:0},
      {id:3,slug:"splitter-mk-1",x:40,y:44,rotation:0},
      {id:4,slug:"refinery",x:42,y:39,rotation:0,recipe:"${recipe}"},
      {id:5,slug:"refinery",x:42,y:43,rotation:0,recipe:"${recipe}"},
      {id:6,slug:"refinery",x:42,y:46,rotation:0,recipe:"${recipe}"}],
    belts:[{id:7,cells:[{x:40,y:37},{x:40,y:38},{x:40,y:39}]},
      {id:8,cells:[{x:41,y:40}]},
      {id:9,cells:[{x:40,y:41},{x:40,y:42},{x:40,y:43}]},
      {id:10,cells:[{x:41,y:44}]},
      {id:11,cells:[{x:40,y:45},{x:40,y:46},{x:40,y:47},{x:41,y:47}]}]})`);
  for (const [cells, rate] of [[["40,37","40,39"],60],[["40,41","40,43"],40],
      [["40,45","41,47"],20],[["41,40","41,44"],20]]) {
    for (const cell of cells) {
      assert.equal(run(`beltFlow.get("${cell}").total`),rate,cell);
      assert.equal(run(`beltFlow.get("${cell}").inferred`),true,cell);
      assert.equal(run(`beltFlow.get("${cell}").load`),"equal",cell);
    }
  }
  pointer("pointermove",40,38);
  assert.match(run("canvas.title"),/Belt flow: 60\/min \(inferred/);
  run("delete placements[4].recipe;draw()");
  assert.equal(run('beltFlow.get("40,38").unknown'),true);
  assert.equal(run('beltFlow.get("41,40").total'),20);
});

test("belt arrows become per-tile rates at 200 percent zoom without changing layout", async () => {
  const { run } = await flowApp();
  const original = run("JSON.stringify(serialize())");
  run("setZoom(1.99)");
  const tileCount = run("belts.reduce((count,belt)=>count+belt.cells.length,0)");
  assert.equal(run('nodes(symbols).filter(n=>n.attributes["data-symbol"]==="belt-arrow").length'),tileCount);
  assert.equal(run('nodes(symbols).filter(n=>n.attributes["data-symbol"]==="belt-rate").length'),0);
  run("setZoom(2)");
  assert.equal(run('nodes(symbols).filter(n=>n.attributes["data-symbol"]==="belt-rate").length'),tileCount);
  assert.equal(run('nodes(symbols).filter(n=>n.attributes["data-symbol"]==="belt-arrow").length'),0);
  assert.equal(run('nodes(symbols).find(n=>n.attributes["data-symbol"]==="belt-rate"&&n.attributes["data-cell"]==="40,40").textContent'),"30");
  run("setZoom(2.5)");
  assert.equal(run('nodes(symbols).find(n=>n.attributes["data-symbol"]==="belt-rate").attributes.transform.endsWith("scale(0.4)")'),true);
  assert.equal(run("JSON.stringify(serialize())"),original);
  run("delete placements[0].recipe;delete placements[2].recipe;draw()");
  assert.equal(run('nodes(symbols).find(n=>n.attributes["data-symbol"]==="belt-rate"&&n.attributes["data-cell"]==="40,40").textContent'),"?");
  run("setZoom(1.99)");
  assert.equal(run('nodes(symbols).filter(n=>n.attributes["data-symbol"]==="belt-arrow").length'),tileCount);
});

test("rate labels fit each tile without truncating large, small, fractional or zero rates", async () => {
  const { run } = await flowApp();
  run("setZoom(2)");
  run("delete placements[2].recipe;draw()");
  for (const [rate, label] of [["0/min","0"],["0.0001/min","1e-4"],["3.333333/min","3.33"],["123456/min","1.23e5"]]) {
    run(`recipes.find(r=>r.name==="Test source").outputs[0].per_min="${rate}";draw()`);
    const text = JSON.parse(run(`JSON.stringify(nodes(symbols).find(n=>
      n.attributes["data-symbol"]==="belt-rate"&&n.attributes["data-cell"]==="40,40"))`));
    assert.equal(text.textContent,label);
    assert.ok(text.textContent.length * 6 * Number(text.attributes["font-size"]) / 10 <= 28 + 1e-8);
  }
});

test("a splitter feeds an adjacent assembler and a sideways belt endpoint at 30 plates per minute each", async () => {
  const { run } = await app();
  run(`restore({version:3,rooms:[{id:1,size:"2x2",x:32,y:32}],
    placements:[...[34,38,42].map((x,i)=>({id:i+2,slug:"refinery",x,y:34,rotation:0,
      recipe:"Titanium Plates Ore Refining"})),
      {id:5,slug:"splitter-mk-1",x:46,y:37,rotation:3},
      {id:6,slug:"assembler",x:45,y:38,rotation:0,recipe:"Hull Plate Titanium Crafting",
        disabledPorts:["3,0,north"]},
      {id:7,slug:"assembler",x:50,y:38,rotation:0,recipe:"Hull Plate Titanium Crafting"}],
    belts:[{id:8,cells:Array.from({length:11},(_,i)=>({x:35+i,y:37}))},
      {id:9,cells:Array.from({length:5},(_,i)=>({x:47+i,y:37}))}]});
    setZoom(2);globalThis.nodes=node=>[node,...node.children.flatMap(nodes)];`);
  for (const [cell, rate] of [["35,37",20],["39,37",40],["43,37",60],["45,37",60],["47,37",30],["51,37",30]]) {
    assert.equal(run(`beltFlow.get("${cell}").total`), rate, cell);
    assert.equal(run(`beltFlow.get("${cell}").rates.get("titanium-plates")`), rate, cell);
    assert.equal(run(`beltFlow.get("${cell}").unknown`), false, cell);
  }
  for (const [cell, rate] of [["45,37",60],["47,37",30],["51,37",30]]) {
    assert.equal(run(`beltFlow.get("${cell}").target`), rate, cell);
    assert.equal(run(`beltFlow.get("${cell}").load`), "equal", cell);
    assert.equal(run(`nodes(symbols).find(n=>n.attributes["data-symbol"]==="belt-rate"&&
      n.attributes["data-cell"]==="${cell}").textContent`), String(rate));
  }
  run("globalThis.assemblerLayout=serialize()");
  for (const toggle of ['togglePort(placements[3],"0,0,south")', 'togglePort(placements[4],"1,0,north")']) {
    run(`${toggle};draw()`);
    assert.equal(run('beltFlow.get("45,37").total'), 30);
    assert.equal(run('beltFlow.get("51,37").total'), 30);
    run("restore(assemblerLayout)");
  }
  run('delete placements[0].recipe;draw()');
  assert.equal(run('beltFlow.get("45,37").total'), 60);
  assert.equal(run('beltFlow.get("51,37").total'), 30);
  assert.equal(run('beltFlow.get("45,37").inferred'), true);
});

test("serial output ports contribute production once across belt joins and splitters", async () => {
  const { run } = await app();
  run(`recipes.push({name:"Serial source",machine:"assembler",inputs:[],
    outputs:[{item:"plate",per_min:"15/min"}]});
    restore({version:3,rooms:[{id:1,size:"2x2",x:32,y:32}],
      placements:[{id:2,slug:"assembler",x:36,y:38,rotation:0,recipe:"Serial source"},
        {id:3,slug:"splitter-mk-1",x:43,y:37,rotation:3}],
      belts:[{id:4,cells:[{x:37,y:37},{x:38,y:37}]},
        {id:5,cells:[{x:39,y:37},{x:40,y:37},{x:41,y:37},{x:42,y:37}]},
        {id:6,cells:[{x:44,y:37},{x:45,y:37}]},
        {id:7,cells:[{x:43,y:38},{x:43,y:39},{x:43,y:40}]}]});
    setZoom(2);globalThis.nodes=node=>[node,...node.children.flatMap(nodes)];`);
  for (let x = 37; x <= 42; x++) {
    assert.equal(run(`beltFlow.get("${x},37").total`), 15, `tile ${x},37`);
    assert.equal(run(`beltFlow.get("${x},37").unknown`), false);
  }
  for (const cell of ["44,37", "45,37", "43,38", "43,39", "43,40"]) {
    assert.equal(run(`beltFlow.get("${cell}").total`), 7.5, cell);
    assert.equal(run(`beltFlow.get("${cell}").load`), "below", cell);
    assert.equal(run(`nodes(symbols).find(n=>n.attributes["data-symbol"]==="belt-rate"&&
      n.attributes["data-cell"]==="${cell}").textContent`), "7.5");
  }
  run(`belts.push({id:8,cells:[{x:37,y:43},{x:37,y:44}]});draw()`);
  assert.equal(run('beltFlow.get("42,37").unknown'), true);
  assert.equal(run('beltFlow.get("37,44").unknown'), true);
});

test("merged refinery output stays known when the belt passes another port on the same refinery", async () => {
  const { run } = await app();
  run(`restore({version:3,rooms:[{id:1,size:"2x2",x:32,y:32}],
    placements:[...[36,40,44].map((x,i)=>({id:i+2,slug:"refinery",x,y:38,rotation:0,
      recipe:"Titanium Plates Ore Refining"})),
      {id:5,slug:"splitter-mk-1",x:49,y:39,rotation:3}],
    belts:[{id:6,cells:[...Array.from({length:11},(_,i)=>({x:37+i,y:41})),
      {x:47,y:40},{x:47,y:39},{x:48,y:39}]},
      {id:7,cells:[{x:50,y:39},{x:51,y:39}]},
      {id:8,cells:[{x:49,y:40},{x:49,y:41}]}]})`);
  for (const [cell, rate] of [["37,41",20],["40,41",20],["41,41",40],
      ["44,41",40],["45,41",60],["47,39",60],["48,39",60],["51,39",30],["49,41",30]]) {
    assert.equal(run(`beltFlow.get("${cell}").total`), rate, cell);
    assert.equal(run(`beltFlow.get("${cell}").unknown`), false, cell);
  }
});

test("flow respects tile facing, retains item identities, and does not invent rates for cycles or split sources", async () => {
  const { run } = await flowApp();
  run(`recipes.find(r=>r.name==="Test source").outputs.push({item:"water",per_min:"5/min"});
    belts.push({id:7,cells:[{x:43,y:37},{x:43,y:38},{x:43,y:39}]});draw()`);
  assert.equal(run('beltFlow.get("44,40").rates.get("ore")'),60);
  assert.equal(run('beltFlow.get("44,40").rates.get("water")'),0);
  assert.equal(run('beltFlow.get("44,40").load'),"equal");
  run('belts[2].cells[1].direction=0;draw()');
  assert.equal(run('beltFlow.get("44,40").total'),60);
  assert.equal(run('beltFlow.get("42,40").inferred'),undefined);
  assert.equal(run('beltFlow.get("42,40").total'),30);
  assert.equal(run('beltFlow.get("43,39").inferred'),true);
  assert.equal(run('beltFlow.get("43,39").total'),30);
  run(`belts.push({id:8,cells:[{x:55,y:45,direction:0},{x:56,y:45,direction:1},
    {x:56,y:46,direction:2},{x:55,y:46,direction:3}]});draw()`);
  assert.equal(run('beltFlow.get("55,45").load'),"unknown");
  run('belts.push({id:9,cells:[{x:35,y:35},{x:34,y:35}]});draw()');
  assert.equal(run('beltFlow.get("35,35").load'),"unknown");
  assert.equal(run('beltFlow.get("37,37").inferred'),true);
  assert.equal(run('beltFlow.get("37,37").total'),30);
  assert.equal(run('beltFlow.get("44,40").total'),60);
});

test("containers sum inputs per item and divide equally between connected output belts", async () => {
  const { run, pointer } = await flowApp();
  run(`recipes.push({name:"Second source",machine:"refinery",inputs:[],
    outputs:[{item:"ore",name:"Ore",per_min:"60/min"},{item:"water",name:"Water",per_min:"10/min"}]});
    restore({version:3,rooms:[{id:1,size:"2x2",x:32,y:32}],
      placements:[{id:2,slug:"refinery",x:36,y:39,rotation:0,recipe:"Test source"},
        {id:3,slug:"refinery",x:41,y:34,rotation:0,recipe:"Second source"},
        {id:4,slug:"container",x:42,y:40,rotation:0}],
      belts:[{id:5,cells:[{x:39,y:40},{x:40,y:40},{x:41,y:40}]},
        {id:6,cells:[{x:42,y:37},{x:42,y:38},{x:42,y:39}]},
        {id:7,cells:[{x:44,y:40},{x:45,y:40},{x:46,y:40}]},
        {id:8,cells:[{x:43,y:42},{x:43,y:43},{x:43,y:44}]}]});`);
  assert.equal(run('beltFlow.get("45,40").rates.get("ore")'),45);
  assert.equal(run('beltFlow.get("45,40").rates.get("water")'),5);
  assert.equal(run('beltFlow.get("43,43").total'),50);
  assert.equal(run('beltFlow.get("43,43").load'),"below");
  pointer("pointermove",45,40);
  assert.match(run("canvas.title"),/Belt flow: 50\/min/);
  run('globalThis.beforeContainer=JSON.stringify(serialize());restore(JSON.parse(beforeContainer))');
  assert.equal(run('beltFlow.get("45,40").total'),50);
  run('belts=belts.filter(b=>b.id!==8);draw()');
  assert.equal(run('beltFlow.get("45,40").total'),100);
  assert.equal(run('beltFlow.get("45,40").load'),"above");
  run('placements.push({id:9,slug:"container",x:47,y:40,rotation:0});belts.push({id:10,cells:[{x:49,y:40},{x:50,y:40}]});draw()');
  assert.equal(run('beltFlow.get("50,40").total'),100);
  run('delete placements[1].recipe;draw()');
  assert.equal(run('beltFlow.get("50,40").load'),"unknown");
  assert.equal(run('beltFlow.get("50,40").rates.get("ore")'),30);
  run('belts=belts.filter(b=>b.id!==5&&b.id!==6);draw()');
  assert.equal(run('beltFlow.get("50,40").load'),"unknown");
});

test("splitters divide 60/min evenly across one, two, or three connected outputs in every rotation", async () => {
  const { run, pointer } = await flowApp();
  run('recipes.find(r=>r.name==="Test source").outputs[0].per_min="60/min"');
  const directions = { north: [0,-1], east: [1,0], south: [0,1], west: [-1,0] };
  for (let rotation = 0; rotation < 4; rotation++) {
    const ports = JSON.parse(run(`JSON.stringify(machinePorts(getMachine("splitter-mk-1"),${rotation}))`));
    const [dx, dy] = directions[ports.find(port => port.role === "input").side];
    const outputs = ports.filter(port => port.role === "output").map(port => {
      const [ox, oy] = directions[port.side];
      return [1,2].map(distance => ({x:45 + distance * ox, y:45 + distance * oy}));
    });
    const fixture = { version:3, rooms:[{id:1,size:"2x2",x:32,y:32}],
      placements:[{id:2,slug:"refinery",x:44 + 4 * dx,y:44 + 4 * dy,rotation:0,recipe:"Test source"},
        {id:3,slug:"splitter-mk-1",x:45,y:45,rotation}],
      belts:[{id:4,cells:[2,1].map(distance => ({x:45 + distance * dx,y:45 + distance * dy}))},
        {id:5,cells:outputs[0]},{id:6,cells:outputs[1]}] };
    run(`restore(${JSON.stringify(fixture)})`);
    for (const cells of outputs.slice(0,2)) for (const cell of cells) {
      assert.equal(run(`beltFlow.get("${cell.x},${cell.y}").total`),30);
      assert.equal(run(`beltFlow.get("${cell.x},${cell.y}").unknown`),false);
    }
    pointer("pointermove",outputs[0][1].x,outputs[0][1].y);
    assert.match(run("canvas.title"), /Belt flow: 30\/min/);
    fixture.belts.push({id:7,cells:outputs[2]});
    run(`restore(${JSON.stringify(fixture)})`);
    for (const cells of outputs) {
      assert.equal(run(`beltFlow.get("${cells[0].x},${cells[0].y}").total`),20);
    }
    run("belts=belts.filter(belt=>belt.id!==7);draw()");
    assert.equal(run(`beltFlow.get("${outputs[0][0].x},${outputs[0][0].y}").total`),30);
    pointer("pointermove",outputs[1][0].x,outputs[1][0].y);
    run('window.listeners.keydown({key:"x",target:{tagName:"BODY"},preventDefault(){}})');
    assert.equal(run(`beltFlow.get("${outputs[0][0].x},${outputs[0][0].y}").total`),60);
    run("restore(serialize())");
    assert.equal(run(`beltFlow.get("${outputs[0][0].x},${outputs[0][0].y}").total`),60);
  }
});

test("splitters cap recipe-bound outputs and redistribute overflow to outputs with demand", async () => {
  const { run } = await flowApp();
  run(`recipes.find(r=>r.name==="Test source").outputs[0].per_min="60/min";
    recipes.find(r=>r.name==="Test sink").inputs[0].per_min="15/min";
    recipes.push({...recipes.find(r=>r.name==="Test sink"),name:"Test sink 45",
      inputs:[{item:"ore",per_min:"45/min"}]});
    restore({version:3,rooms:[{id:1,size:"2x2",x:32,y:32}],
      placements:[{id:2,slug:"refinery",x:44,y:40,rotation:0,recipe:"Test source"},
        {id:3,slug:"splitter-mk-1",x:45,y:45,rotation:0},
        {id:4,slug:"refinery",x:48,y:44,rotation:0,recipe:"Test sink"},
        {id:5,slug:"refinery",x:44,y:48,rotation:0,recipe:"Test sink 45"}],
      belts:[{id:6,cells:[{x:45,y:43},{x:45,y:44}]},
        {id:7,cells:[{x:46,y:45},{x:47,y:45}]},
        {id:8,cells:[{x:45,y:46},{x:45,y:47}]}]});`);
  assert.equal(run('beltFlow.get("45,43").total'),60);
  assert.equal(run('beltFlow.get("45,44").total'),60);
  for (const x of [46,47]) assert.equal(run(`beltFlow.get("${x},45").total`),15);
  for (const y of [46,47]) assert.equal(run(`beltFlow.get("45,${y}").total`),45);
  assert.equal(run('beltFlow.get("47,45").target'),15);
  assert.equal(run('beltFlow.get("45,47").target'),45);
  assert.equal(run('beltFlow.get("47,45").load'),"equal");
  assert.equal(run('beltFlow.get("45,47").load'),"equal");
  run('recipes.find(r=>r.name==="Test sink 45").inputs[0].per_min="15/min";draw()');
  for (const cell of ["45,43","45,44"]) assert.equal(run(`beltFlow.get("${cell}").total`),30);
  assert.equal(run('beltFlow.get("47,45").total'),15);
  assert.equal(run('beltFlow.get("45,47").total'),15);
});

test("splitters preserve per-item contributions and respect fixed port roles", async () => {
  const { run } = await flowApp();
  run(`recipes.find(r=>r.name==="Test source").outputs=[{item:"ore",per_min:"60/min"},{item:"water",per_min:"12/min"}];
    restore({version:3,rooms:[{id:1,size:"2x2",x:32,y:32}],
      placements:[{id:2,slug:"refinery",x:40,y:34,rotation:0,recipe:"Test source"},
        {id:3,slug:"splitter-mk-2",x:41,y:40,rotation:0}],
      belts:[{id:4,tier:2,cells:[{x:41,y:37},{x:41,y:38},{x:41,y:39}]},
        {id:5,cells:[{x:42,y:40},{x:43,y:40},{x:44,y:40}]},
        {id:6,cells:[{x:40,y:40},{x:39,y:40},{x:38,y:40}]}]});`);
  assert.equal(run('beltFlow.get("43,40").rates.get("ore")'),30);
  assert.equal(run('beltFlow.get("43,40").rates.get("water")'),6);
  assert.equal(run('beltFlow.get("41,38").load'),"below");
  run('placements[1].slug="splitter-mk-1";draw()');
  assert.equal(run('beltFlow.get("43,40").rates.get("ore")'),25);
  assert.equal(run('beltFlow.get("43,40").rates.get("water")'),5);
  run('placements[1].slug="splitter-mk-2";belts[2].cells.reverse();draw()');
  assert.equal(run('beltFlow.get("43,40").total'),72);
  assert.equal(run('beltFlow.get("39,40").unknown'),true);
  run("belts[0].cells.reverse();draw()");
  assert.equal(run('beltFlow.get("43,40").unknown'),true);
  assert.equal(run('beltFlow.get("41,38").unknown'),true);
  run("belts[0].cells.reverse();delete placements[0].recipe;draw()");
  assert.equal(run('beltFlow.get("43,40").unknown'),true);
  run("belts=belts.filter(belt=>belt.id!==4);draw()");
  assert.equal(run('beltFlow.get("43,40").unknown'),true);
});

test("splitter feedback and downstream belts remain unknown instead of amplifying rates", async () => {
  const { run } = await app();
  run(`restore({version:3,rooms:[{id:1,size:"1x1",x:48,y:32}],
    placements:[{id:2,slug:"splitter-mk-1",x:53,y:37,rotation:0}],
    belts:[{id:3,cells:[{x:54,y:37},{x:55,y:37},{x:55,y:36},{x:55,y:35},
      {x:54,y:35},{x:53,y:35},{x:53,y:36}]},
      {id:4,cells:[{x:53,y:38},{x:53,y:39}]}]});`);
  assert.equal(run('[...beltFlow.values()].every(node=>node.unknown && node.total===0)'),true);
});

test("container feedback remains unknown instead of amplifying rates", async () => {
  const { run } = await app();
  run(`restore({version:3,rooms:[{id:1,size:"1x1",x:48,y:32}],
    placements:[{id:2,slug:"container",x:53,y:37,rotation:0}],
    belts:[{id:3,cells:[{x:55,y:37},{x:56,y:37},{x:56,y:38},{x:56,y:39},
      {x:55,y:39},{x:54,y:39,direction:3}]}]});`);
  assert.equal(run('[...beltFlow.values()].every(n=>n.load==="unknown")'),true);
});

test("v3 restore validates belts and recipes atomically, and older layouts still load", async () => {
  const { run } = await app();
  run(`globalThis.fixture={version:3,rooms:[{id:1,size:"1x1",x:48,y:32}],
    placements:[{id:2,slug:"assembler",x:52,y:38,rotation:0,recipe:"Hull Plate Titanium Crafting"}],
    belts:[{id:3,cells:[{x:50,y:34},{x:51,y:34}]}]}; restore(fixture)`);
  const original = run("JSON.stringify(serialize())");
  run('globalThis.shareState = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(projectHash().replaceAll("-","+").replaceAll("_","/")), c=>c.charCodeAt(0)))); restore(shareState)');
  assert.equal(run("JSON.stringify(serialize())"), original);
  for (const mutate of [
    "bad.belts[0].id=2",
    "bad.belts[0].cells=[]",
    "bad.belts[0].cells=[{x:50,y:34},{x:51,y:35}]",
    "bad.belts[0].cells=[{x:52,y:38},{x:53,y:38}]",
    "bad.belts.push({id:4,cells:[{x:51,y:33},{x:51,y:34}]})",
    "bad.placements[0].recipe='Cobalt Plates Ore Refining'",
    "bad.belts=null"
  ]) {
    run(`globalThis.bad=JSON.parse(JSON.stringify(fixture)); ${mutate}`);
    assert.throws(() => run("restore(bad)"), /Invalid|recipe/);
    assert.equal(run("JSON.stringify(serialize())"), original);
  }
  run('restore({version:2,rooms:[{id:1,size:"1x1",x:48,y:32}],placements:[{id:2,slug:"assembler",x:50,y:34,rotation:0}]})');
  assert.equal(run("belts.length"), 0);
  assert.equal(run("placements[0].recipe"), undefined);
  run('restore({version:1,station:"1x1",placements:[{slug:"refinery",x:2,y:2,rotation:0}]})');
  assert.equal(run("placements[0].x"), 50);
  assert.equal(run("belts.length"), 0);
});

test("belt tiers draw, persist, set capacity, and keep differently tiered routes separate", async () => {
  const { run, pointer } = await app();
  run('restore({version:3,rooms:[{id:1,size:"1x1",x:48,y:32}],placements:[],belts:[]})');
  run('document.getElementById("belt-tier").listeners.change({target:{value:"2"}})');
  assert.equal(run("tool.type"), "select");
  run('document.getElementById("belt").listeners.click()');
  assert.equal(run("tool.type"), "belt");
  pointer("pointerdown", 52, 34); pointer("pointerup", 52, 34);
  pointer("pointermove", 55, 34); pointer("pointerdown", 55, 34); pointer("pointerup", 55, 34);
  assert.equal(run("belts[0].tier"), 2);
  assert.equal(run('beltFlow.get("53,34").capacity'), 120);
  assert.equal(run('symbols.children.flatMap(g=>[g,...g.children]).find(n=>n.attributes["data-symbol"]==="belt-arrow").attributes["data-tier"]'), "2");
  run('document.getElementById("belt-tier").listeners.change({target:{value:"1"}})');
  pointer("pointerdown", 49, 34); pointer("pointerup", 49, 34);
  pointer("pointermove", 52, 34); pointer("pointerdown", 52, 34); pointer("pointerup", 52, 34);
  assert.equal(run("belts.length"), 2);
  assert.equal(run("belts[0].cells.length"), 4);
  assert.equal(run('JSON.stringify(belts[1].cells.map(c=>c.x))'), "[49,50,51]");
  assert.equal(run("belts[1].tier"), undefined);
  assert.equal(run('beltFlow.get("50,34").capacity'), 60);
  run('selected={type:"belt",id:belts[1].id};updateDetails()');
  assert.equal(run('document.getElementById("belt-tier-control").hidden'), false);
  run('document.getElementById("selected-belt-tier").listeners.change({target:{value:"3"}})');
  assert.equal(run("belts[1].tier"), 3);
  const saved = run("JSON.stringify(serialize())");
  run(`restore(${saved})`);
  assert.equal(run("belts.map(b=>b.tier).join()"), "2,3");
  run('document.getElementById("selected-belt-tier").listeners.change({target:{value:"1"}})');
  assert.equal(run('selected'), null);
  run('selected={type:"belt",id:belts[1].id};document.getElementById("selected-belt-tier").listeners.change({target:{value:"1"}})');
  assert.equal(run('"tier" in belts[1]'), false);
  for (const belt of ['{id:2,tier:4,cells:[{x:50,y:34}]}', '{id:2,kind:"underground",tier:4,cells:[{x:50,y:34},{x:52,y:34}]}']) {
    assert.throws(() => run(`restore({version:3,rooms:[{id:1,size:"1x1",x:48,y:32}],placements:[],belts:[${belt}]})`), /Invalid belt tier/);
  }
});

test("enrichment chamber is 7x7 with three ports per side and assignable recipes", async () => {
  const { run } = await app();
  assert.equal(run('machineFootprint(getMachine("enrichment-chamber")).join("x")'), "7x7");
  assert.equal(run('JSON.stringify(footprintCells(getMachine("enrichment-chamber")).filter(([x,y])=>y===0).map(([x])=>x))'), "[1,3,5]");
  assert.equal(run('placementPorts(getMachine("enrichment-chamber")).length'), 12);
  run(`restore({version:3,rooms:[{id:1,size:"1x1",x:48,y:32}],
    placements:[{id:2,slug:"enrichment-chamber",x:50,y:34,rotation:0,recipe:"Enriched Cobalt Ore Enriched Ore"}],belts:[]})`);
  assert.equal(run("recipeForPlacement(placements[0]).machine"), "enrichment-chamber");
});

test("build cost totals placed machines, belt tiles by tier, and underground pairs", async () => {
  const { run } = await app();
  assert.equal(run('document.getElementById("build-cost").textContent'), "Nothing placed");
  run(`restore({version:3,rooms:[{id:1,size:"2x2",x:32,y:32}],
    placements:[{id:2,slug:"assembler",x:36,y:36,rotation:0},{id:3,slug:"refinery",x:44,y:36,rotation:0},
      {id:4,slug:"research",x:50,y:36,rotation:0}],
    belts:[{id:5,cells:[{x:36,y:50},{x:37,y:50},{x:38,y:50}]},{id:6,tier:2,cells:[{x:36,y:52},{x:37,y:52}]},
      {id:7,kind:"underground",cells:[{x:40,y:50},{x:44,y:50}]}]})`);
  const { totals, unknown, pairs } = JSON.parse(run(
    "const c=buildCostSummary();JSON.stringify({totals:Object.fromEntries(c.totals),unknown:Object.fromEntries(c.unknown),pairs:c.pairs})"));
  assert.deepEqual(totals, { "Lightweight Frames": 7, "Capacitor": 2, "Basic Motor": 13, "Magnetic Coils": 5, "Servomotor": 2 });
  assert.deepEqual(unknown, { "Materials Research": 1 });
  assert.equal(pairs, 1);
  const el = 'document.getElementById("build-cost")';
  assert.equal(run(`${el}.children[0].textContent`), "3 machines · 5 belt tiles (Mk1 3, Mk2 2) · 1 underground pair");
  assert.equal(run(`${el}.children[1].children[0].textContent`), "Basic Motor ×13");
  assert.equal(run(`${el}.children[2].textContent`), "Cost unknown: Materials Research ×1");
});

test("splitter output ports keep the full hit area and double-click selects machines over ports", async () => {
  const { run, pointerAt } = await app();
  run(`restore({version:3,rooms:[{id:1,size:"1x1",x:32,y:32}],
    placements:[{id:2,slug:"splitter-mk-1",x:34,y:34,rotation:0},{id:3,slug:"assembler",x:38,y:34,rotation:0}],belts:[]})`);
  const hit = (x, y) => run(`JSON.stringify(portAtPoint({x:${x},y:${y}})?.key ?? null)`);
  assert.equal(hit(34 * 16 + 8, 552), "null");
  assert.equal(hit(34 * 16 + 11, 552), '"0,0,east"');
  assert.equal(hit(552, 34 * 16 + 1), '"0,0,north"');
  const [px, py] = JSON.parse(run(`(() => { const p = placementPorts(getMachine("assembler"))[0];
    const o = {north:[0,-0.4],east:[0.4,0],south:[0,0.4],west:[-0.4,0]}[p.side];
    return JSON.stringify([(38 + p.x + 0.5 + o[0]) * 16, (34 + p.y + 0.5 + o[1]) * 16]); })()`));
  assert.notEqual(run(`portAtPoint({x:${px},y:${py}})`), null);
  pointerAt("pointerdown", px, py); pointerAt("pointerup", px, py);
  pointerAt("pointerdown", px, py); pointerAt("pointerup", px, py);
  pointerAt("dblclick", px, py);
  assert.equal(run('JSON.stringify(selected)'), '{"type":"machine","id":3}');
  assert.equal(run("placements[1].disabledPorts"), undefined);
});

test("double-clicking a room names it, draws a watermark, and persists the name", async () => {
  const { run, pointer } = await app();
  run(`Object.assign(document.getElementById("room-name-dialog"),{
      showModal(){this.open=true;}, close(value){this.open=false;if(value!==undefined)this.returnValue=value;this.listeners.close?.();}
    });
    document.getElementById("room-name-input").select=()=>{};
    restore({version:3,rooms:[{id:1,size:"1x1",x:32,y:32}],placements:[],belts:[]});
    setTool({type:"select"});`);
  pointer("dblclick", 36, 36);
  assert.equal(run('document.getElementById("room-name-dialog").open'), true);
  run(`document.getElementById("room-name-input").value="  Hull   plating ";
    document.getElementById("room-name-form").listeners.submit({preventDefault(){}})`);
  assert.equal(run("rooms[0].name"), "Hull plating");
  assert.match(run(`document.getElementById("selection-details").textContent`), /^“Hull plating” — /);
  assert.equal(run("serialize().rooms[0].name"), "Hull plating");
  assert.throws(() => run(`restore({version:3,rooms:[{id:1,size:"1x1",x:32,y:32,name:5}],placements:[],belts:[]})`), /Invalid room name/);
  run(`restore({version:3,rooms:[{id:1,size:"1x1",x:32,y:32,name:"  "}],placements:[],belts:[]})`);
  assert.equal(run('"name" in rooms[0]'), false);
});

test("the room name dialog deletes empty rooms but protects contents and connections", async () => {
  const { run, pointer } = await app();
  run(`roomNameDialog.showModal = () => { roomNameDialog.open = true; };
    roomNameDialog.close = () => { roomNameDialog.open = false; };
    roomNameInput.select = () => {};
    restore({version:3,rooms:[{id:1,size:"1x1",x:16,y:32},{id:2,size:"1x1",x:32,y:32},
      {id:3,size:"1x1",x:48,y:32}],placements:[{id:4,slug:"container",x:18,y:34,rotation:0}],belts:[]})`);
  pointer("dblclick", 22, 38);
  assert.equal(run("roomNameDelete.hidden"), true);
  assert.match(run("roomNameDeleteStatus.textContent"), /supports machines or belts/);
  run('document.getElementById("room-name-cancel").listeners.click()');
  pointer("dblclick", 38, 38);
  assert.equal(run("roomNameDelete.hidden"), false);
  assert.equal(run("roomNameDelete.disabled"), true);
  assert.match(run("roomNameDeleteStatus.textContent"), /connects other rooms/);
  run('document.getElementById("room-name-cancel").listeners.click()');
  pointer("dblclick", 54, 38);
  assert.equal(run("roomNameDelete.disabled"), false);
  run("roomNameDelete.listeners.click()");
  assert.equal(run("roomNameDialog.open"), false);
  assert.equal(run("rooms.map(room=>room.id).join(',')"), "1,2");
  assert.equal(run("placements[0].id"), 4);
});

test("the room name dialog checks every elevator level and removes an empty shaft together", async () => {
  const { run, pointer } = await app();
  run(`roomNameDialog.showModal = () => { roomNameDialog.open = true; };
    roomNameDialog.close = () => { roomNameDialog.open = false; };
    roomNameInput.select = () => {};
    restore({version:3,rooms:[{id:1,size:"elevator",x:48,y:32}],placements:[],belts:[]});
    addLevel();
    belts.push({id:nextId++,cells:[{x:48,y:37}]});
    switchLevel(0)`);
  pointer("dblclick", 55, 39);
  assert.equal(run("roomNameDelete.hidden"), true);
  assert.match(run("roomNameDeleteStatus.textContent"), /belts on Level 1/);
  run(`document.getElementById("room-name-cancel").listeners.click();
    switchLevel(1); selected={type:"belt",id:belts[0].id}; deleteSelected(); switchLevel(0)`);
  pointer("dblclick", 55, 39);
  assert.equal(run("roomNameDelete.textContent"), "Delete elevator");
  assert.equal(run("roomNameDelete.hidden"), false);
  assert.equal(run("roomNameDelete.disabled"), false);
  assert.match(run("roomNameDeleteStatus.textContent"), /every level/);
  run("roomNameDelete.listeners.click()");
  assert.equal(run("roomNameDialog.open"), false);
  assert.equal(run("projectLevels().length"), 2);
  assert.equal(run("projectLevels().every(level=>level.rooms.length===0)"), true);
});

const MOCK_IMPORT_DIALOG = `Object.assign(roomImportDialog,{showModal(){this.open=true;},
  close(value){this.open=false;if(value!==undefined)this.returnValue=value;this.listeners.close?.();}});`;

test("layout import keeps a loading dialog open until the layout is loaded", async () => {
  const { run } = await app();
  run(`${MOCK_IMPORT_DIALOG}
    globalThis.importingLayout=document.getElementById("import-file").listeners.change({target:{
    files:[{name:"big.json",text:()=>new Promise(resolve=>globalThis.releaseLayout=resolve)}],value:"big.json"}})`);
  assert.equal(run("roomImportDialog.open"), true);
  assert.equal(run('document.getElementById("room-import-title").textContent'), "Importing layout…");
  assert.equal(run('document.getElementById("room-import-actions").hidden'), true);
  assert.equal(run('document.getElementById("room-import-spinner").hidden'), false);
  assert.match(run("statusEl.textContent"), /Loading “big\.json”/);
  await run(`releaseLayout(JSON.stringify({version:3,rooms:[{id:7,size:"2x2",x:48,y:32}],placements:[],belts:[]}));
    importingLayout`);
  assert.equal(run("roomImportDialog.open"), false);
  assert.equal(run("rooms[0].id"), 7);
  assert.equal(run("statusEl.textContent"), "Layout imported");

  await run(`globalThis.importingLayout=document.getElementById("import-file").listeners.change({target:{
    files:[{name:"bad.json",text:async()=>"{"}],value:"bad.json"}});importingLayout`);
  assert.equal(run("roomImportDialog.open"), false);
  assert.match(run("statusEl.textContent"), /Import failed/);
  assert.equal(run("rooms[0].id"), 7);
});

test("reset restores the starter rooms after clearing", async () => {
  const { run } = await app();
  const starter = run("JSON.stringify(serialize())");
  run('document.getElementById("clear").listeners.click()');
  assert.equal(run("rooms.length"), 0);
  await run('document.getElementById("reset").listeners.click()');
  assert.equal(run("JSON.stringify(serialize())"), starter);
  assert.deepEqual(JSON.parse(run("JSON.stringify(rooms.map(room=>room.size))")), ["1x1", "dock", "control-center"]);
  assert.match(run("statusEl.textContent"), /reset/i);
});

test("room files export the selected room and replace an empty selected room in place", async () => {
  const { run } = await app();
  run(MOCK_IMPORT_DIALOG);
  assert.equal(run('document.getElementById("room-import").disabled'), true);
  assert.equal(run('document.getElementById("room-export").disabled'), true);
  run(`restore({version:3,rooms:[{id:1,size:"1x1",x:32,y:32,name:"Plates"},
      {id:5,size:"1x1",x:48,y:32}],
      placements:[{id:2,slug:"assembler",x:34,y:34,rotation:0,recipe:"Hull Plate Titanium Crafting",disabledPorts:["0,1,west"]}],
      belts:[{id:3,tier:2,cells:[{x:40,y:35},{x:41,y:35},{x:42,y:35,direction:1}]}]});
    selected={type:"room",id:1};updateDetails();
    globalThis.downloads=[]; globalThis.URL={createObjectURL(blob){globalThis.roomBlob=blob;return "blob:room";},revokeObjectURL(){}};
    globalThis.setTimeout=callback=>callback();
    globalThis.originalCreateElement=document.createElement;
    document.createElement=()=>({click(){downloads.push(this.download);}});
    document.getElementById("room-export").listeners.click()`);
  assert.equal(run('document.getElementById("room-import").disabled'), false);
  assert.equal(run("downloads[0]"), "plates.room.json");
  const exported = JSON.parse(await run("roomBlob.text()"));
  assert.equal(run(`parseRoomTemplate(${JSON.stringify(exported)}).placements.length`), 1);
  assert.deepEqual(exported.placements[0], { slug: "assembler", x: 2, y: 2, rotation: 0,
    recipe: "Hull Plate Titanium Crafting", disabledPorts: ["0,1,west"] });
  run(`document.createElement=originalCreateElement;
    selected={type:"room",id:5};updateDetails();
    document.getElementById("room-import-file").click=()=>{};
    document.getElementById("room-import").listeners.click()`);
  run(`globalThis.releaseExported=null;
    globalThis.importing=document.getElementById("room-import-file").listeners.change({target:{
    files:[{name:"plates.room.json",text:()=>new Promise(resolve=>releaseExported=resolve)}],value:"room.json"}})`);
  assert.equal(run("roomImportDialog.open"), true);
  assert.equal(run('document.getElementById("room-import-actions").hidden'), true);
  assert.match(run('document.getElementById("room-import-warning").textContent'), /Loading “plates\.room\.json”/);
  assert.match(run("statusEl.textContent"), /Loading/);
  assert.equal(run("rooms[1].name"), undefined);
  await run(`releaseExported(${JSON.stringify(JSON.stringify(exported))});importing`);
  assert.equal(run("rooms.length"), 2);
  assert.equal(run("rooms[1].id"), 5);
  assert.equal(run("rooms[1].name"), "Plates");
  assert.equal(run("placements.length"), 2);
  assert.equal(run("placements[1].x"), 50);
  assert.equal(run("placements[1].recipe"), "Hull Plate Titanium Crafting");
  assert.equal(run("belts[1].tier"), 2);
  assert.equal(run("belts[1].cells[2].direction"), 1);
  assert.equal(run("roomImportDialog.open"), false);
  assert.match(run("statusEl.textContent"), /Room replaced/);
  assert.equal(run("selected.id"), 5);
  run('setTool({type:"select"})');
  assert.equal(run('document.getElementById("room-import").disabled'), true);
  assert.equal(run('document.getElementById("room-export").disabled'), true);
  assert.throws(() => run(`parseRoomTemplate({format:"main-sequence-room",version:1,name:"Bad",room:{size:"1x1",rotation:0},
    placements:[{slug:"assembler",x:-3,y:0,rotation:0}],belts:[]})`), /do not fit/);
});

test("occupied room imports confirm before deleting contents and cancellation preserves the layout", async () => {
  const { run } = await app();
  run(`${MOCK_IMPORT_DIALOG}
    document.getElementById("room-import-file").click=()=>{};
    restore({version:3,rooms:[{id:1,size:"1x1",x:32,y:32}],
      placements:[{id:2,slug:"container",x:34,y:34,rotation:0}],
      belts:[{id:3,cells:[{x:40,y:40}]}]});
    selected={type:"room",id:1};updateDetails();
    globalThis.replacement={format:"main-sequence-room",version:1,name:"Empty room",
      room:{size:"1x1",rotation:0},placements:[],belts:[]}`);
  const before = run("JSON.stringify(serialize())");
  const readFile = () => run(`document.getElementById("room-import-file").listeners.change({target:{
    files:[{text:async()=>JSON.stringify(replacement)}],value:"room.json"}})`);
  run('document.getElementById("room-import").listeners.click()');
  await readFile();
  assert.equal(run("roomImportDialog.open"), true);
  assert.equal(run('document.getElementById("room-import-actions").hidden'), false);
  assert.match(run('document.getElementById("room-import-warning").textContent'), /1 machine.*1 belt/);
  assert.equal(run("JSON.stringify(serialize())"), before);
  run('window.listeners.keydown({key:"Delete",preventDefault(){throw new Error("Keyboard edits must be blocked")}})');
  run('document.getElementById("room-import-cancel").listeners.click()');
  assert.equal(run("JSON.stringify(serialize())"), before);
  assert.match(run("statusEl.textContent"), /cancelled/);
  run('document.getElementById("room-import").listeners.click()');
  await readFile();
  run(`globalThis.requestAnimationFrame=callback=>{globalThis.paintLoading={
      open:roomImportDialog.open,actions:document.getElementById("room-import-actions").hidden,
      text:document.getElementById("room-import-warning").textContent};callback();};
    globalThis.setTimeout=callback=>callback();
    globalThis.escape={defaultPrevented:false,preventDefault(){this.defaultPrevented=true;}};
    globalThis.submitting=document.getElementById("room-import-form").listeners.submit({preventDefault(){}})`);
  assert.equal(run("escape.defaultPrevented||(roomImportDialog.listeners.cancel(escape),escape.defaultPrevented)"), true);
  await run("submitting");
  assert.deepEqual(JSON.parse(run("JSON.stringify(paintLoading)")),
    { open: true, actions: true, text: "Loading “Empty room” into the selected room…" });
  assert.equal(run("roomImportDialog.open"), false);
  assert.equal(run("rooms[0].id"), 1);
  assert.equal(run("placements.length+belts.length"), 0);
});

test("room replacement rejects invalid fits, crossing belts, and stale asynchronous targets atomically", async () => {
  const { run } = await app();
  run(`${MOCK_IMPORT_DIALOG}
    restore({version:3,rooms:[{id:1,size:"1x1",x:32,y:32},{id:2,size:"1x1",x:48,y:32}],
    placements:[],belts:[{id:3,cells:[{x:47,y:39},{x:48,y:39}]}]});
    selected={type:"room",id:1};
    globalThis.emptyTemplate={format:"main-sequence-room",version:1,name:"Empty",
      room:{size:"1x1",rotation:0},placements:[],belts:[]}`);
  let before = run("JSON.stringify(serialize())");
  assert.throws(() => run("applyRoomImport(roomImportTarget(),emptyTemplate)"), /crossing the room boundary/);
  assert.equal(run("JSON.stringify(serialize())"), before);
  run('belts=[]');
  before = run("JSON.stringify(serialize())");
  assert.throws(() => run('applyRoomImport(roomImportTarget(),{...emptyTemplate,room:{size:"2x2",rotation:0}})'), /overlapping/);
  assert.equal(run("JSON.stringify(serialize())"), before);
  run(`document.getElementById("room-import-file").click=()=>{};
    document.getElementById("room-import").listeners.click();
    globalThis.releaseRoomFile=null;
    globalThis.readingRoom=document.getElementById("room-import-file").listeners.change({target:{
      files:[{text:()=>new Promise(resolve=>releaseRoomFile=resolve)}],value:"room.json"}});
    selected={type:"room",id:2};
    releaseRoomFile(JSON.stringify(emptyTemplate))`);
  await run("readingRoom");
  assert.match(run("statusEl.textContent"), /selection or layout changed/);
  assert.equal(run("roomImportDialog.open"), false);
  assert.equal(run("JSON.stringify(serialize())"), before);
});

test("room imports keep elevator shafts aligned and preserve other levels' supported items", async () => {
  const { run } = await app();
  run(`restore({version:3,rooms:[{id:1,size:"1x1",x:48,y:32}],placements:[],belts:[]});
    addLevel();switchLevel(0);selected={type:"room",id:1};
    globalThis.liftTemplate={format:"main-sequence-room",version:1,name:"Lift",
      room:{size:"elevator",rotation:1},placements:[],belts:[]};
    applyRoomImport(roomImportTarget(),liftTemplate)`);
  assert.equal(run("projectLevels().every(level=>level.rooms.length===1&&level.rooms[0].size==='elevator'&&level.rooms[0].rotation===1)"), true);
  run(`switchLevel(1);belts.push({id:nextId++,cells:[{x:48,y:37}]});
    switchLevel(0);selected={type:"room",id:1};
    globalThis.normalTemplate={...liftTemplate,room:{size:"1x1",rotation:0}}`);
  const before = run("JSON.stringify(serialize())");
  assert.throws(() => run("applyRoomImport(roomImportTarget(),normalTemplate)"), /Invalid belt/);
  assert.equal(run("JSON.stringify(serialize())"), before);
});

test("spaceport expansions snap to full-block dock-end slots, chain, and cannot orphan", async () => {
  const { run, pointer } = await app();
  for (let rotation = 0; rotation < 4; rotation++) {
    run(`restore({version:3,rooms:[{id:1,size:"spaceport",x:48,y:32,rotation:${rotation}}],placements:[],belts:[]});
      setTool({type:"room",size:"spaceport-expansion"})`);
    const sites = rotation % 2 ? [[48, 16], [48, 48], [48, 0], [48, 64]] : [[32, 32], [64, 32], [16, 32], [80, 32]];
    for (const [x, y] of sites) {
      pointer("pointerdown", x + 1, y + 1);
      assert.equal(run(`rooms.some(room=>isSpaceportExpansion(room)&&room.x===${x}&&room.y===${y}&&room.rotation===${rotation})`), true);
    }
    assert.equal(run("rooms.length"), 5);
    assert.equal(run("rooms.slice(1,3).every(room=>roomsConnect(rooms[0],room))"), true);
    assert.equal(run("roomsConnect(rooms[1],rooms[3])&&roomsConnect(rooms[2],rooms[4])"), true);
    assert.equal(run("roomsConnect(rooms[1],rooms[2])"), false);
    assert.equal(run("canPlace(getMachine('container'),52,36)"), false);
    assert.equal(run("canPlace(getMachine('container'),rooms[3].x+2,rooms[3].y+2)"), false);
    const before = run("JSON.stringify(serialize())");
    run("restore(serialize())");
    assert.equal(run("JSON.stringify(serialize())"), before);
    for (const target of ["1", "rooms[1].id"]) {
      run(`selected={type:"room",id:${target}};deleteSelected()`);
      assert.equal(run("JSON.stringify(serialize())"), before);
    }
    run('selected={type:"room",id:rooms[3].id};deleteSelected()');
    assert.equal(run("rooms.length"), 4);
  }
  assert.throws(() => run('restore({version:3,rooms:[{id:1,size:"spaceport-expansion",x:32,y:32}],placements:[],belts:[]})'), /not connected/);
  assert.throws(() => run(`restore({version:3,rooms:[{id:1,size:"spaceport-expansion",x:32,y:32},
    {id:2,size:"spaceport-expansion",x:48,y:32}],placements:[],belts:[]})`), /not connected/);
  assert.throws(() => run(`restore({version:3,rooms:[{id:1,size:"spaceport",x:48,y:32},
    {id:2,size:"spaceport-expansion",x:32,y:32,rotation:2}],placements:[],belts:[]})`), /not connected/);
  assert.equal(run('roomsConnect({size:"spaceport-expansion",x:32,y:32},{size:"1x1",x:48,y:32})'), false);
});

test("spaceports show their extra crane and expansions in both views without belt ports", async () => {
  const { run } = await app();
  run(`restore({version:3,rooms:[{id:1,size:"spaceport",x:48,y:32},
    {id:2,size:"spaceport-expansion",x:32,y:32}],placements:[],belts:[]});
    globalThis.nodes=node=>[node,...node.children.flatMap(nodes)]`);
  for (const source of ["symbols", "isoView"]) {
    run(source === "symbols" ? "draw()" : "setIsometric(true)");
    assert.equal(run(`nodes(${source}).filter(node=>node.attributes["data-symbol"]==="spaceport-crane").length`), 1);
    assert.equal(run(`nodes(${source}).filter(node=>node.attributes["data-symbol"]==="spaceport-expansion").length`), 1);
    assert.equal(run(`nodes(${source}).filter(node=>node.attributes["data-symbol"]==="dock-arrow").length`), 0);
  }
});

test("spaceport expansions continue the full-width port dock and leave the ship area clear", async () => {
  const { run } = await app();
  run(`restore({version:3,rooms:[{id:1,size:"spaceport",x:48,y:32},
    {id:2,size:"spaceport-expansion",x:32,y:32},
    {id:3,size:"spaceport-expansion",x:64,y:32}],placements:[],belts:[]});
    globalThis.nodes=node=>[node,...node.children.flatMap(nodes)];
    globalThis.referenceDock=document.createElementNS("http://www.w3.org/2000/svg","g");
    drawDockDetails(referenceDock,"");
    globalThis.referenceShip=JSON.stringify(nodes(referenceDock).find(node=>node.attributes["data-symbol"]==="ship"))`);
  for (const source of ["symbols", "isoView"]) {
    run(source === "symbols" ? "draw()" : "setIsometric(true)");
    assert.equal(run(`JSON.stringify(nodes(${source}).find(node=>node.attributes["data-symbol"]==="ship"))`),
      run("referenceShip"));
  }
  const topOutline = id => JSON.parse(run(`JSON.stringify(
    nodes(isoView).find(node=>node.attributes["data-room"]==="${id}").children
      .filter(node=>node.tagName==="polygon").at(-1).attributes.points
      .split(" ").map(point=>{
        const [u,v]=point.split(",").map(Number);
        return [(u/(16*0.866)+v/8)/2,(v/8-u/(16*0.866))/2].map(n=>Math.round(n*100)/100);
      }))`));
  const portOutline = topOutline(1);
  const dock = portOutline.filter(([, y]) => y <= 36.5);
  assert.equal(Math.min(...dock.map(([x]) => x)), 48);
  assert.equal(Math.max(...dock.map(([x]) => x)), 64);
  const shipArea = portOutline.filter(([, y]) => y >= 39.2);
  assert.equal(Math.min(...shipArea.map(([x]) => x)), 50.5);
  assert.equal(Math.max(...shipArea.map(([x]) => x)), 61.5);
  for (const id of [2, 3]) {
    const expansion = topOutline(id);
    assert.equal(Math.min(...expansion.map(([, y]) => y)), 33);
    assert.equal(Math.max(...expansion.map(([, y]) => y)), 36.5);
    assert.equal(Math.max(...expansion.map(([x]) => x)) - Math.min(...expansion.map(([x]) => x)), 16);
  }
});

test("station view stacks every level read-only and opens a level for editing", async () => {
  const { run } = await app();
  run(`restore({version:3,rooms:[{id:1,size:"1x1",x:48,y:32}],
    placements:[{id:2,slug:"belt-balancer-mk-1",x:56,y:38,rotation:1}],
    belts:[{id:3,cells:[{x:52,y:38},{x:53,y:38},{x:54,y:38},{x:55,y:38}]}]});
    placeRoom({size:"elevator",x:64,y:32,rotation:0});addLevel();placeRoom({size:"1x1",x:80,y:32,rotation:0});
    switchLevel(0);selected={type:"room",id:1};
    document.getElementById("iso-toggle").listeners.click();
    globalThis.levelGroups=()=>document.getElementById("iso-view").children.filter(n=>n.tagName==="g"&&n.attributes["data-level"]);
    globalThis.isoCount=(group,kind)=>{let n=0;const walk=node=>{if(node.attributes?.["data-iso"]===kind)n++;node.children?.forEach(walk)};walk(group);return n}`);
  assert.equal(run("isoMode"), true);
  assert.equal(run('document.querySelector(".canvas-wrap").hidden'), true);
  assert.equal(run('document.getElementById("iso-wrap").hidden'), false);
  assert.equal(run("selected"), null);
  assert.deepEqual(JSON.parse(run('JSON.stringify(levelGroups().map(g=>g.attributes["data-level"]))')), ["0", "1"]);
  assert.equal(run('isoCount(levelGroups()[0],"room")'), 1);
  assert.equal(run('isoCount(levelGroups()[0],"machine")'), 0);
  assert.equal(run('isoCount(levelGroups()[0],"belt")'), 0);
  assert.equal(run('isoCount(levelGroups()[0],"shaft")'), 0);
  assert.equal(run('isoCount(levelGroups()[1],"elevator")'), 1);
  assert.equal(run('isoCount(levelGroups()[1],"shaft")'), 1);
  const viewBox = run('document.getElementById("iso-view").attributes.viewBox');
  run('document.getElementById("iso-turn").listeners.click()');
  assert.notEqual(run('document.getElementById("iso-view").attributes.viewBox'), viewBox);
  run('const s=document.getElementById("iso-spacing");s.value="20";s.listeners.input({target:s})');
  assert.equal(run("isoSpacing"), 20);
  run('const f=document.getElementById("iso-fade");f.checked=true;f.listeners.change({target:f})');
  assert.equal(run('levelGroups()[1].attributes.opacity'), "0.2");
  const before = run("JSON.stringify(serialize())");
  run('selected={type:"room",id:1};window.listeners.keydown({key:"Delete",preventDefault(){}});window.listeners.keydown({key:"r",preventDefault(){}})');
  assert.equal(run("JSON.stringify(serialize())"), before);
  run("levelGroups()[1].listeners.click()");
  assert.equal(run("isoMode"), false);
  assert.equal(run("activeLevelId"), 1);
  assert.equal(run('document.querySelector(".canvas-wrap").hidden'), false);
  assert.equal(run('document.getElementById("iso-wrap").hidden'), true);
  assert.equal(run("JSON.stringify(serialize())"), before.replace('"activeLevel":0', '"activeLevel":1'));
});

test("station view gives both mining tiers rounded hulls and drone details in every orientation", async () => {
  const { run } = await app();
  const hullSpans = [];
  for (const tier of [1, 2]) {
    for (let rotation = 0; rotation < 4; rotation++) {
      run(`restore({version:3,rooms:[{id:1,size:"mining-drones-mk-${tier}",x:48,y:32,rotation:${rotation}}],
        placements:[],belts:[]});isoTurn=0;setIsometric(true)`);
      const before = run("JSON.stringify(serialize())");
      for (let turn = 0; turn < 4; turn++) {
        run(`globalThis.slab=isoView.children[0].children.find(node=>node.attributes["data-room"]==="1");
          globalThis.hull=slab.children.filter(node=>node.tagName==="polygon").at(-1);
          globalThis.details=slab.children.find(node=>node.attributes["data-symbol"]==="mining-drone-bay")`);
        const points = run("hull.attributes.points").split(" ").map(p => p.split(",").map(Number));
        assert.ok(points.length > 20);
        assert.equal(run("details.attributes['data-tier']"), String(tier));
        assert.equal(run('details.children.filter(node=>node.attributes["data-symbol"]==="mining-drone").length'), 2);
        assert.match(run("details.attributes.transform"), /^matrix\(/);
        if (rotation === 0 && turn === 0) {
          assert.deepEqual(points.slice(0, 2), [[291, 680], [374.1, 728]]);
          hullSpans.push(Math.max(...points.map(p => p[0])) - Math.min(...points.map(p => p[0])));
        }
        run('document.getElementById("iso-turn").listeners.click()');
      }
      assert.equal(run("JSON.stringify(serialize())"), before);
    }
  }
  assert.ok(hullSpans[1] > hullSpans[0], "Mk2 has a longer visible hull");
});

test("station view extrudes the dock and control center outlines with aligned entrances", async () => {
  const { run } = await app();
  const before = run("JSON.stringify(serialize())");
  run("setIsometric(true)");
  for (const [turn, entrancePoints] of [
    [0, [[59, 32], [53, 32], [53, 48], [59, 48]]],
    [1, [[64, 59], [64, 53], [48, 53], [48, 59]]]
  ]) {
    const slabs = [1, 2, 3].map(id => run(`isoView.children[0].children.find(node=>node.attributes["data-room"]==="${id}")`));
    const polygonPoints = node => node.attributes.points.split(" ").map(p => p.split(",").map(Number));
    const [regular, dock, control] = slabs.map(slab => polygonPoints(slab.children.filter(node => node.tagName === "polygon").at(-1)));
    assert.equal(regular.length, 4);
    assert.ok(dock.length > 4);
    assert.ok(control.length > dock.length);
    assert.deepEqual([...dock.slice(0, 2), ...control.slice(0, 2)], entrancePoints.map(([x, y]) =>
      [Number(((x - y) * 16 * 0.866).toFixed(1)), (x + y) * 8]), `entrances at camera turn ${turn}`);
    const sideHeight = slab => {
      const [, [, topY], [, bottomY]] = polygonPoints(slab.children[0]);
      return bottomY - topY;
    };
    for (const [slab, symbol] of [[slabs[1], "dock"], [slabs[2], "control-center"]]) {
      assert.ok(Math.abs(sideHeight(slab) - sideHeight(slabs[0])) < 0.1);
      assert.match(slab.children.find(node => node.attributes["data-symbol"] === symbol).attributes.transform, /^matrix\(/);
    }
    run('document.getElementById("iso-turn").listeners.click()');
  }
  assert.equal(run("JSON.stringify(serialize())"), before);
});
