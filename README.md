# Rotating Pet Feeder Card

A custom [Home Assistant Lovelace card](https://www.home-assistant.io/dashboards/) for a pet feeder with a rotating tray. Only one food **compartment** is accessible to the pet at a time. This card calls it the **exposed compartment**.

## What the card does

- **Show the circular tray.** A fixed marker shows the feeder opening at 6 o'clock. The tray moves immediately when you press **CW** or **CCW** from a known position. If your device requests reduced motion, the layout updates without animation. Numbers increase clockwise by default; set `numbering_direction: ccw` to reverse the visual order without changing the direction of the rotation controls.
- **Configure the view.** In the card editor, set **View** to **Automatic**, **Tray**, or **List** (`view: auto`, `view: tray`, or `view: list` in YAML). **Automatic** is the default and uses the list when the tray cannot fit without scrolling. **List** shows full contents descriptions and labels the exposed compartment. Both views use symbols for filled (●), empty (○), and unknown (?) compartments.
- **Record what's inside.** Tap any compartment to open its contents textbox. Edit and save the text, or choose **Mark Empty**.
- **Correct the position.** With a writable position configured, tap the compartment that is physically exposed and choose **Set as exposed**, separate from the contents form. This records the position without rotating the feeder or saving any contents edits.
- **Rotate in either direction.** **Clockwise (CW)** and **Counterclockwise (CCW)** each activate a separately configured Home Assistant action. In both views, the buttons show which compartment each turn would expose when the current position is known. By default the card previews a one-compartment turn and waits for the reported position. If your feeder has no position feedback, use [assumed position tracking](#track-position-without-feeder-feedback).
- **Mark as fed.** **Mark as fed** marks only the currently exposed compartment as **Empty**. It records that the food is gone; it does not move the tray or dispense food.

## Home Assistant setup

1. Find the entity that reports the feeder's current position, or create a Number helper for [assumed position tracking](#track-position-without-feeder-feedback). It must use compartment numbers starting at `1`, up to the configured count. If your integration uses zero-based positions or an attribute, expose a template sensor that reports the corresponding one-based state. Preserve unavailable readings rather than mapping them to a compartment.
2. Configure two actions that each move the feeder one compartment. They can be `button` or `input_button` entities, with automations behind them if needed. The feeder or its automations handle the physical wraparound.
3. In **Settings → Devices & services → Helpers**, create one **Text** helper (`input_text`) per compartment with a minimum length of 0 and enough room for your food descriptions (at least 5 characters for `Empty`). Leave `initial` unset if defining helpers in YAML so Home Assistant can restore the recorded contents on restart. The helpers are listed in compartment order; keep that order fixed when the tray moves.
4. After installing the card below, edit the dashboard, choose **Add card → Rotating Pet Feeder**, and use the visual editor to select your position entity, both rotation buttons, and one Text helper per numbered compartment. Replace the example entity IDs and add or remove rows to match your tray. Alternatively, add a **Manual** card and use the YAML below. Edit explicit actions with targets or data in the code editor; the visual editor preserves them.

```yaml
type: custom:rotating-pet-feeder
title: Kitchen feeder                 # optional
position_entity: input_number.feeder_position
numbering_direction: cw              # optional: cw or ccw
view: auto                           # optional: auto, tray or list
cw_action: button.feeder_clockwise
ccw_action: input_button.feeder_counterclockwise
contents_entities:
  - input_text.feeder_compartment_1
  - input_text.feeder_compartment_2
  - input_text.feeder_compartment_3
  - input_text.feeder_compartment_4
  - input_text.feeder_compartment_5
  - input_text.feeder_compartment_6
```

The tray size is the number of entries in `contents_entities`. For a different tray size, list one distinct text helper per compartment.

### Track position without feeder feedback

1. Create a Home Assistant **Number** helper with minimum `1`, maximum equal to your tray size, and step `1`. Leave `initial` unset if defining it in YAML so the saved position can be restored on restart.
2. In the card editor, set **Position tracking** to **Assume rotation succeeds** and select the helper as the position entity. In YAML, use `position_mode: assumed` and set `position_entity` to the helper, as in the example above. Leave `set_position_action` unset; the card writes directly to the helper.
3. Before using the rotation buttons, check that the highlighted compartment is physically at the opening. If it differs, tap the physically exposed compartment and choose **Set as exposed** to align the saved position.

After each successful CW or CCW action call, the card assumes the feeder moved one compartment, wraps at the ends of the tray, and saves the new position. The card reads back the saved helper value; no feeder feedback is required. **Mark as fed** uses the saved assumed position. Use one card at a time to rotate the feeder, and realign the position after a missed turn or movement outside the card. If a turn succeeds but its position cannot be saved, verify the opening and use **Set as exposed** again.

### Enable manual position selection

For the example above, create a Home Assistant **Number** helper with minimum `1`, maximum equal to the number of compartments (`6` in the example), and step `1`. Configure your feeder integration or rotation automations to update the same helper once movement is confirmed. Use **Set as exposed** only when you know which compartment is physically exposed.

If you already read the position from a sensor, keep `position_entity: sensor.feeder_position` and optionally add `set_position_action: script.set_feeder_position`. The card calls that script with a numeric `position` field (available as `{{ position }}` inside the script). The script must update the source used by `position_entity`; it should not rotate the feeder. Without a setter or a Number helper, the position remains read-only.

### Configure rotation actions

Either rotation action can also be an explicit Home Assistant action with optional `target` and `data`, for example:

```yaml
cw_action:
  action: script.turn_on
  target:
    entity_id: script.feeder_clockwise
```

The card uses Home Assistant as the source of truth, so multiple dashboards show the same saved contents. **Mark Empty** and **Mark as fed** both store the literal `Empty`; a missing, blank, `unknown`, or `unavailable` helper state is shown as **Contents unknown**. **Mark as fed** is disabled while a rotation or position update is pending or when the position is missing, invalid, or out of range. In reported mode (`position_mode: reported`, the default), if the action fails or no changed position arrives within 10 seconds, the card returns to the reported position and shows a warning. Check the feeder position before marking it as fed.

## Installation

- **HACS:** Add this GitHub repository in [HACS](https://www.hacs.xyz/) under **Custom repositories** as a **Dashboard** repository and download **Rotating Pet Feeder**. If HACS doesn't register the dashboard resource automatically, add `/hacsfiles/lovelace-rotating-pet-feeder/rotating-pet-feeder.js` as a **JavaScript module** under **Settings → Dashboards → Resources**.
- **Manual:** Copy [`dist/rotating-pet-feeder.js`](dist/rotating-pet-feeder.js) to `config/www/rotating-pet-feeder.js` in Home Assistant. Add `/local/rotating-pet-feeder.js` as a **JavaScript module** resource. If `www` is new, restart Home Assistant first.

## Development and releases

Use Node.js and Chrome or Chromium; there are no npm dependencies. Run `npm run build` to refresh the checked-in HACS bundle and `npm test` to check the bundle and run the browser tests with mocked Home Assistant states and actions. Set `CHROME_BIN` if the test runner cannot find the browser.

Install [pre-commit](https://pre-commit.com/#install), then run `pre-commit install` from the repository root. Run `pre-commit run --all-files` to check the entire repository. GitHub Actions runs these checks and `npm test` on pushes and pull requests.

Before tagging an installable release, verify the default-branch download through HACS in a real Home Assistant dashboard: confirm that the module loads, the visual editor saves and reloads its configuration, the tray and list render, each rotation button calls its configured action, the exposed indicator follows the reported position (including wraparound), and **Mark as fed** clears only the exposed helper. Then tag `main` with an annotated `v`-prefixed semantic version and publish a GitHub release with `dist/rotating-pet-feeder.js` attached and release notes. Non-installable milestones are not HACS releases.
