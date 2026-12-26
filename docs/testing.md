# Testing Endless Adventure

From the repository root after [installation](getting-started.md), run

```sh
npm run test -- --run
npx tsc --noEmit
npm run lint
npm run build
```

Vitest and ESLint exclude nested checkouts in `.claude/worktrees/`. Run checks in the checkout you intend to verify. For a busy machine, append `--maxWorkers=4` to the test command. Vitest uses the Node environment and [shared setup](../tests/setup.ts). Seed randomness when testing dice and oracles. A successful build does not imply a clean lint run.

## Gameplay regression checks

```sh
npm run test -- --run systems.bloodAndBone systems.fantasticRealms
npm run test -- --run diceDrawer tableRoll tripwires
node scripts/eval-generation.mjs
```

The last command prints the evaluation plan without sending prompts. It does not evaluate model behavior. Browser keys are separate from runner credentials. For an approved paid run, set `OPENROUTER_API_KEY` in a local, ignored `.env.eval` and review the call estimate before adding `--go`. Never commit keys or private transcripts.

## Playtest order

1. Start a solo story with default AI settings. Play three turns. In Debug Logs, verify the provider, model, tool calls and completed narration. Reopen the story from Library and check continuity.
2. Run the six [randomness cases](pending_tests.md#2026-10-26--randomness-r1-to-r5-the-eval-rerun-and-one-played-session). Record failures separately for each reasoning tier. Check that gossip needs no roll, an unknown cellar can trigger the oracle, a quiet scene stays quiet, and new names, table results and pending events follow the engine.
3. Play Blood & Bone across dawn. Check the Reckoning, Taint, NPC names and consequences against the actual rolls. Revisit the [October playtest](devlog/2026-10-24-playtest.md).
4. Start Fantastic Realms, choose a character and exercise the starting rules. Check that the sheet and rules persist after reopening.
5. Over an hour of play, count repeated NPC names, table rolls and surprises from all sources. The target is roughly one to three surprises per hour. Record session length and model along with the counts.

Use [pending tests](pending_tests.md) for precise acceptance criteria and native, multiplayer and provider-specific checks. Only close a check after observing the required behavior. Include the commit, platform, reproduction steps and expected and actual outcomes in bug reports. Redact secrets and personal story content.

## Interaction and performance checks

- [ ] Select a choice rapidly twice. Verify that only one turn starts. Skip a dice animation, then roll again and check the result against the log.
- [ ] Open a story with over 100 parts. Check load time, choice responsiveness and memory use over repeated turns. Compare with a short story on the same device.
- [ ] Open the journal on an older save. Expand a goal, toggle it, then reopen the save. Verify that the right goal moved and its completion status survived.
- [ ] Trigger two reactions from one NPC. Dismiss the first as the next arrives. Verify each disappears once and a story rerender does not reset its timer.
- [ ] Open the editor from a Library deep link, check the selected section, then close and reopen it. Verify the selected heading follows scrolling on desktop and phone.
- [ ] Switch rapidly between two icons on a throttled connection. The last selected icon should remain visible even if the earlier response arrives late.
