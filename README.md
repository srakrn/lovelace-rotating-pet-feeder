# Rotating Pet Feeder Card

A planned custom [Home Assistant Lovelace card](https://www.home-assistant.io/dashboards/) for a pet feeder with a rotating tray. The tray has six food **compartments** by default, with only one accessible to the pet at a time. This card calls it the **exposed compartment**.

> **Status:** Design only. There is no installable HACS release yet.

## What the card should do

- **Show the tray.** Display each numbered compartment and its recorded contents, and highlight the exposed compartment. The compartment count is configurable.
- **Record what's inside.** Select any compartment to edit its contents (for example, “30 g dry food”) or mark it **Empty**. Editing a compartment does not rotate the tray.
- **Rotate in either direction.** Provide **Clockwise (CW)** and **Counterclockwise (CCW)** controls. Each activates a separately configured Home Assistant action to move the tray one compartment. The exposed highlight follows the feeder position reported by Home Assistant, not the last button pressed.
- **Mark as fed.** The **Fed** button marks only the currently exposed compartment as **Empty**. It records that the food is gone; it does not move the tray or dispense food.

## Home Assistant setup (planned)

The card will use Home Assistant as the source of truth for the exposed position and the recorded contents, so dashboards stay in sync. The feeder integration or automations must provide the current position and the two rotation actions. Each direction can be wired to a `button` or `input_button` entity (with an automation behind it if needed).

If the position is unknown or unavailable, the card should still display recorded contents, but it should not allow **Fed** to clear a compartment.

## Installation via HACS (planned)

Once the first installable release is published, add this GitHub repository to [HACS](https://www.hacs.xyz/) as a custom repository of type **Dashboard**, then download the card. Follow the release's setup instructions to add the card to your dashboard and connect it to your feeder entities.

## Development and releases

Development happens on `main` in small, frequent commits. Installable versions will be published as GitHub releases from version tags on `main`. Documentation-only tags are milestones, not HACS downloads.
