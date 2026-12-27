# Doing this for another set of parts

## Order that worked

1. **Fix the contract.** List the exact parts, one board, and the acceptance tests. Leave out everything else.
2. **Prove the emulator first.** Search for an engine that runs your exact chip. Check its peripheral list and error behaviour in its source, not its feature page. Boot a real ELF before writing any interface.
3. **Choose pins from the datasheet.** Look for pins the board already uses. Mark them proposed until they have been tried.
4. **Write the firmware as if there were no simulator.**
5. **Model parts at register level.** Produce raw values, so that the firmware's own conversion is tested.
6. **Test against outside numbers.** Datasheet examples and published tables catch mistakes that a test derived from your own model repeats.
7. **Break every part.** For each: remove it, change its address, freeze it, bring it back.
8. **Then build the interface**, drawing only what the emulator reports.
9. **Look at screenshots.** Here the tests passed while the board was off-centre and hidden behind a table.
10. **Start from a clean checkout**, and check the lockfile for the target computer. Here it lacked the Mac binaries.

## Checklist for a new part

- [ ] Datasheet and exact breakout board identified, power and logic levels noted
- [ ] Bus, pins and address in `hardware.yaml`, no conflicts
- [ ] Model in `engine/models/30_Devices.cs`, connected in the `.repl` file
- [ ] Settings with units, limits and defaults in both `server/settings.js` and `00_World.cs`
- [ ] Driver in `firmware/src/`, with error reporting and recovery
- [ ] Shape and label in `web/src/scene.js`, facts in `web/src/components.js`
- [ ] Tests: datasheet value, limits, disconnect, recovery, wrong strap
- [ ] Row in `docs/WIRING.md`, simplifications in `docs/LIMITATIONS.md`

## Prompt to start from

> Build a simulator for exactly this bill of materials: [parts with links]. The board is [exact board and chip]. The ELF I would flash must run unmodified: no simulation defines, no mocked HAL, no invented telemetry.
>
> First, find an emulator that supports this chip, check its source for each peripheral we need, and boot a compiled ELF that prints a unique line. Stop and tell me if that fails.
>
> Then work in this order, committing after each passes its tests: bus and part models, integrated firmware, editor and 3D bench, faults and scenarios, clean-checkout start. Parts produce raw register values. Check them against datasheet examples and published tables.
>
> Every part needs tests for normal use, disconnection, recovery and wrong configuration. Anything unsupported must say so on screen. One command installs pinned, checksummed tools and opens the app with a working project already running.
>
> Finish with a generated test report, a wiring table marked proposed, a list of simplifications, and a plain statement of what was never tried on real hardware. My computer is [system]. Ask me now about anything you cannot decide.
