(() => {
  "use strict";

  const TAG = "rotating-pet-feeder";
  const EMPTY = "Empty";
  const ENTITY_ID = /^[a-z0-9_]+\.[a-z0-9_]+$/;
  const isEntityId = (value) => typeof value === "string" && ENTITY_ID.test(value);
  const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
  const unavailable = (state) => typeof state !== "string" || !state.trim() ||
    ["unknown", "unavailable"].includes(state.trim().toLowerCase());

  function rotationAction(value, key) {
    if (isEntityId(value)) {
      const [domain] = value.split(".");
      if (domain === "button" || domain === "input_button") {
        return { domain, service: "press", target: { entity_id: value }, entity: value };
      }
    }
    if (isRecord(value) && isEntityId(value.action) &&
        (value.data === undefined || isRecord(value.data)) &&
        (value.target === undefined || isRecord(value.target))) {
      const [domain, service] = value.action.split(".");
      return { domain, service, data: value.data, target: value.target };
    }
    throw new Error(`${key} must be a button/input_button entity ID or an action with domain.service.`);
  }

  function positionAction(config) {
    const script = config.set_position_action;
    if (script !== undefined) {
      if (!isEntityId(script) || !script.startsWith("script.") || script === "script.turn_on") {
        throw new Error("set_position_action must be a script entity ID.");
      }
      return { domain: "script", service: script.slice("script.".length), entity: script };
    }
    if (config.position_entity.startsWith("input_number.")) {
      return {
        domain: "input_number", service: "set_value", entity: config.position_entity,
        target: { entity_id: config.position_entity },
      };
    }
    return null;
  }

  function normalizeConfig(config) {
    if (!isEntityId(config.position_entity)) {
      throw new Error("position_entity must be an entity ID.");
    }
    const contents = config.contents_entities;
    if (!Array.isArray(contents) || contents.length === 0 ||
        [...contents].some((entity) => !isEntityId(entity) || !entity.startsWith("input_text.")) ||
        new Set(contents).size !== contents.length) {
      throw new Error("contents_entities must be a non-empty list of distinct input_text entity IDs.");
    }
    const numbering = config.numbering_direction === undefined ? "cw" : config.numbering_direction;
    if (numbering !== "cw" && numbering !== "ccw") {
      throw new Error("numbering_direction must be cw or ccw.");
    }
    return {
      contents: [...contents],
      position: config.position_entity,
      setPosition: positionAction(config),
      numbering,
      cw: rotationAction(config.cw_action, "cw_action"),
      ccw: rotationAction(config.ccw_action, "ccw_action"),
      title: config.title ?? "Rotating pet feeder",
    };
  }

  function exposedPosition(state, count) {
    if (typeof state !== "string" || !/^\d+(?:\.0+)?$/.test(state.trim())) return null;
    const position = Number(state);
    return position >= 1 && position <= count ? position : null;
  }

  const template = document.createElement("template");
  template.innerHTML = `
    <style>
      :host { display: block; }
      [hidden] { display: none !important; }
      ha-card { display: block; padding: 16px; }
      h2 { font-size: 1.25rem; margin: 0 0 8px; }
      p { margin: 0 0 12px; }
      .tray-scroll { overflow-x: auto; margin-bottom: 16px; }
      .tray { position: relative; isolation: isolate; list-style: none; margin: 0 auto; padding: 0;
        width: clamp(var(--min-diameter), 100%, 26rem); aspect-ratio: 1;
        --tray-divider: var(--divider-color, #888);
        --tray-surface: var(--secondary-background-color, #eaeaea); }
      .tray::before, .tray::after { content: ""; position: absolute; border-radius: 50%;
        border: 1px solid var(--tray-divider); pointer-events: none; z-index: -1; }
      .tray::before { inset: 1px; background: var(--tray-surface); }
      .tray[data-divided]::before {
        background: repeating-conic-gradient(from calc(180deg - var(--sector) / 2),
          var(--tray-divider) 0deg .5deg, transparent .5deg var(--sector)), var(--tray-surface); }
      .tray::after { inset: 41%; background: var(--card-background-color, var(--tray-surface)); }
      .tray li { position: absolute; width: 78px; height: 78px;
        left: calc(50% + (50% - 43px) * var(--x)); top: calc(50% + (50% - 43px) * var(--y));
        transform: translate(-50%, -50%); }
      button, input { font: inherit; color: inherit; }
      button { background: var(--card-background-color, transparent); border: 1px solid currentColor;
        border-radius: 8px; min-height: 44px; padding: 8px 12px; cursor: pointer; }
      button:focus-visible, input:focus-visible { outline: 2px solid currentColor; outline-offset: 2px; }
      button:disabled { opacity: .55; cursor: not-allowed; }
      .compartment { box-sizing: border-box; width: 100%; height: 100%; padding: 2px 4px;
        display: flex; flex-direction: column; align-items: stretch; justify-content: center;
        text-align: center; line-height: 1.2; font-size: .85rem; border: 2px solid var(--tray-divider);
        background: var(--ha-card-background, var(--card-background-color, white)); }
      .compartment[aria-current="true"] { border-color: var(--primary-color, currentColor); }
      .compartment .number { font-size: 1rem; font-weight: bold; }
      .compartment .food { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2;
        overflow: hidden; overflow-wrap: anywhere; white-space: pre-wrap; }
      .badge { font-weight: bold; }
      #edit-mode[aria-pressed="true"] { border-color: var(--primary-color, currentColor); font-weight: bold; }
      .actions { display: flex; flex-wrap: wrap; gap: 8px; }
      form { margin-top: 16px; padding-top: 12px; border-top: 1px solid var(--divider-color, #888); }
      label { display: block; font-weight: bold; margin-bottom: 6px; }
      input { box-sizing: border-box; width: 100%; max-width: 30rem; margin-bottom: 8px;
        min-height: 44px; padding: 8px; background: var(--card-background-color, transparent);
        border: 1px solid currentColor; border-radius: 6px; }
      #editor-status:not(:empty), #message:not(:empty) { margin-top: 8px; }
    </style>
    <ha-card>
      <h2 id="title"></h2>
      <p id="position" role="status"></p>
      <div class="tray-scroll"><ol class="tray" role="list" aria-label="Compartments"></ol></div>
      <p id="tray-help" role="status" hidden></p>
      <div class="actions">
        <button type="button" id="cw" disabled>Clockwise (CW)</button>
        <button type="button" id="ccw" disabled>Counterclockwise (CCW)</button>
        <button type="button" id="fed" disabled>Fed</button>
        <button type="button" id="edit-mode" aria-pressed="false" hidden>Edit contents</button>
      </div>
      <form id="editor" hidden>
        <label for="contents"></label>
        <input id="contents" type="text" autocomplete="off" aria-describedby="editor-status">
        <p id="editor-status" role="status"></p>
        <div class="actions">
          <button type="submit" id="save">Save contents</button>
          <button type="button" id="empty">Mark Empty</button>
          <button type="button" id="cancel">Cancel</button>
        </div>
      </form>
      <div id="message" role="alert"></div>
    </ha-card>`;

  const setText = (element, value) => {
    if (element.textContent !== value) element.textContent = value;
  };

  class RotatingPetFeeder extends HTMLElement {
    #hass;
    #config;
    #compartments = [];
    #editing = null;
    #editMode = false;
    #anchor = null;
    #pending = false;
    #ui;

    constructor() {
      super();
      const root = this.attachShadow({ mode: "open" });
      root.append(template.content.cloneNode(true));
      this.#ui = Object.fromEntries([...root.querySelectorAll("[id]")].map((node) => [node.id, node]));
      this.#ui.tray = root.querySelector(".tray");
      this.#ui.label = root.querySelector("label");
      this.#ui.cw.onclick = () => this.#rotate("cw");
      this.#ui.ccw.onclick = () => this.#rotate("ccw");
      this.#ui["edit-mode"].onclick = () => {
        this.#editMode = !this.#editMode;
        if (!this.#editMode && this.#editing !== null) this.#closeEditor();
        else this.#render();
      };
      this.#ui.fed.onclick = () => {
        const position = this.#position();
        if (position !== null) void this.#write(position, EMPTY);
      };
      this.#ui.editor.onsubmit = (event) => {
        event.preventDefault();
        if (this.#editing !== null) void this.#write(this.#editing, this.#ui.contents.value.trim(), true);
      };
      this.#ui.empty.onclick = () => {
        if (this.#editing !== null) void this.#write(this.#editing, EMPTY, true);
      };
      this.#ui.cancel.onclick = () => this.#closeEditor();
      this.#ui.editor.onkeydown = (event) => {
        if (event.key === "Escape" && !this.#pending) {
          event.stopPropagation();
          this.#closeEditor();
        }
      };
    }

    setConfig(config) {
      this.#config = normalizeConfig(config);
      this.#editing = null;
      this.#editMode = false;
      this.#anchor = null;
      setText(this.#ui.message, "");
      setText(this.#ui.title, String(this.#config.title));
      const count = this.#config.contents.length;
      const step = 2 * Math.PI / count;
      const minimumRadius = count === 1 ? 0 : Math.SQRT2 * 82 / (2 * Math.sin(step / 2));
      this.#ui.tray.style.setProperty("--min-diameter", `${Math.max(180, Math.ceil(86 + 2 * minimumRadius))}px`);
      this.#ui.tray.style.setProperty("--sector", `${360 / count}deg`);
      this.#ui.tray.toggleAttribute("data-divided", count > 1);
      this.#compartments = this.#config.contents.map((_, index) => {
        const id = index + 1;
        const item = document.createElement("li");
        const button = document.createElement("button");
        button.type = "button";
        button.className = "compartment";
        const label = document.createElement("span");
        label.className = "number";
        label.textContent = String(id);
        const contents = document.createElement("span");
        contents.className = "food";
        const exposed = document.createElement("span");
        exposed.className = "badge";
        exposed.textContent = "Exposed";
        button.append(label, contents, exposed);
        button.onclick = () => {
          if (this.#config.setPosition && !this.#editMode) this.#setPosition(id);
          else this.#openEditor(id);
        };
        item.append(button);
        return { item, button, contents, exposed };
      });
      this.#ui.tray.replaceChildren(...this.#compartments.map(({ item }) => item));
      this.#render();
    }

    set hass(hass) {
      this.#hass = hass;
      this.#render();
    }

    getCardSize() {
      return 10;
    }

    #entity(id) {
      return this.#hass?.states?.[id];
    }

    #position() {
      return this.#config ? exposedPosition(this.#entity(this.#config.position)?.state, this.#config.contents.length) : null;
    }

    #helper(id) {
      return this.#entity(this.#config.contents[id - 1]);
    }

    #canWrite(id) {
      const state = this.#helper(id)?.state;
      // An existing helper with unknown/blank contents can still be initialized.
      return Boolean(this.#hass && typeof state === "string" && state !== "unavailable");
    }

    #canCallAction(action) {
      const entity = action.entity ? this.#entity(action.entity) : null;
      // An existing entity in "unknown" state can still receive an action.
      return Boolean(this.#hass && (!action.entity || (entity && entity.state !== "unavailable")));
    }

    #layout(anchor) {
      if (anchor === this.#anchor) return;
      this.#anchor = anchor;
      const step = 2 * Math.PI / this.#compartments.length;
      const direction = this.#config.numbering === "ccw" ? -1 : 1;
      this.#compartments.forEach(({ item }, index) => {
        const angle = Math.PI + (index + 1 - anchor) * direction * step;
        item.style.setProperty("--x", Math.sin(angle).toFixed(6));
        item.style.setProperty("--y", (-Math.cos(angle)).toFixed(6));
      });
    }

    #render() {
      if (!this.#config) return;
      const ui = this.#ui;
      const position = this.#position();
      const override = this.#config.setPosition;
      const canSetPosition = Boolean(override && this.#canCallAction(override));
      const setMode = Boolean(override && !this.#editMode);
      this.#layout(position ?? 1);
      ui["edit-mode"].hidden = ui["tray-help"].hidden = !override;
      ui["edit-mode"].disabled = this.#pending;
      ui["edit-mode"].setAttribute("aria-pressed", String(this.#editMode));
      setText(ui["tray-help"], !setMode ? "Tap a compartment to edit its contents."
        : canSetPosition ? "Tap a compartment to mark it exposed. This doesn't rotate the tray."
          : "Manual position control is unavailable. You can still edit contents.");
      setText(ui.position, position === null ? "Exposed compartment: unknown" : `Exposed compartment: ${position}`);
      this.#compartments.forEach(({ button, contents, exposed }, index) => {
        const id = index + 1;
        const state = this.#helper(id)?.state;
        const current = id === position;
        const food = unavailable(state) ? "Contents unknown" : state;
        setText(contents, food);
        button.title = food;
        button.setAttribute("aria-label", `${setMode ? "Mark" : "Edit"} compartment ${id}${setMode ? " exposed" : " contents"}: ${food}${current ? " (currently exposed)" : ""}`);
        button.setAttribute("aria-current", String(current));
        if (setMode) {
          button.removeAttribute("aria-controls");
          button.removeAttribute("aria-expanded");
        } else {
          button.setAttribute("aria-controls", "editor");
          button.setAttribute("aria-expanded", String(id === this.#editing));
        }
        button.disabled = this.#pending || (setMode && !canSetPosition);
        exposed.hidden = !current;
      });
      ui.cw.disabled = this.#pending || !this.#canCallAction(this.#config.cw);
      ui.ccw.disabled = this.#pending || !this.#canCallAction(this.#config.ccw);
      ui.fed.disabled = this.#pending || position === null || !this.#canWrite(position);
      ui.editor.hidden = this.#editing === null;
      if (this.#editing !== null) {
        const writable = this.#canWrite(this.#editing);
        ui.save.disabled = ui.empty.disabled = this.#pending || !writable;
        ui.contents.readOnly = this.#pending;
        ui.cancel.disabled = this.#pending;
        setText(ui["editor-status"], writable ? "" : "The contents helper is unavailable.");
        setText(ui.label, `Contents of compartment ${this.#editing}`);
      }
    }

    #openEditor(id) {
      if (this.#pending) return;
      this.#editing = id;
      const state = this.#helper(id)?.state;
      this.#ui.contents.value = unavailable(state) || state === EMPTY ? "" : state;
      setText(this.#ui.message, "");
      this.#render();
      this.#ui.contents.focus();
    }

    #closeEditor() {
      const id = this.#editing;
      if (id === null) return;
      this.#editing = null;
      setText(this.#ui.message, "");
      this.#render();
      this.#compartments[id - 1].button.focus();
    }

    async #run(request, failure) {
      this.#pending = true;
      setText(this.#ui.message, "");
      this.#render();
      try {
        await request();
        return true;
      } catch (error) {
        const detail = typeof error === "string" ? error : error?.message;
        setText(this.#ui.message, detail ? `${failure}: ${detail}` : failure);
        return false;
      } finally {
        this.#pending = false;
        this.#render();
      }
    }

    #rotate(direction) {
      const { domain, service, data, target } = this.#config[direction];
      if (this.#pending || !this.#canCallAction(this.#config[direction])) return;
      void this.#run(() => this.#hass.callService(domain, service, data ?? {}, target),
        `Could not rotate ${direction === "cw" ? "clockwise" : "counterclockwise"}`);
    }

    #setPosition(id) {
      const action = this.#config.setPosition;
      if (this.#pending || !action || !this.#canCallAction(action)) return;
      const { domain, service, target } = action;
      const data = domain === "input_number" ? { value: id } : { position: id };
      void this.#run(() => this.#hass.callService(domain, service, data, target),
        `Could not mark compartment ${id} exposed`);
    }

    async #write(id, value, fromEditor = false) {
      if (this.#pending || !this.#canWrite(id)) return;
      const attrs = this.#helper(id).attributes ?? {};
      const min = attrs.min ?? 0;
      const max = attrs.max ?? 100;
      const length = [...value].length;
      if (unavailable(value)) {
        setText(this.#ui.message, "Enter contents or choose Mark Empty.");
        return;
      }
      if (length < min || length > max) {
        setText(this.#ui.message, `Contents must be between ${min} and ${max} characters.`);
        return;
      }
      const config = this.#config;
      const saved = await this.#run(() => this.#hass.callService("input_text", "set_value", { value },
        { entity_id: config.contents[id - 1] }), `Could not update compartment ${id}`);
      if (saved && fromEditor && this.#config === config && this.#editing === id) this.#closeEditor();
    }
  }

  if (!customElements.get(TAG)) {
    customElements.define(TAG, RotatingPetFeeder);
    window.customCards ??= [];
    window.customCards.push({
      type: TAG,
      name: "Rotating Pet Feeder",
      description: "Control a rotating feeder and track the contents of each compartment.",
    });
  }
})();
