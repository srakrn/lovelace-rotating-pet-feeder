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

  function normalizeConfig(config) {
    const count = config.compartment_count === undefined ? 6 : config.compartment_count;
    if (!Number.isSafeInteger(count) || count < 1) {
      throw new Error("compartment_count must be a positive integer.");
    }
    if (!isEntityId(config.position_entity)) {
      throw new Error("position_entity must be an entity ID.");
    }
    const contents = config.contents_entities;
    if (!Array.isArray(contents) || contents.length !== count ||
        [...contents].some((entity) => !isEntityId(entity) || !entity.startsWith("input_text.")) ||
        new Set(contents).size !== count) {
      throw new Error(`contents_entities must contain ${count} distinct input_text entity IDs.`);
    }
    return {
      count,
      contents: [...contents],
      position: config.position_entity,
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
      ha-card { padding: 16px; }
      h2 { font-size: 1.25rem; margin: 0 0 8px; }
      p { margin: 0 0 12px; }
      .tray { list-style: none; margin: 0 0 16px; padding: 0; display: grid;
        grid-template-columns: repeat(auto-fit, minmax(min(100%, 120px), 1fr)); gap: 8px; }
      .tray li { min-width: 0; display: flex; }
      button, input { font: inherit; color: inherit; }
      button { background: var(--card-background-color, transparent); border: 1px solid currentColor;
        border-radius: 8px; min-height: 44px; padding: 8px 12px; cursor: pointer; }
      button:focus-visible, input:focus-visible { outline: 2px solid currentColor; outline-offset: 2px; }
      button:disabled { opacity: .55; cursor: not-allowed; }
      .compartment { width: 100%; text-align: start; border: 2px solid var(--divider-color, #888); }
      .compartment[aria-current="true"] { border-color: var(--primary-color, currentColor); }
      .compartment span { display: block; overflow-wrap: anywhere; white-space: pre-wrap; }
      .badge { font-weight: bold; }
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
      <ol class="tray" aria-label="Compartments"></ol>
      <div class="actions">
        <button type="button" id="cw" disabled>Clockwise (CW)</button>
        <button type="button" id="ccw" disabled>Counterclockwise (CCW)</button>
        <button type="button" id="fed" disabled>Fed</button>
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
      setText(this.#ui.message, "");
      setText(this.#ui.title, String(this.#config.title));
      this.#compartments = Array.from({ length: this.#config.count }, (_, index) => {
        const id = index + 1;
        const item = document.createElement("li");
        const button = document.createElement("button");
        button.type = "button";
        button.className = "compartment";
        button.setAttribute("aria-controls", "editor");
        const label = document.createElement("span");
        label.textContent = `Compartment ${id}`;
        const contents = document.createElement("span");
        const exposed = document.createElement("span");
        exposed.className = "badge";
        exposed.textContent = "Exposed";
        button.append(label, contents, exposed);
        button.onclick = () => this.#openEditor(id);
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
      return 2 + Math.ceil((this.#config?.count ?? 6) / 3);
    }

    #entity(id) {
      return this.#hass?.states?.[id];
    }

    #position() {
      return this.#config ? exposedPosition(this.#entity(this.#config.position)?.state, this.#config.count) : null;
    }

    #helper(id) {
      return this.#entity(this.#config.contents[id - 1]);
    }

    #canWrite(id) {
      const state = this.#helper(id)?.state;
      // An existing helper with unknown/blank contents can still be initialized.
      return Boolean(this.#hass && typeof state === "string" && state !== "unavailable");
    }

    #canRotate(action) {
      const entity = action.entity ? this.#entity(action.entity) : null;
      // Button entities can be "unknown" until pressed for the first time.
      return Boolean(this.#hass && (!action.entity || (entity && entity.state !== "unavailable")));
    }

    #render() {
      if (!this.#config) return;
      const ui = this.#ui;
      const position = this.#position();
      setText(ui.position, position === null ? "Exposed compartment: unknown" : `Exposed compartment: ${position}`);
      this.#compartments.forEach(({ button, contents, exposed }, index) => {
        const id = index + 1;
        const state = this.#helper(id)?.state;
        const current = id === position;
        setText(contents, unavailable(state) ? "Contents unknown" : state);
        button.setAttribute("aria-current", String(current));
        button.setAttribute("aria-expanded", String(id === this.#editing));
        button.disabled = this.#pending;
        exposed.hidden = !current;
      });
      ui.cw.disabled = this.#pending || !this.#canRotate(this.#config.cw);
      ui.ccw.disabled = this.#pending || !this.#canRotate(this.#config.ccw);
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
      if (this.#pending || !this.#canRotate(this.#config[direction])) return;
      void this.#run(() => this.#hass.callService(domain, service, data ?? {}, target),
        `Could not rotate ${direction === "cw" ? "clockwise" : "counterclockwise"}`);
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
