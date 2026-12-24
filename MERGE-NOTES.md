# MERGE-B Notes

## Result

Merged Claude 3 (Banner and Smooth moves) and Claude 4 (Saved layouts, Sermon markers, and Rules) onto the supplied `FOUNDATION.zip`.

The foundation was used as the common base. Only builder-delivered files and the required `package.json` test-script integration were applied. No unrelated cleanup or feature work was added.

## Builder changes applied

### Claude 3
- Added `app/renderer/shared/bannerLayer.ts`.
- Added `app/renderer/operator/docks/addons/banner.ts`.
- Added `tools/docktest/claude3.mjs`.
- Applied the builder versions of:
  - `app/renderer/shared/sceneLayout.ts`
  - `app/renderer/shared/stageComposer.ts`
  - `app/renderer/shared/transition.ts`
  - `app/renderer/operator/docks/transitions.ts`

### Claude 4
- Added `app/renderer/operator/docks/addons/layoutsModel.ts`.
- Added `app/renderer/operator/docks/addons/markersModel.ts`.
- Added `app/renderer/operator/docks/addons/rulesModel.ts`.
- Added `app/renderer/operator/docks/addons/c4ui.ts`.
- Applied the builder versions of:
  - `app/renderer/operator/docks/addons/layouts.ts`
  - `app/renderer/operator/docks/addons/markers.ts`
  - `app/renderer/operator/docks/addons/rules.ts`
- Added `tools/docktest/claude4.mjs`.

## Merge and conflict record

- No file was modified by both Claude 3 and Claude 4; there were no direct builder-to-builder file conflicts.
- Claude 3's shared renderer changes were applied over the foundation versions as delivered by Claude 3.
- Claude 4's changes are confined to its dock/addon files and its dock test.
- The foundation's existing files and unrelated features were retained.
- `package.json` was the one deliberate integration edit: `test:docks` now runs the foundation dock test followed by both builder-specific dock tests:
  `node tools/docktest/run.mjs && node tools/docktest/claude3.mjs && node tools/docktest/claude4.mjs`
- `package-lock.json` was not changed because no dependency was added or version changed.

## Requests and decisions

1. **Claude 3 — include its dock test in `test:docks`:** applied. Combined with Claude 4's request so both new tests and the existing dock test run.
2. **Claude 3 — choose stacking order with Claude 2 TV graphics:** not decidable in this merge because Claude 2's TV graphics deliverable was not supplied. The banner is composed within `StageComposer`, above the content that composer draws. Recheck the stacking order when TV graphics are merged.
3. **Claude 3 — move Smooth moves preference to `extras.transition`:** deferred. This was marked optional and would require a shared contract/state migration. The delivered `{type:'moves'}` dock message is retained.
4. **Claude 3 — show banner in operator Live boxes:** deferred. This was optional and was not part of the builder's delivered files; the handback explicitly says Preview and Live boxes do not show the banner.
5. **Claude 4 — show marker key in Settings > Hotkeys and shortcut list:** not applied. The requested settings/shortcut integration requires shared operator/settings and/or shortcut files outside Claude 4's ownership boundary. Record this for the final integrator rather than editing shared foundation files without the owning worker's contract.
6. **Claude 4 — add an apply-arrangement command to shared commands/scenes:** deferred; explicitly optional. The delivered layouts implementation continues to use the existing `studioApi.getScenes/setScenes` interface.

## Validation performed

- Confirmed the outer Claude 3 archive contains the nested `CLAUDE3.zip` payload and used that payload as the builder source.
- Confirmed the changed/new file sets from Claude 3 and Claude 4 do not overlap.
- Confirmed the merged `package.json` parses and the combined `test:docks` command is present.
- `node --check` passed for `tools/docktest/run.mjs`, `tools/docktest/claude3.mjs`, `tools/docktest/claude4.mjs`, and `app/scripts/build.mjs`.

## Validation not completed

A clean dependency install was attempted with `npm ci`, but it did not complete before the environment timeout. The resulting partial `node_modules` directory was not treated as a valid install.

Consequently:
- `npm run typecheck` could not complete: TypeScript reported the missing `@types/node` definition from the incomplete dependency install.
- The foundation dock test and both builder dock tests could not run: the incomplete install did not contain `esbuild`.
- The full build and the complete project test suite were not run.

No claim is made that typecheck, build, or runtime tests passed in this merge environment. Re-run `npm ci`, `npm run typecheck`, `npm run build`, and all project test scripts in a fully provisioned environment before release. Windows, a real projector/graphics card, and real stream/recording output also remain to be tested as described in the builder handbacks and project plan.
