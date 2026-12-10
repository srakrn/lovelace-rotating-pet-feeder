(async () => {
  const results = document.querySelector("#results");
  const test = async (name, run) => {
    await run();
    results.textContent += `PASS ${name}\n`;
  };
  const equal = (actual, expected) => {
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      throw new Error(`Expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
    }
  };
  const entity = (id) => `input_text.feeder_${id}`;
  const setValue = (id, value) => ["input_text", "set_value", { value }, { entity_id: entity(id) }];
  const flush = async () => { await Promise.resolve(); await Promise.resolve(); };
  const setup = (overrides = {}, width) => {
    const config = {
      position_entity: "sensor.feeder_position",
      cw_action: "button.feeder_cw",
      ccw_action: "input_button.feeder_ccw",
      contents_entities: Array.from({ length: 6 }, (_, i) => entity(i + 1)),
      ...overrides,
    };
    const card = document.createElement("rotating-pet-feeder");
    if (width) card.style.width = width;
    card.setConfig(config);
    document.body.append(card);
    const states = {
      [config.position_entity]: { state: "1" },
      "button.feeder_cw": { state: "unknown" },
      "input_button.feeder_ccw": { state: "unknown" },
    };
    config.contents_entities.forEach((id, i) => {
      states[id] = { state: `Food ${i + 1}`, attributes: { min: 0, max: 32 } };
    });
    const calls = [];
    const hass = { states, callService: async (...args) => { calls.push(args); } };
    const update = () => { card.hass = { ...hass }; };
    const state = (id, value) => {
      if (value === undefined) delete states[id];
      else states[id] = { ...states[id], state: String(value) };
      update();
    };
    const root = card.shadowRoot;
    update();
    return {
      card, calls, hass, root, update, state,
      position: (value) => state(config.position_entity, value),
      button: (id) => root.getElementById(id),
      slots: () => [...root.querySelectorAll(".compartment")],
      exposed: () => [...root.querySelectorAll('[aria-current="true"]')].map((node) => `Compartment ${node.querySelector(".number > span").textContent}`),
      contents: () => [...root.querySelectorAll(".compartment .food")].map((node) => node.textContent),
      finishMotion: () => root.getElementById("compartments").getAnimations({ subtree: true }).forEach((motion) => motion.finish()),
    };
  };

  try {
    await test("bundle registers the Lovelace element and renders one compartment per helper", () => {
      const card = setup();
      equal(window.customCards[0].type, "rotating-pet-feeder");
      equal(card.slots().length, 6);
      equal(card.exposed(), ["Compartment 1"]);
      equal(card.contents()[0], "Food 1");
      equal(getComputedStyle(card.slots()[0]).borderTopWidth, "4px");
      equal(getComputedStyle(card.slots()[1]).borderTopWidth, "2px");
    });
    await test("the exposed compartment is at 6 o'clock and CW/CCW numbering mirrors the ring", () => {
      for (const direction of ["cw", "ccw"]) {
        const card = setup({ numbering_direction: direction, view: "tray" }, "320px");
        card.position(6);
        card.finishMotion();
        const boxes = card.slots().map((slot) => slot.getBoundingClientRect());
        const tray = card.root.querySelector(".tray").getBoundingClientRect();
        const x = (box) => (box.left + box.right) / 2;
        equal(Math.abs(tray.width - tray.height) < 1, true);
        equal(Math.abs(x(boxes[5]) - x(tray)) < 1, true);
        const opening = card.button("opening").getBoundingClientRect();
        equal(Math.abs(x(opening) - x(tray)) < 1, true);
        equal(opening.top >= tray.bottom, true);
        equal(boxes[5].bottom === Math.max(...boxes.map((box) => box.bottom)), true);
        equal(direction === "cw" ? x(boxes[0]) < x(tray) : x(boxes[0]) > x(tray), true);
        equal(direction === "cw" ? x(boxes[4]) > x(tray) : x(boxes[4]) < x(tray), true);
        for (const [index, a] of boxes.entries()) {
          equal(boxes.slice(index + 1).some((b) => (
            a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top
          )), false);
        }
        card.position(1);
        card.finishMotion();
        equal(card.slots()[0].getBoundingClientRect().bottom, boxes[5].bottom);
        equal(card.button("opening").getBoundingClientRect().top, opening.top);
        equal(card.contents(), ["Food 1", "Food 2", "Food 3", "Food 4", "Food 5", "Food 6"]);
        card.position("unknown");
        const bottoms = card.slots().map((slot) => slot.getBoundingClientRect().bottom);
        equal(bottoms.filter((bottom) => Math.abs(bottom - Math.max(...bottoms)) < 1).length, 2);
      }
    });
    await test("one tap opens the editor; Set as exposed updates only the HA position and preserves drafts", async () => {
      const positionEntity = "input_number.feeder_position";
      const card = setup({ position_entity: positionEntity });
      const contents = card.contents();
      card.position("unknown");
      card.slots()[3].click();
      equal(card.button("editor").hidden, false);
      equal(card.button("contents-form").contains(card.button("set-position")), false);
      equal(card.button("position-correction").hidden, false);
      equal(card.button("correction-help").textContent.includes("does not rotate"), true);
      equal(card.root.activeElement, card.button("contents"));
      equal(card.button("contents").value, "Food 4");
      equal(card.calls, []);
      card.button("contents").value = "Unsaved refill";
      card.button("set-position").click();
      await flush();
      equal(card.calls, [["input_number", "set_value", { value: 4 }, { entity_id: positionEntity }]]);
      equal(card.exposed(), []);
      equal(card.button("fed").disabled, true);
      card.position("4.0");
      equal(card.exposed(), ["Compartment 4"]);
      equal(card.contents(), contents);
      equal(card.button("contents").value, "Unsaved refill");
      equal(card.button("set-position").disabled, true);
      card.slots()[1].click();
      equal(card.button("contents").value, "Food 2");
      card.button("empty").click();
      await flush();
      equal(card.calls, [
        ["input_number", "set_value", { value: 4 }, { entity_id: positionEntity }],
        setValue(2, "Empty"),
      ]);
      equal(card.exposed(), ["Compartment 4"]);
    });
    await test("Set as exposed calls the configured script with the selected compartment", async () => {
      const script = "script.set_feeder_position";
      const card = setup({ set_position_action: script });
      card.slots()[4].click();
      equal(card.button("set-position").disabled, true);
      equal(card.button("save").disabled, false);
      card.state(script, "off");
      card.button("set-position").click();
      await flush();
      equal(card.calls, [["script", "set_feeder_position", { position: 5 }, undefined]]);
      equal(card.exposed(), ["Compartment 1"]);
      card.position(5);
      equal(card.exposed(), ["Compartment 5"]);
      card.hass.callService = async () => { throw new Error("offline"); };
      card.update();
      card.slots()[0].click();
      card.button("set-position").click();
      await flush();
      equal(card.button("message").textContent, "Could not mark compartment 1 exposed: offline");
      equal(card.exposed(), ["Compartment 5"]);
    });
    await test("CW and CCW preview wraparound, call separate actions, and preserve contents", async () => {
      const card = setup();
      const contents = card.contents();
      card.button("cw").click();
      equal(card.exposed(), []);
      equal(card.slots()[5].parentElement.style.getPropertyValue("--y"), "1.000000");
      await flush();
      equal(card.exposed(), []);
      equal(card.button("fed").disabled, true);
      card.button("fed").click();
      card.position("6.0");
      equal(card.exposed(), ["Compartment 6"]);
      card.button("ccw").click();
      equal(card.slots()[0].parentElement.style.getPropertyValue("--y"), "1.000000");
      await flush();
      equal(card.exposed(), []);
      card.position(1);
      equal(card.exposed(), ["Compartment 1"]);
      equal(card.contents(), contents);
      equal(card.calls, [
        ["button", "press", {}, { entity_id: "button.feeder_cw" }],
        ["input_button", "press", {}, { entity_id: "input_button.feeder_ccw" }],
      ]);
    });
    await test("assumed tracking saves both turns to the helper without feeder feedback", async () => {
      const positionEntity = "input_number.feeder_position";
      const card = setup({ position_mode: "assumed", position_entity: positionEntity });
      const contents = card.contents();
      const record = (value) => ["input_number", "set_value", { value }, { entity_id: positionEntity }];
      card.button("cw").click();
      await flush();
      equal(card.calls, [["button", "press", {}, { entity_id: "button.feeder_cw" }], record(6)]);
      equal(card.button("fed").disabled, true);
      card.position(6);
      await flush();
      equal(card.exposed(), ["Compartment 6"]);
      equal(card.button("ccw").disabled, false);
      card.button("ccw").click();
      await flush();
      equal(card.calls.slice(2), [["input_button", "press", {}, { entity_id: "input_button.feeder_ccw" }], record(1)]);
      card.position(1);
      await flush();
      equal(card.exposed(), ["Compartment 1"]);
      equal(card.contents(), contents);
      card.button("fed").click();
      await flush();
      equal(card.calls.slice(4), [setValue(1, "Empty")]);
    });
    await test("assumed tracking recovers through manual alignment after a failed helper write", async () => {
      const positionEntity = "input_number.feeder_position";
      const card = setup({
        position_mode: "assumed", position_entity: positionEntity, contents_entities: [entity(1), entity(2), entity(3)],
      });
      card.position("unavailable");
      equal(card.button("cw").disabled, true);
      equal(card.button("fed").disabled, true);
      card.position(1);
      const callService = card.hass.callService;
      card.hass.callService = async (...args) => {
        await callService(...args);
        throw new Error("offline");
      };
      card.update();
      card.button("cw").click();
      await flush();
      equal(card.calls.length, 1);
      equal(card.exposed(), ["Compartment 1"]);
      card.hass.callService = async (...args) => {
        await callService(...args);
        if (args[0] === "input_number") throw new Error("write failed");
      };
      card.update();
      card.button("cw").click();
      await new Promise(requestAnimationFrame);
      equal(card.calls.at(-1), ["input_number", "set_value", { value: 3 }, { entity_id: positionEntity }]);
      equal(card.exposed(), []);
      equal(card.button("cw").disabled, true);
      equal(card.button("fed").disabled, true);
      card.hass.callService = callService;
      card.update();
      card.slots()[2].click();
      card.button("set-position").click();
      card.position(3);
      await new Promise(requestAnimationFrame);
      equal(card.exposed(), ["Compartment 3"]);
      equal(card.button("cw").disabled, false);
      equal(card.calls.slice(3), [["input_number", "set_value", { value: 3 }, { entity_id: positionEntity }]]);
      equal(card.contents(), ["Food 1", "Food 2", "Food 3"]);
    });
    await test("three helpers define a three-compartment tray; explicit actions preserve target and data", async () => {
      const card = setup({
        contents_entities: [entity(1), entity(2), entity(3)], title: "Kitchen feeder",
        cw_action: { action: "script.turn_on", target: { entity_id: "script.feeder" }, data: { variables: { step: 1 } } },
        ccw_action: { action: "script.feeder_ccw" },
      });
      equal(card.button("title").textContent, "Kitchen feeder");
      equal(card.slots().length, 3);
      card.position(3);
      equal(card.exposed(), ["Compartment 3"]);
      card.position(4);
      equal(card.exposed(), []);
      card.button("cw").click();
      await flush();
      card.button("ccw").click();
      await flush();
      equal(card.calls, [
        ["script", "turn_on", { variables: { step: 1 } }, { entity_id: "script.feeder" }],
        ["script", "feeder_ccw", {}, undefined],
      ]);
    });
    await test("failed rotations roll back the preview and never clear contents", async () => {
      const card = setup();
      const contents = card.contents();
      let reject;
      card.hass.callService = (...args) => {
        card.calls.push(args);
        return new Promise((_, fail) => { reject = fail; });
      };
      card.update();
      card.button("cw").click();
      equal(card.exposed(), []);
      equal(card.slots()[5].parentElement.style.getPropertyValue("--y"), "1.000000");
      equal(card.button("cw").disabled, true);
      equal(card.button("fed").disabled, true);
      card.button("ccw").click();
      card.button("fed").click();
      reject(new Error("offline"));
      await flush();
      equal(card.calls, [["button", "press", {}, { entity_id: "button.feeder_cw" }]]);
      equal(card.button("cw").disabled, false);
      equal(card.button("message").textContent, "Could not rotate clockwise: offline");
      equal(card.exposed(), ["Compartment 1"]);
      equal(card.slots()[0].parentElement.style.getPropertyValue("--y"), "1.000000");
      equal(card.contents(), contents);
    });
    await test("a different report or a timeout replaces the rotation preview", async () => {
      const card = setup({ contents_entities: [entity(1), entity(2), entity(3)] });
      card.button("cw").click();
      equal(card.slots()[2].parentElement.style.getPropertyValue("--y"), "1.000000");
      card.position(2);
      await flush();
      equal(card.exposed(), ["Compartment 2"]);
      equal(card.slots()[1].parentElement.style.getPropertyValue("--y"), "1.000000");

      let expire;
      const setTimeout = window.setTimeout;
      window.setTimeout = (callback, delay) => {
        equal(delay, 10000);
        expire = callback;
      };
      try {
        card.button("cw").click();
      } finally {
        window.setTimeout = setTimeout;
      }
      await flush();
      equal(card.exposed(), []);
      expire();
      equal(card.exposed(), ["Compartment 2"]);
      equal(card.button("message").textContent.includes("did not confirm"), true);
      equal(card.button("cw").disabled, false);
      card.position(1);
      equal(card.exposed(), ["Compartment 1"]);
    });
    await test("editing a non-exposed compartment survives HA updates and persists only that helper", async () => {
      const card = setup();
      card.slots()[2].click();
      equal(card.button("set-position").hidden, true);
      equal(card.button("position-correction").hidden, true);
      const input = card.button("contents");
      equal(card.root.activeElement, input);
      equal(input.value, "Food 3");
      input.value = "30 g <dry food>";
      card.position(2);
      equal(input.value, "30 g <dry food>");
      card.button("save").click();
      await flush();
      equal(card.calls, [setValue(3, "30 g <dry food>")]);
      equal(card.contents()[2], "Food 3");
      equal(card.root.activeElement, card.slots()[2]);
      card.state(entity(3), "30 g <dry food>");
      equal(card.contents()[2], "30 g <dry food>");
      equal(card.exposed(), ["Compartment 2"]);
      card.slots()[4].click();
      card.button("empty").click();
      await flush();
      equal(card.calls, [setValue(3, "30 g <dry food>"), setValue(5, "Empty")]);
    });
    await test("Fed clears only the confirmed compartment and waits for HA state", async () => {
      const card = setup();
      equal(card.button("fed").textContent, "Mark as fed");
      equal(card.button("fed").closest('[role="group"]'), null);
      equal(card.button("fed-help"), null);
      card.position(4);
      card.button("fed").click();
      await flush();
      equal(card.calls, [setValue(4, "Empty")]);
      equal(card.contents()[3], "Food 4");
      card.state(entity(4), "Empty");
      equal(card.contents(), ["Food 1", "Food 2", "Food 3", "Empty", "Food 5", "Food 6"]);
      equal(card.exposed(), ["Compartment 4"]);
    });
    await test("invalid positions disable Fed; missing contents are never treated as Empty", () => {
      const card = setup();
      for (const value of [undefined, "unknown", "unavailable", "", 0, 7, 1.5, "0x1", "1e0"]) {
        card.position(value);
        equal(card.exposed(), []);
        equal(card.button("fed").disabled, true);
        card.button("fed").click();
        equal(card.contents()[0], "Food 1");
      }
      equal(card.calls, []);
      card.position(1);
      for (const value of [undefined, "unavailable", "unknown", ""]) {
        card.state(entity(1), value);
        equal(card.contents()[0], "Contents unknown");
      }
      card.state(entity(1), undefined);
      equal(card.button("fed").disabled, true);
    });
    await test("narrow dashboards and large trays fall back to full-text list view with the same controls", async () => {
      const card = setup({}, "270px");
      const tray = card.button("compartments");
      const long = "Food description with a very long item " + "x".repeat(70);
      equal(tray.className, "list");
      equal(card.button("opening").hidden, true);
      equal(card.button("viewport").scrollWidth, card.button("viewport").clientWidth);
      equal(card.slots()[0].querySelector(".exposed").hidden, false);
      card.state(entity(2), long);
      const food = card.slots()[1].querySelector(".food");
      equal(food.textContent, long);
      equal(food.clientHeight, food.scrollHeight);
      card.slots()[1].click();
      card.button("contents").value = "Refill";
      card.button("save").click();
      await flush();
      equal(card.calls, [setValue(2, "Refill")]);
      equal(card.root.activeElement, card.slots()[1]);
      const large = setup({ contents_entities: Array.from({ length: 12 }, (_, i) => entity(i + 1)) }, "460px");
      equal(large.button("compartments").className, "list");
      equal(large.slots().length, 12);
      const wide = setup({}, "800px");
      equal(wide.button("compartments").className, "tray");
      await new Promise((resolve) => {
        const observer = new ResizeObserver(() => {
          observer.disconnect();
          resolve();
        });
        observer.observe(wide.button("viewport"));
        wide.card.style.width = "270px";
      });
      equal(wide.button("compartments").className, "list");
    });
    await test("configured tray and list views override automatic sizing without a dashboard switch", () => {
      const tray = setup({ view: "tray" }, "270px");
      equal(tray.button("compartments").className, "tray");
      equal(tray.button("opening").hidden, false);
      const list = setup({ view: "list" }, "800px");
      equal(list.button("compartments").className, "list");
      equal(list.button("opening").hidden, true);
      for (const card of [tray, list]) equal(card.button("switch-view"), null);
    });
    await test("Mark as fed sits at the right edge on the same row as both rotation buttons", () => {
      for (const width of ["800px", "270px"]) {
        const card = setup({}, width);
        const rect = (id) => card.button(id).getBoundingClientRect();
        const fed = rect("fed");
        equal(fed.top, rect("cw").top);
        equal(fed.top, rect("ccw").top);
        equal(fed.left >= rect("ccw").right, true);
        equal(fed.right, rect("viewport").right);
      }
    });
    for (const view of ["tray", "list"]) {
      await test(`${view} rotation labels show destinations, respect numbering and wrap at both ends`, async () => {
        for (const direction of ["cw", "ccw"]) {
          const card = setup({ view, numbering_direction: direction });
          const labels = () => ["cw", "ccw"].map((id) => card.button(id).textContent);
          card.position(5);
          equal(card.button("position").textContent, "");
          equal(card.exposed(), ["Compartment 5"]);
          const destinations = direction === "cw" ? [4, 6] : [6, 4];
          equal(labels(), [`CW → ${destinations[0]}`, `CCW → ${destinations[1]}`]);
          equal(card.button("cw").getAttribute("aria-label"), `CW (clockwise) to compartment ${destinations[0]}`);
          equal(card.button("ccw").getAttribute("aria-label"), `CCW (counterclockwise) to compartment ${destinations[1]}`);
          card.position(1);
          equal(labels(), direction === "cw" ? ["CW → 6", "CCW → 2"] : ["CW → 2", "CCW → 6"]);
          card.position(6);
          equal(labels(), direction === "cw" ? ["CW → 5", "CCW → 1"] : ["CW → 1", "CCW → 5"]);
          card.button("cw").click();
          equal(labels(), ["CW", "CCW"]);
          card.position("unavailable");
          equal(labels(), ["CW", "CCW"]);
          await flush();
          card.position(5);
          equal(labels(), [`CW → ${destinations[0]}`, `CCW → ${destinations[1]}`]);
        }
      });
    }
    await test("contents icons and labels distinguish filled, empty, and unknown without totals", () => {
      const card = setup();
      equal(card.button("summary"), null);
      card.state(entity(1), "Empty");
      card.state(entity(2), undefined);
      card.state(entity(3), "   ");
      equal(card.slots().map((slot) => slot.dataset.contents), ["empty", "unknown", "unknown", "filled", "filled", "filled"]);
      equal(card.slots().slice(0, 4).map((slot) => slot.querySelector(".content-icon").textContent), ["○", "?", "?", "●"]);
      equal(card.slots()[1].getAttribute("aria-label"), "Edit compartment 2: Contents unknown");
      equal(card.slots()[3].getAttribute("aria-label"), "Edit compartment 4: Filled — Food 4");
    });
    await test("rotation starts immediately in the pressed direction and matching reports do not restart it", async () => {
      for (const direction of ["cw", "ccw"]) {
        const card = setup({ view: "tray", numbering_direction: direction });
        const tray = card.button("compartments");
        const marker = card.button("opening");
        const openingTop = marker.getBoundingClientRect().top;
        equal(tray.getAnimations().length, 0);
        card.button("ccw").click();
        const animation = tray.getAnimations()[0];
        equal(animation.effect.getKeyframes().map(({ rotate }) => rotate), ["60deg", "0deg"]);
        equal(card.exposed(), []);
        equal(marker.getAnimations().length, 0);
        equal(marker.getBoundingClientRect().top, openingTop);
        await flush();
        card.state(entity(4), "Refill");
        equal(tray.getAnimations()[0] === animation, true);
        equal(card.exposed(), []);
        const next = direction === "cw" ? 2 : 6;
        card.position(next);
        equal(card.exposed(), [`Compartment ${next}`]);
        equal(tray.getAnimations()[0] === animation, true);
        card.finishMotion();
        card.position(1);
        equal(tray.getAnimations()[0].effect.getKeyframes()[0].rotate, "-60deg");
        card.position("unknown");
        equal(tray.getAnimations().length, 0);
        equal(card.exposed(), []);
        card.position(2);
        equal(tray.getAnimations().length, 0);
        equal(card.exposed(), ["Compartment 2"]);
      }
    });
    await test("reduced motion and list view skip rotation animations", () => {
      const matchMedia = window.matchMedia;
      const preference = new EventTarget();
      preference.matches = true;
      window.matchMedia = () => preference;
      try {
        const card = setup({ view: "tray" });
        const tray = card.button("compartments");
        card.button("ccw").click();
        equal(tray.getAnimations().length, 0);
        equal(card.slots()[1].parentElement.style.getPropertyValue("--y"), "1.000000");
        card.position(2);
        equal(tray.getAnimations().length, 0);
        equal(card.exposed(), ["Compartment 2"]);
        preference.matches = false;
        card.position(3);
        equal(tray.getAnimations().length, 1);
        preference.matches = true;
        preference.dispatchEvent(new Event("change"));
        equal(tray.getAnimations().length, 0);
        preference.matches = false;
        const list = setup({ view: "list" });
        list.position(4);
        equal(list.button("compartments").getAnimations().length, 0);
        equal(list.exposed(), ["Compartment 4"]);
        list.card.remove();
        card.card.remove();
      } finally {
        window.matchMedia = matchMedia;
      }
    });
    await test("the Lovelace editor picks entities, orders helpers and preserves advanced YAML actions", () => {
      const Feeder = customElements.get("rotating-pet-feeder");
      const stub = Feeder.getStubConfig();
      equal(stub.contents_entities.length, 6);
      equal(stub.type, undefined);
      const type = "custom:rotating-pet-feeder";
      const action = { action: "script.turn_on", target: { entity_id: "script.feeder" }, data: { variables: { steps: 1 } } };
      const config = {
        ...stub, type, cw_action: action, contents_entities: [entity(1), entity(2)],
        visibility: [{ condition: "screen", media_query: "(min-width: 500px)" }],
      };
      const editor = Feeder.getConfigElement();
      const host = document.createElement("div");
      document.body.append(host);
      host.attachShadow({ mode: "open" }).append(editor);
      const { states } = setup().hass;
      editor.setConfig(config);
      editor.hass = { states: { ...states, "script.correct_feed": { state: "off" } } };
      const root = editor.shadowRoot;
      let latest;
      let changes = 0;
      host.addEventListener("config-changed", (event) => {
        latest = event.detail.config;
        changes++;
        editor.setConfig(latest); // Mimic the host reflecting the event back to the editor.
      });
      const labelControl = (name) => [...root.querySelectorAll("label")]
        .find((label) => [...label.childNodes].some((node) => node.nodeValue === name)).querySelector("input, select");
      const update = (input, value) => {
        input.value = value;
        input.dispatchEvent(new Event("change", { bubbles: true }));
      };
      const optionValues = (list) => [...root.getElementById(list).options].map(({ value }) => value);
      equal(optionValues("button-entities"), ["button.feeder_cw", "input_button.feeder_ccw"]);
      equal(labelControl("Counterclockwise action").list.id, "button-entities");
      equal(optionValues("script-entities"), ["script.correct_feed"]);
      equal(optionValues("text-entities"), Array.from({ length: 6 }, (_, i) => entity(i + 1)));
      equal(root.getElementById("fields").textContent.includes("script.turn_on (edit this action"), true);
      update(labelControl("Exposed position entity"), "sensor.feeder_position");
      update(labelControl("Counterclockwise action"), "input_button.feeder_ccw");
      update(labelControl("Position correction script (optional)"), "script.correct_feed");
      const view = labelControl("View");
      equal(view.value, "auto");
      equal([...view.options].map(({ value }) => value), ["auto", "tray", "list"]);
      update(view, "list");
      equal(latest.position_entity, "sensor.feeder_position");
      equal(latest.ccw_action, "input_button.feeder_ccw");
      equal(latest.set_position_action, "script.correct_feed");
      equal(latest.view, "list");
      root.querySelector('[aria-label="Move down compartment 1"]').click();
      equal(latest.contents_entities, [entity(2), entity(1)]);
      const input = root.getElementById("new-helper");
      input.value = entity(3);
      root.getElementById("add").click();
      equal(latest.contents_entities, [entity(2), entity(1), entity(3)]);
      equal(root.activeElement, labelControl("Compartment 3"));
      root.querySelector('[aria-label="Remove compartment 2"]').click();
      equal(latest.contents_entities, [entity(2), entity(3)]);
      update(labelControl("Compartment 2"), entity(4));
      equal(latest.contents_entities, [entity(2), entity(4)]);
      equal(optionValues("position-entities").includes("sensor.feeder_position"), true);
      equal(latest.cw_action, action);
      equal(latest.visibility, config.visibility);
      equal(latest.type, type);
      equal(changes, 8);
      const card = document.createElement("rotating-pet-feeder");
      card.setConfig(latest);
      equal(card.shadowRoot.getElementById("compartments").className, "list");
      equal(card.shadowRoot.querySelectorAll(".compartment").length, 2);
      const tracking = labelControl("Position tracking");
      equal(tracking.value, "reported");
      update(tracking, "assumed");
      equal(latest.position_mode, "assumed");
      equal(root.getElementById("error").textContent.includes("input_number"), true);
      update(labelControl("Exposed position entity"), "input_number.feeder_position");
      update(labelControl("Position correction script (optional)"), "");
      equal(root.getElementById("error").textContent, "");
      card.setConfig(latest);
    });
    await test("bad inputs never call HA and failed writes keep the editor open for retry", async () => {
      const card = setup();
      card.slots()[1].click();
      const input = card.button("contents");
      for (const value of [" ", "unavailable", "x".repeat(33)]) {
        input.value = value;
        card.button("save").click();
        equal(card.calls, []);
      }
      card.hass.callService = async () => { throw new Error("permission denied"); };
      card.update();
      input.value = "Retry this";
      card.button("save").click();
      await flush();
      equal(card.button("editor").hidden, false);
      equal(input.value, "Retry this");
      equal(card.button("message").textContent, "Could not update compartment 2: permission denied");
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      equal(card.button("editor").hidden, true);
      equal(card.root.activeElement, card.slots()[1]);
    });
    await test("invalid configuration is rejected with actionable errors", () => {
      const badConfig = [
        [{ position_entity: "not-an-entity" }, "position_entity"],
        [{ contents_entities: [] }, "contents_entities"],
        [{ contents_entities: undefined }, "contents_entities"],
        [{ contents_entities: Array(6).fill(entity(1)) }, "contents_entities"],
        [{ numbering_direction: "backwards" }, "numbering_direction"],
        [{ view: "compact" }, "view"],
        [{ set_position_action: "button.feeder_cw" }, "set_position_action"],
        [{ cw_action: "switch.wrong_domain" }, "cw_action"],
        [{ ccw_action: { action: "invalid" } }, "ccw_action"],
      ];
      for (const [config, expected] of badConfig) {
        let error;
        try { setup(config); } catch (caught) { error = caught; }
        equal(error?.message.includes(expected), true);
      }
    });
    results.dataset.status = "pass";
  } catch (error) {
    results.textContent += `FAIL ${error.stack ?? error}\n`;
    results.dataset.status = "fail";
  }
})();
