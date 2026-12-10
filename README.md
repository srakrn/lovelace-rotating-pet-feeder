# Rotating Pet Feeder Card

A custom [Home Assistant Lovelace card](https://www.home-assistant.io/dashboards/) for a pet feeder with a rotating tray. Only one food **compartment** is accessible to the pet at a time. This card calls it the **exposed compartment**.

> **Status:** v0.1 is implemented. A tagged HACS release is pending live installation verification.

## What the card does

- **Show the circular tray.** Display one numbered compartment per contents helper. The confirmed exposed compartment is highlighted at 6 o'clock. Numbers increase clockwise by default; set `numbering_direction: ccw` to reverse the visual order without changing the rotation actions.
- **Set the exposed position.** With a writable position configured, tap the compartment that is physically exposed to record it in Home Assistant without rotating the feeder. The ring updates when Home Assistant reports the new position.
- **Record what's inside.** Tap **Edit contents** first when manual position selection is enabled, then tap any compartment to enter its contents or mark it **Empty**. With a read-only position, just tap the compartment to edit.
- **Rotate in either direction.** Provide **Clockwise (CW)** and **Counterclockwise (CCW)** controls. Each activates a separately configured Home Assistant action to move the tray one compartment. The exposed highlight follows the feeder position reported by Home Assistant, not the last button pressed.
- **Mark as fed.** The **Fed** button marks only the currently exposed compartment as **Empty**. It records that the food is gone; it does not move the tray or dispense food.

## Home Assistant setup

1. Find the entity that reports the feeder's current position. It must report compartment numbers starting at `1`, up to the configured count. If your integration uses zero-based positions or an attribute, expose a template sensor that reports the corresponding one-based state. Preserve unavailable readings rather than mapping them to a compartment.
2. Configure two actions that each move the feeder one compartment. They can be `button` or `input_button` entities, with automations behind them if needed. The feeder or its automations handle the physical wraparound and report the resulting position. The card never guesses where a successful press moved the tray.
3. In **Settings → Devices & services → Helpers**, create one **Text** helper (`input_text`) per compartment with a minimum length of 0 and enough room for your food descriptions (at least 5 characters for `Empty`). Leave `initial` unset if defining helpers in YAML so Home Assistant can restore the recorded contents on restart. The helpers are listed in compartment order; keep that order fixed when the tray moves.
4. After installing the card below, add a **Manual** card to the dashboard and paste this YAML, replacing the example entity IDs:

```yaml
type: custom:rotating-pet-feeder
title: Kitchen feeder                 # optional
position_entity: input_number.feeder_position
numbering_direction: cw              # optional: cw or ccw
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

### Enable tap-to-set position

For the example above, create a Home Assistant **Number** helper with minimum `1`, maximum equal to the number of compartments (`6` in the example), and step `1`. Configure your feeder integration or rotation automations to update the same helper once movement is confirmed. Tap a compartment to correct the helper only when you know which compartment is physically exposed.

If you already read the position from a sensor, keep `position_entity: sensor.feeder_position` and optionally add `set_position_action: script.set_feeder_position`. The card calls that script with a numeric `position` field (available as `{{ position }}` inside the script). The script must update the source used by `position_entity`; it should not rotate the feeder. Without a setter or a Number helper, the position remains read-only.

### Configure rotation actions

Either rotation action can also be an explicit Home Assistant action with optional `target` and `data`, for example:

```yaml
cw_action:
  action: script.turn_on
  target:
    entity_id: script.feeder_clockwise
```

The card uses Home Assistant as the source of truth, so multiple dashboards show the same saved contents. **Mark Empty** and **Fed** both store the literal `Empty`; a missing, blank, `unknown`, or `unavailable` helper state is shown as **Contents unknown**. When the reported position is missing, invalid, or out of range, **Fed** is disabled. You can still view the contents and use any available rotation controls. If a movement is still in progress, wait for the exposed compartment to update before pressing **Fed**.

## Installation

- **HACS:** Once the repository is hosted on GitHub, add it in [HACS](https://www.hacs.xyz/) under **Custom repositories** as a **Dashboard** repository and download **Rotating Pet Feeder**. For pre-release verification, download the default branch. If HACS doesn't register the dashboard resource automatically, add `/hacsfiles/lovelace-rotating-pet-feeder/rotating-pet-feeder.js` as a **JavaScript module** under **Settings → Dashboards → Resources**.
- **Manual:** Copy [`dist/rotating-pet-feeder.js`](dist/rotating-pet-feeder.js) to `config/www/rotating-pet-feeder.js` in Home Assistant. Add `/local/rotating-pet-feeder.js` as a **JavaScript module** resource. If `www` is new, restart Home Assistant first.

## Development and releases

Use Node.js and Chrome or Chromium; there are no npm dependencies. Run `npm run build` to refresh the checked-in HACS bundle and `npm test` to check the bundle and run the browser tests with mocked Home Assistant states and actions. Set `CHROME_BIN` if the test runner cannot find the browser.

Before tagging an installable release, verify the default-branch download through HACS in a real Home Assistant dashboard: confirm that the module loads, the tray renders, each rotation button calls its configured action, the exposed indicator follows the reported position (including wraparound), and **Fed** clears only the exposed helper. Then tag `main` with an annotated `v`-prefixed semantic version (first release: `v0.1.0`) and publish a GitHub release with `dist/rotating-pet-feeder.js` attached and release notes. Non-installable milestones are not HACS releases.
