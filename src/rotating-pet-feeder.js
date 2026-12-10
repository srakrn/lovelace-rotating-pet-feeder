(() => {
  "use strict";

  const TAG = "rotating-pet-feeder";
  const EDITOR_TAG = `${TAG}-editor`;
  const EMPTY = "Empty";
  const ROTATION_CONFIRMATION_TIMEOUT = 10000;
  const VIEW_OPTIONS = [["auto", "Automatic"], ["tray", "Tray"], ["list", "List"]];
  const POSITION_MODES = [["reported", "Feeder reports position"], ["assumed", "Assume rotation succeeds"]];
  const CONTENT_ICONS = { filled: "●", empty: "○", unknown: "?" };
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
    const positionMode = config.position_mode === undefined ? "reported" : config.position_mode;
    if (!POSITION_MODES.some(([value]) => value === positionMode)) {
      throw new Error("position_mode must be reported or assumed.");
    }
    const assumed = positionMode === "assumed";
    if (assumed && (!config.position_entity.startsWith("input_number.") || config.set_position_action !== undefined)) {
      throw new Error("Assumed position requires an input_number position_entity and no set_position_action.");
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
    const view = config.view === undefined ? "auto" : config.view;
    if (!VIEW_OPTIONS.some(([value]) => value === view)) {
      throw new Error("view must be auto, tray or list.");
    }
    return {
      contents: [...contents],
      position: config.position_entity,
      setPosition: positionAction(config),
      assumed,
      numbering,
      view,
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
      #position { margin: 0; }
      #position:not(:empty) { margin-top: 8px; }
      #viewport { overflow-x: auto; margin-bottom: 16px; }
      #layout { margin: 0 auto; }
      #layout:not([data-list]) { width: clamp(var(--min-diameter), 100%, 26rem); }
      #layout:not([data-list]) #tray-stage { overflow: clip; }
      #opening { text-align: center; font-weight: bold; margin: 2px 0 0; }
      #opening span { display: block; line-height: 1; }
      #compartments { list-style: none; margin: 0; padding: 0; }
      .tray { position: relative; isolation: isolate; aspect-ratio: 1;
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
      .compartment[aria-current="true"] { border: 4px solid var(--primary-color, currentColor); }
      .compartment .number { font-size: 1rem; font-weight: bold; }
      .compartment .food { overflow-wrap: anywhere; white-space: pre-wrap; }
      .tray .food { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; }
      .tray .exposed { display: none; }
      .content-icon { display: inline-block; margin-inline-start: 4px; font-size: .85em; }
      .list { display: grid; gap: 6px; }
      .list .compartment { display: grid; grid-template-columns: auto minmax(0, 1fr);
        align-items: center; gap: 2px 10px; padding: 8px 12px; text-align: start; }
      .list .exposed { grid-column: 2; font-weight: bold; }
      .actions { display: flex; flex-wrap: wrap; gap: 8px; }
      .control-groups { display: flex; align-items: stretch; gap: 8px; }
      .control-groups .actions { flex-wrap: nowrap; }
      #fed { margin-inline-start: auto; }
      .help { color: var(--secondary-text-color, currentColor); font-size: .875rem; margin: 6px 0 0; }
      #editor, #position-correction { margin-top: 16px; padding-top: 12px;
        border-top: 1px solid var(--divider-color, #888); }
      #position-correction .help { margin: 0 0 8px; }
      label { display: block; font-weight: bold; margin-bottom: 6px; }
      input { box-sizing: border-box; width: 100%; max-width: 30rem; margin-bottom: 8px;
        min-height: 44px; padding: 8px; background: var(--card-background-color, transparent);
        border: 1px solid currentColor; border-radius: 6px; }
      #editor-status:not(:empty), #message:not(:empty) { margin-top: 8px; }
    </style>
    <ha-card>
      <h2 id="title"></h2>
      <div id="viewport">
        <div id="layout">
          <div id="tray-stage"><ol id="compartments" class="tray" role="list" aria-label="Compartments"></ol></div>
          <p id="opening"><span aria-hidden="true">▲</span>Feeder opening</p>
        </div>
      </div>
      <div class="control-groups">
        <div class="actions" role="group" aria-label="Rotate tray">
          <button type="button" id="cw" disabled>CW<span id="cw-next"></span></button>
          <button type="button" id="ccw" disabled>CCW<span id="ccw-next"></span></button>
        </div>
        <button type="button" id="fed" disabled>Mark as fed</button>
      </div>
      <p id="position" role="status"></p>
      <div id="editor" hidden>
        <form id="contents-form">
          <label for="contents"></label>
          <input id="contents" type="text" autocomplete="off" aria-describedby="editor-status">
          <p id="editor-status" role="status"></p>
          <div class="actions">
            <button type="submit" id="save">Save contents</button>
            <button type="button" id="empty">Mark Empty</button>
            <button type="button" id="cancel">Cancel</button>
          </div>
        </form>
        <div id="position-correction" role="group" aria-label="Correct feeder position" hidden>
          <p class="help" id="correction-help">Choose this only if the selected compartment is already physically exposed. This does not rotate the tray or save contents edits.</p>
          <button type="button" id="set-position" aria-describedby="correction-help" hidden>Set as exposed</button>
        </div>
      </div>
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
    #anchor = null;
    #displayed = null;
    #preview = null;
    #trackingLost = false;
    #animations = [];
    #animationOffset = 0;
    #motion = matchMedia("(prefers-reduced-motion: reduce)");
    #motionChanged = () => { if (this.#motion.matches) this.#stopAnimation(); };
    #resize = new ResizeObserver(() => this.#updateView());
    #minDiameter = 0;
    #pending = false;
    #ui;

    constructor() {
      super();
      const root = this.attachShadow({ mode: "open" });
      root.append(template.content.cloneNode(true));
      this.#ui = Object.fromEntries([...root.querySelectorAll("[id]")].map((node) => [node.id, node]));
      this.#ui.tray = this.#ui.compartments;
      this.#ui.label = root.querySelector("label");
      this.#ui.cw.onclick = () => this.#rotate("cw");
      this.#ui.ccw.onclick = () => this.#rotate("ccw");
      this.#ui["set-position"].onclick = () => {
        if (this.#editing !== null) this.#setPosition(this.#editing);
      };
      this.#ui.fed.onclick = () => {
        const position = this.#position();
        if (!this.#preview && position !== null) void this.#write(position, EMPTY);
      };
      this.#ui["contents-form"].onsubmit = (event) => {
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

    connectedCallback() {
      this.#resize.observe(this.#ui.viewport);
      this.#motion.addEventListener("change", this.#motionChanged);
      this.#updateView();
    }

    disconnectedCallback() {
      this.#resize.disconnect();
      this.#motion.removeEventListener("change", this.#motionChanged);
      this.#stopAnimation();
      if (this.#preview && !this.#config.assumed) {
        this.#clearPreview();
        this.#render();
      }
    }

    static getConfigElement() {
      return document.createElement(EDITOR_TAG);
    }

    static getStubConfig() {
      return {
        position_entity: "sensor.feeder_position",
        cw_action: "button.feeder_clockwise",
        ccw_action: "button.feeder_counterclockwise",
        contents_entities: Array.from({ length: 6 }, (_, i) => `input_text.feeder_compartment_${i + 1}`),
      };
    }

    setConfig(config) {
      const next = normalizeConfig(config);
      if (this.#config?.position !== next.position || !next.assumed) this.#trackingLost = false;
      this.#config = next;
      this.#editing = null;
      this.#anchor = null;
      this.#displayed = null;
      this.#clearPreview();
      this.#stopAnimation();
      setText(this.#ui.message, "");
      setText(this.#ui.title, String(this.#config.title));
      const count = this.#config.contents.length;
      const step = 2 * Math.PI / count;
      const minimumRadius = count === 1 ? 0 : Math.SQRT2 * 82 / (2 * Math.sin(step / 2));
      this.#minDiameter = Math.max(180, Math.ceil(86 + 2 * minimumRadius));
      this.#ui.layout.style.setProperty("--min-diameter", `${this.#minDiameter}px`);
      this.#ui.tray.style.setProperty("--sector", `${360 / count}deg`);
      this.#ui.tray.toggleAttribute("data-divided", count > 1);
      this.#compartments = this.#config.contents.map((_, index) => {
        const id = index + 1;
        const item = document.createElement("li");
        const button = document.createElement("button");
        button.type = "button";
        button.className = "compartment";
        button.setAttribute("aria-controls", "editor");
        const label = document.createElement("span");
        label.className = "number";
        const number = document.createElement("span");
        number.textContent = String(id);
        number.textContent = String(id);
        const icon = document.createElement("span");
        icon.className = "content-icon";
        icon.setAttribute("aria-hidden", "true");
        label.append(number, icon);
        const contents = document.createElement("span");
        contents.className = "food";
        const exposed = document.createElement("span");
        exposed.className = "exposed";
        exposed.textContent = "Exposed";
        button.append(label, contents, exposed);
        button.onclick = () => this.#openEditor(id);
        item.append(button);
        return { item, button, contents, icon, exposed };
      });
      this.#ui.tray.replaceChildren(...this.#compartments.map(({ item }) => item));
      this.#updateView();
      this.#render();
    }

    set hass(hass) {
      this.#hass = hass;
      const preview = this.#preview;
      if (preview) {
        if (this.#config.assumed) {
          if (preview.saved && this.#storedPosition() === preview.to) {
            this.#trackingLost = false;
            this.#clearPreview();
          }
        } else if (this.#position() !== preview.from) this.#clearPreview();
      }
      this.#render();
    }

    getCardSize() {
      return this.#ui.layout.hasAttribute("data-list") ? 5 + this.#compartments.length : 12;
    }

    #updateView() {
      if (!this.#config) return;
      const ui = this.#ui;
      const view = this.#config.view;
      const width = view === "auto" ? ui.viewport.clientWidth : 0;
      const list = view === "list" || (width > 0 && width < this.#minDiameter);
      if (list) this.#stopAnimation();
      ui.layout.toggleAttribute("data-list", list);
      ui.tray.className = list ? "list" : "tray";
      ui.opening.hidden = list;
    }

    #entity(id) {
      return this.#hass?.states?.[id];
    }

    #storedPosition() {
      return this.#config ? exposedPosition(this.#entity(this.#config.position)?.state, this.#config.contents.length) : null;
    }

    #position() {
      return this.#trackingLost ? null : this.#storedPosition();
    }

    #nextPosition(from, direction) {
      const count = this.#compartments.length;
      const turn = direction === "cw" ? 1 : -1;
      const numbering = this.#config.numbering === "cw" ? 1 : -1;
      return (from - 1 - turn * numbering + count) % count + 1;
    }

    #updateRotationLabels(position) {
      const ui = this.#ui;
      for (const [direction, label] of [["cw", "CW (clockwise)"], ["ccw", "CCW (counterclockwise)"]]) {
        const next = position === null ? null : this.#nextPosition(position, direction);
        setText(ui[`${direction}-next`], next === null ? "" : ` → ${next}`);
        ui[direction].setAttribute("aria-label", next === null ? label : `${label} to compartment ${next}`);
      }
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

    #stopAnimation() {
      this.#animations.forEach((animation) => animation.cancel());
      this.#animations = [];
    }

    #clearPreview() {
      clearTimeout(this.#preview?.timer);
      this.#preview = null;
    }

    #animatePosition(previous, position, previewOffset) {
      const progress = this.#animations[0]?.effect.getComputedTiming().progress;
      const remaining = progress == null ? 0 : this.#animationOffset * (1 - progress);
      this.#stopAnimation();
      if (previous === null || position === null || !this.isConnected || this.#motion.matches ||
          this.#ui.layout.hasAttribute("data-list")) return;
      const direction = this.#config.numbering === "ccw" ? -1 : 1;
      const raw = (position - previous) * direction * 360 / this.#compartments.length + remaining;
      // A button press gives the direction explicitly, even on a two-compartment tray.
      const offset = previewOffset == null ? ((raw % 360) + 540) % 360 - 180 : previewOffset + remaining;
      this.#animationOffset = offset;
      const animate = (node, angle) => node.animate(
        [{ rotate: `${angle}deg` }, { rotate: "0deg" }], { duration: 280 },
      );
      this.#animations = [
        animate(this.#ui.tray, offset),
        ...this.#compartments.map(({ button }) => animate(button, -offset)),
      ];
    }

    #render() {
      if (!this.#config) return;
      const ui = this.#ui;
      const assumed = this.#config.assumed;
      const preview = this.#preview;
      const position = preview ? null : this.#position();
      const displayed = preview?.to ?? position;
      // Without a reported position or a preview, leave the opening between compartments.
      this.#layout(displayed ?? 0.5);
      if (displayed !== this.#displayed) {
        this.#animatePosition(this.#displayed, displayed, preview?.offset);
        this.#displayed = displayed;
      }
      const positionStatus = assumed
        ? (position === null ? "Assumed position unavailable. Use Set as exposed to align the tray." : "Position is assumed from rotation commands.")
        : (position === null ? "Feeder position unavailable" : "");
      const waiting = assumed ? "Updating the assumed position…" : "Waiting for Home Assistant to confirm the exposed compartment…";
      setText(ui.position, preview ? waiting : positionStatus);
      this.#compartments.forEach(({ button, contents, icon, exposed }, index) => {
        const id = index + 1;
        const state = this.#helper(id)?.state;
        const current = id === position;
        const kind = unavailable(state) ? "unknown" : state === EMPTY ? "empty" : "filled";
        const food = kind === "unknown" ? "Contents unknown" : state;
        button.dataset.contents = kind;
        setText(icon, CONTENT_ICONS[kind]);
        exposed.hidden = !current;
        setText(contents, food);
        setText(exposed, assumed ? "Assumed exposed" : "Exposed");
        button.title = food;
        const exposure = assumed ? " (assumed exposed)" : " (currently exposed)";
        button.setAttribute("aria-label",
          `Edit compartment ${id}: ${kind === "filled" ? "Filled — " : ""}${food}${current ? exposure : ""}`);
        button.setAttribute("aria-current", String(current));
        button.setAttribute("aria-expanded", String(id === this.#editing));
        button.disabled = this.#pending;
      });
      this.#updateRotationLabels(position);
      const rotationBlocked = this.#pending || Boolean(preview) || (assumed && position === null);
      ui.cw.disabled = rotationBlocked || !this.#canCallAction(this.#config.cw);
      ui.ccw.disabled = rotationBlocked || !this.#canCallAction(this.#config.ccw);
      ui.fed.disabled = this.#pending || position === null || !this.#canWrite(position);
      ui.editor.hidden = this.#editing === null;
      if (this.#editing !== null) {
        const writable = this.#canWrite(this.#editing);
        const setter = this.#config.setPosition;
        const canSetPosition = setter && this.#canCallAction(setter);
        const setButton = ui["set-position"];
        ui["position-correction"].hidden = !setter;
        setButton.hidden = !setter;
        setButton.disabled = this.#pending || Boolean(preview) || !canSetPosition || position === this.#editing;
        setButton.title = position === this.#editing ? "This compartment is already exposed."
          : !canSetPosition ? "Manual position control is unavailable." : "";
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

    async #rotate(direction) {
      const config = this.#config;
      const { domain, service, data, target } = config[direction];
      if (this.#pending || this.#preview || !this.#canCallAction(config[direction])) return;
      const from = this.#position();
      if (config.assumed && from === null) return;
      const count = this.#compartments.length;
      let preview;
      if (from !== null && count > 1) {
        const turn = direction === "cw" ? 1 : -1;
        preview = this.#preview = {
          from,
          to: this.#nextPosition(from, direction),
          offset: -turn * 360 / count,
        };
        if (!config.assumed) {
          preview.timer = setTimeout(() => {
            this.#clearPreview();
            setText(this.#ui.message, "Home Assistant did not confirm the rotation. Check the feeder position.");
            this.#render();
          }, ROTATION_CONFIRMATION_TIMEOUT);
        }
      }
      const accepted = await this.#run(() => this.#hass.callService(domain, service, data ?? {}, target),
        `Could not rotate ${direction === "cw" ? "clockwise" : "counterclockwise"}`);
      if (!accepted && preview && this.#preview === preview) {
        this.#clearPreview();
        this.#render();
      }
      if (accepted && config.assumed && preview) await this.#saveAssumedPosition(config, preview);
    }

    async #saveAssumedPosition(config, preview) {
      const current = () => this.#preview === preview;
      const saved = await this.#run(() => {
        if (current()) this.#trackingLost = true;
        return this.#hass.callService("input_number", "set_value", { value: preview.to }, config.setPosition.target);
      }, "Could not save the assumed position");
      if (!current()) return;
      if (!saved) {
        this.#clearPreview();
      } else if (this.#storedPosition() === preview.to) {
        this.#trackingLost = false;
        this.#clearPreview();
      } else {
        preview.saved = true;
        preview.timer = setTimeout(() => {
          this.#clearPreview();
          setText(this.#ui.message, "Home Assistant did not report the saved position.");
          this.#render();
        }, ROTATION_CONFIRMATION_TIMEOUT);
      }
      this.#render();
    }

    #setPosition(id) {
      const action = this.#config.setPosition;
      if (this.#pending || this.#preview || id === this.#position() || !action || !this.#canCallAction(action)) return;
      if (this.#config.assumed) {
        const preview = this.#preview = { to: id };
        void this.#saveAssumedPosition(this.#config, preview);
        return;
      }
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

  const editorTemplate = document.createElement("template");
  editorTemplate.innerHTML = `
    <style>
      :host { display: block; }
      .fields, ol { display: grid; gap: 12px; }
      label { display: grid; gap: 4px; min-width: 0; }
      input, select, button { font: inherit; color: inherit; min-height: 44px; box-sizing: border-box;
        background: var(--card-background-color, transparent); border: 1px solid currentColor; border-radius: 6px; }
      input, select { width: 100%; padding: 6px 8px; }
      button { padding: 4px 10px; }
      button:disabled { opacity: .5; }
      ol { list-style: none; padding: 0; }
      li { border-block-end: 1px solid var(--divider-color, #888); padding-bottom: 8px; }
      .actions { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px; }
      .help { color: var(--secondary-text-color, currentColor); }
      .help, #error { font-size: .875rem; }
      #error:not(:empty) { margin-top: 8px; color: var(--error-color, currentColor); }
    </style>
    <div class="fields" id="fields"></div>
    <h3>Compartment contents helpers</h3>
    <p class="help">Assign one distinct Text helper to each physical compartment, in compartment number order.</p>
    <ol id="rows" aria-label="Compartment contents helpers"></ol>
    <label>New compartment helper
      <input id="new-helper" type="text" list="text-entities" autocomplete="off" spellcheck="false" placeholder="input_text.…">
    </label>
    <div class="actions"><button type="button" id="add">Add compartment</button></div>
    <div id="error" role="status"></div>
    <datalist id="position-entities"></datalist>
    <datalist id="button-entities"></datalist>
    <datalist id="script-entities"></datalist>
    <datalist id="text-entities"></datalist>`;

  class RotatingPetFeederEditor extends HTMLElement {
    #config;
    #options = new Map();
    #root;

    constructor() {
      super();
      this.#root = this.attachShadow({ mode: "open" });
      this.#root.append(editorTemplate.content.cloneNode(true));
      const input = this.#root.getElementById("new-helper");
      this.#root.getElementById("add").onclick = () => this.#addCompartment();
      input.oninput = () => input.setCustomValidity("");
      input.onkeydown = (event) => {
        if (event.key !== "Enter") return;
        event.preventDefault();
        this.#addCompartment();
      };
    }

    setConfig(config) {
      if (JSON.stringify(config) === JSON.stringify(this.#config)) return;
      this.#config = { ...config };
      this.#renderFields();
      this.#renderRows();
      this.#validate();
    }

    set hass(hass) {
      const groups = { position: [], button: [], script: [], text: [] };
      for (const [id, state] of Object.entries(hass?.states ?? {})) {
        const pair = [id, state?.attributes?.friendly_name ?? ""];
        groups.position.push(pair);
        if (/^(button|input_button)\./.test(id)) groups.button.push(pair);
        if (id.startsWith("script.") && id !== "script.turn_on") groups.script.push(pair);
        if (id.startsWith("input_text.")) groups.text.push(pair);
      }
      for (const [group, entries] of Object.entries(groups)) {
        const key = JSON.stringify(entries);
        if (this.#options.get(group) === key) continue;
        this.#options.set(group, key);
        const options = entries.sort(([a], [b]) => a.localeCompare(b)).map(([id, name]) => {
          const option = document.createElement("option");
          option.value = id;
          option.label = name;
          return option;
        });
        this.#root.getElementById(`${group}-entities`).replaceChildren(...options);
      }
    }

    #validate() {
      const status = this.#root.getElementById("error");
      try {
        normalizeConfig(this.#config);
        setText(status, "");
      } catch (error) {
        setText(status, error.message);
      }
    }

    #change(key, value) {
      const config = { ...this.#config, [key]: value };
      if (value === undefined) delete config[key];
      this.#config = config;
      this.#validate();
      this.dispatchEvent(new CustomEvent("config-changed", {
        detail: { config }, bubbles: true, composed: true,
      }));
    }

    #textField(label, value, group, onChange) {
      const input = document.createElement("input");
      input.type = "text";
      input.value = typeof value === "string" ? value : "";
      input.autocomplete = "off";
      if (group) {
        input.setAttribute("list", `${group}-entities`);
        input.spellcheck = false;
      }
      input.onchange = () => {
        input.value = input.value.trim();
        onChange(input.value);
      };
      return this.#field(label, input);
    }

    #field(label, control) {
      const field = document.createElement("label");
      field.append(label, control);
      return field;
    }

    #renderFields() {
      const config = this.#config;
      const text = (key, label, group, optional = false) =>
        this.#textField(label, config[key], group, (value) => this.#change(key, optional && !value ? undefined : value));
      const select = (key, label, choices) => {
        const control = document.createElement("select");
        choices.forEach(([value, name]) => control.add(new Option(name, value)));
        control.value = config[key] ?? choices[0][0];
        control.onchange = () => this.#change(key, control.value);
        return this.#field(label, control);
      };
      const action = (key, label) => {
        if (!isRecord(config[key])) return text(key, label, "button");
        const note = document.createElement("div");
        note.textContent = `${label}: ${config[key].action ?? "custom action"} (edit this action in the code editor).`;
        return note;
      };
      this.#root.getElementById("fields").replaceChildren(
        text("title", "Card title (optional)", null, true),
        select("position_mode", "Position tracking", POSITION_MODES),
        text("position_entity", "Exposed position entity", "position"),
        action("cw_action", "Clockwise action"),
        action("ccw_action", "Counterclockwise action"),
        text("set_position_action", "Position correction script (optional)", "script", true),
        select("numbering_direction", "Visual numbering direction", [["cw", "Clockwise"], ["ccw", "Counterclockwise"]]),
        select("view", "View", VIEW_OPTIONS),
      );
    }

    #contents() {
      return Array.isArray(this.#config?.contents_entities) ? this.#config.contents_entities : [];
    }

    #updateContents(next, focusIndex) {
      this.#change("contents_entities", next);
      if (focusIndex === undefined) return;
      this.#renderRows();
      this.#root.getElementById("rows").children[focusIndex]?.querySelector("input").focus();
    }

    #renderRows() {
      const contents = this.#contents();
      const rows = contents.map((entity, index) => {
        const row = document.createElement("li");
        const name = `Compartment ${index + 1}`;
        const field = this.#textField(name, entity, "text", (value) => {
          const next = [...this.#contents()];
          next[index] = value;
          this.#updateContents(next);
        });
        const actions = document.createElement("div");
        actions.className = "actions";
        const button = (text, verb, disabled, onclick) => {
          const element = document.createElement("button");
          element.type = "button";
          element.textContent = text;
          element.setAttribute("aria-label", `${verb} ${name.toLowerCase()}`);
          element.disabled = disabled;
          element.onclick = onclick;
          return element;
        };
        const move = (distance) => {
          const next = [...this.#contents()];
          const target = index + distance;
          [next[index], next[target]] = [next[target], next[index]];
          this.#updateContents(next, target);
        };
        actions.append(
          button("↑", "Move up", index === 0, () => move(-1)),
          button("↓", "Move down", index === contents.length - 1, () => move(1)),
          button("Remove", "Remove", contents.length === 1, () => {
            this.#updateContents(this.#contents().filter((_, i) => i !== index), Math.min(index, contents.length - 2));
          }),
        );
        row.append(field, actions);
        return row;
      });
      this.#root.getElementById("rows").replaceChildren(...rows);
    }

    #addCompartment() {
      if (!this.#config) return;
      const input = this.#root.getElementById("new-helper");
      const value = input.value.trim();
      const contents = this.#contents();
      if (!isEntityId(value) || !value.startsWith("input_text.") || contents.includes(value)) {
        input.setCustomValidity("Choose an input_text helper not already assigned to a compartment.");
        input.reportValidity();
        return;
      }
      input.value = "";
      this.#updateContents([...contents, value], contents.length);
    }
  }

  if (!customElements.get(EDITOR_TAG)) customElements.define(EDITOR_TAG, RotatingPetFeederEditor);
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
