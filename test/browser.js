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
  const setup = (overrides = {}) => {
    const config = {
      position_entity: "sensor.feeder_position",
      cw_action: "button.feeder_cw",
      ccw_action: "input_button.feeder_ccw",
      contents_entities: Array.from({ length: 6 }, (_, i) => entity(i + 1)),
      ...overrides,
    };
    const card = document.createElement("rotating-pet-feeder");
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
      exposed: () => [...root.querySelectorAll('[aria-current="true"]')].map((node) => `Compartment ${node.firstChild.textContent}`),
      contents: () => [...root.querySelectorAll(".compartment span:nth-child(2)")].map((node) => node.textContent),
    };
  };

  try {
    await test("bundle registers the Lovelace element and renders one compartment per helper", () => {
      const card = setup();
      equal(window.customCards[0].type, "rotating-pet-feeder");
      equal(card.slots().length, 6);
      equal(card.exposed(), ["Compartment 1"]);
      equal(card.slots()[0].innerText, "1\nFood 1");
      equal(getComputedStyle(card.slots()[0]).borderTopWidth, "4px");
      equal(getComputedStyle(card.slots()[1]).borderTopWidth, "2px");
    });
    await test("the exposed compartment is at 6 o'clock and CW/CCW numbering mirrors the ring", () => {
      for (const direction of ["cw", "ccw"]) {
        const card = setup({ numbering_direction: direction });
        card.card.style.width = "320px";
        card.position(6);
        const boxes = card.slots().map((slot) => slot.getBoundingClientRect());
        const tray = card.root.querySelector(".tray").getBoundingClientRect();
        const x = (box) => (box.left + box.right) / 2;
        equal(Math.abs(tray.width - tray.height) < 1, true);
        equal(Math.abs(x(boxes[5]) - x(tray)) < 1, true);
        equal(boxes[5].bottom === Math.max(...boxes.map((box) => box.bottom)), true);
        equal(direction === "cw" ? x(boxes[0]) < x(tray) : x(boxes[0]) > x(tray), true);
        equal(direction === "cw" ? x(boxes[4]) > x(tray) : x(boxes[4]) < x(tray), true);
        for (const [index, a] of boxes.entries()) {
          equal(boxes.slice(index + 1).some((b) => (
            a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top
          )), false);
        }
        card.position(1);
        equal(card.slots()[0].getBoundingClientRect().bottom, boxes[5].bottom);
        equal(card.contents(), ["Food 1", "Food 2", "Food 3", "Food 4", "Food 5", "Food 6"]);
      }
    });
    await test("one tap opens the editor; Set as exposed updates only the HA position and preserves drafts", async () => {
      const positionEntity = "input_number.feeder_position";
      const card = setup({ position_entity: positionEntity });
      const contents = card.contents();
      card.position("unknown");
      card.slots()[3].click();
      equal(card.button("editor").hidden, false);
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
    await test("CW and CCW call separate button domains; reported positions wrap without moving contents", async () => {
      const card = setup();
      const contents = card.contents();
      card.position(6);
      card.button("cw").click();
      await flush();
      equal(card.exposed(), ["Compartment 6"]);
      card.position("1.0");
      equal(card.exposed(), ["Compartment 1"]);
      card.button("ccw").click();
      await flush();
      equal(card.exposed(), ["Compartment 1"]);
      card.position(6);
      equal(card.exposed(), ["Compartment 6"]);
      equal(card.contents(), contents);
      equal(card.calls, [
        ["button", "press", {}, { entity_id: "button.feeder_cw" }],
        ["input_button", "press", {}, { entity_id: "input_button.feeder_ccw" }],
      ]);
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
    await test("pending and failed rotation calls never predict movement or clear contents", async () => {
      const card = setup();
      const contents = card.contents();
      let reject;
      card.hass.callService = (...args) => {
        card.calls.push(args);
        return new Promise((_, fail) => { reject = fail; });
      };
      card.update();
      card.button("cw").click();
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
      equal(card.contents(), contents);
    });
    await test("editing a non-exposed compartment survives HA updates and persists only that helper", async () => {
      const card = setup();
      card.slots()[2].click();
      equal(card.button("set-position").hidden, true);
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
