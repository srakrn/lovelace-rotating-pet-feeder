# Project guidance

This repository is for a custom Home Assistant Lovelace card, not feeder firmware. See [README.md](README.md) for the user-facing behavior. The project starts with documentation only; there is no chosen build system or test runner yet.

## Git workflow

- Use `main` as the trunk. Commit early and often in small, focused commits. If a branch is needed, keep it short-lived and merge it back promptly; do not maintain a separate release branch.
- Tag releases on `main` with annotated, `v`-prefixed semantic versions (for example, `v0.1.0`). Use a prerelease suffix for non-installable milestones and do not publish them as HACS releases.

## HACS packaging

- Distribute the card as a HACS **Dashboard** plugin. Build the browser-ready bundle as `dist/rotating-pet-feeder.js`; HACS accepts the repository name without the `lovelace-` prefix. Follow the [HACS dashboard publishing requirements](https://www.hacs.xyz/docs/publish/plugin/).
- Before tagging an installable release, verify the card installs and loads through HACS. Publish a GitHub release from that tag with the built JavaScript bundle and release notes.

## Behavior to preserve

- Use **compartment** for a food slot and **exposed compartment** for the one the pet can access. Derive tray size from `contents_entities`; use six compartments in the example configuration only.
- Keep compartment IDs and contents stable when the tray rotates. Arrange the circular tray around the reported or assumed exposed compartment at 6 o'clock. Numbering direction controls visual order only; moving past either end wraps to the other end.
- Route CW and CCW through separate configured Home Assistant actions. Support physical `button` and helper `input_button` entities via their respective press actions. In the default reported mode, wait for position feedback. In opt-in assumed mode, treat each successful action call as a one-compartment turn and save the assumed position in a Home Assistant Number helper.
- Read the exposed position from Home Assistant. Handle unknown, unavailable, and out-of-range values without guessing a compartment. Don't treat missing contents data as a confirmed **Empty** state.
- Manual position selection writes through Home Assistant; it never calls the CW or CCW rotation actions. Use the saved position after Home Assistant reports it, and label it as assumed in assumed mode.
- Persist compartment contents through Home Assistant rather than browser-local state. Editing a compartment changes only its contents. **Fed** clears only the reported or assumed exposed compartment and never triggers rotation. If there's no valid exposed position, disable **Fed**.
- Give controls accessible names and distinguish the exposed compartment with more than color alone.

## Verification when implementing

Cover the six-compartment example and a different tray size, both rotation actions, wraparound position updates, editing a non-exposed compartment, and **Fed** with both a valid and an unavailable position. Verify that rotation leaves contents unchanged and that **Fed** never calls either rotation action.
