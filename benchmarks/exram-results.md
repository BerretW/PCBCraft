# EXRAM issue #23 — routing quality

Source: [board attached to issue #23](https://github.com/BerretW/PCBCraft/issues/23), unchanged EAGLE XML in `tests/fixtures/exram-issue23.brd`, SHA-256 `4d62d8d8dc1344476f0fbc4f35627c744a2edff1f994c01fa8f3933e9146940e`. The schematic is not needed for this board-only routing test. The attachment has 3 components, 39 signals and 48 open connections after removing all existing wires/vias. The original routed attachment is a reference result, not an independently executed EAGLE benchmark.

Baseline revision: `71af15fa96127238496a0372379dcb5cf784eaa2`. Same imported board, layer 1/16, DRU clearance 0.1524 mm, trace width 0.254 mm, power width 0.4 mm, drill 0.35 mm, legal via diameter 0.7564 mm, grid request 0.35 mm, trace optimization enabled. The original attached vias have 0.508 mm drills. No increase/decrease of DRU rules.

## Chromium 158.0.8127.0 / Node 24.24.0

| Variant | Revision | Open airwires | Routed | New DRC findings | Vias | Length (mm) | Open after XML reimport |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Low H/V | before | 14 | 34/48 | 0 | 62 | 2001.89 | 14 |
| Low H/V | after | 8 | 40/48 | 0 | 56 | 1924.15 | 8 |
| Medium V/H | before | 7 | 41/48 | 0 | 67 | 2092.04 | 7 |
| Medium V/H | after | 3 | 45/48 | 0 | 86 | 2208.99 | 3 |
| Original attached board | reference | 0 | 48/48 | — | 26 | 2445.23 | — |

The export/reimport DRC delta is zero for all four measured router results. Test `exram-routing.test.mjs` fails on the original code (14 > 8) and passes after. The grid was silently increased to 0.4233 mm; step selection now keeps the requested maximum unless the memory budget requires more. The first Low variant routes six additional connections with fewer vias. The Medium winner improves completion but increases vias and length; length on incomplete boards is not directly comparable to a complete design. No claim of parity with EAGLE.

The remaining Medium variants were also measured with the same input and DOM emulation in Node, to check variant ordering:

| Medium variant | Airwires before → after | Vias before → after | Length before → after (mm) |
| --- | ---: | ---: | ---: |
| H/V | 14 → 9 | 62 → 48 | 2001.89 → 1918.01 |
| Omni bus | 13 → 13 | 95 → 89 | 2408.78 → 2096.93 |
| V/H | 7 → 3 | 67 → 86 | 2092.04 → 2208.99 |
| Congested-first | 20 → 12 | 88 → 72 | 2437.75 → 1784.77 |

All eight results had zero new PCBCraft DRC findings. The Medium V/H winner was additionally verified in Chromium above. These are geometry/connectivity results, not comparable performance timings; concurrent runs were used for the variant sweep.

## Reproduce

```sh
npm run bench:exram -- low 0 0.35
npm run bench:exram -- medium 2 0.35
node --test tests/exram-routing.test.mjs
```

The engineering UI now refuses unvalidated previews and variants with new DRC findings. Existing findings are not presented as newly introduced, and a DRC-legal partial result can still be applied. This is a partial improvement to #23, not a complete resolution. Follow-up: eliminate remaining open connections, compare via counts at equal completion, check additional boards and vendor DRU rules, and independently validate finished boards in EAGLE.

## Follow-up — exact island-aware fine-grid recovery

Baseline for this follow-up: PR #24 first commit `8af7dd6414255787b62b40314f761965984d5f87`. Same fixture, DRU and routing options as above (via cost 14 unless specified). The remaining airwire D7 in Medium V/H at 0.35 mm had identical X/Y endpoints but was electrically disconnected on different layers. The old fine-grid repair walked touching wires by XY distance regardless of layer, could seed the same island on both ends and could lose an initial via transition. It also tried the wider second search only if the first search completed something.

The repair now takes the two distinct copper components from the actual airwire connectivity calculation, retains layer-specific anchors and via transitions, and commits each patch as a transaction only if it reduces open connections and introduces no new DRC findings. An exact DRC rejection rolls back only that candidate, not neighboring successful repairs. The regular final DRC and application gate remain unchanged. The original XML and its rules are unchanged.

| Variant and grid | First PR commit: open / vias / mm | Follow-up: open / vias / mm | New DRC / reimport open |
| --- | ---: | ---: | ---: |
| Low H/V, 0.35 mm | 8 / 56 / 1924.15 | 7 / 57 / 1928.03 | 0 / 7 |
| Medium V/H, 0.35 mm | 3 / 86 / 2208.99 | 2 / 87 / 2209.62 | 0 / 2 |
| Medium V/H, 0.254 mm | 3 / 80 / 2273.44 | 1 / 87 / 2354.32 | 0 / 1 |
| Medium V/H, 0.30 mm | — | 1 / 88 / 2377.05 | 0 / 1 |

All rows use internal PCBCraft DRC and Chromium, including XML export/reimport. The best measured completion is 47/48 (97.9%); the last open connection at 0.254 mm is +5V (IC1.24 to EXROM_V1.P$34). At 0.30 mm the last one is A7. They are **different** routing configurations, not a fully connected reference. Do not compare the lengths of incomplete boards as if all connections were routed.

Sweeps increasing the via-cost setting did not improve the completion/quality tradeoff: for Medium V/H at 0.254 mm, cost 30 gave 6 open / 64 vias, cost 50 gave 6 open / 66 vias. At 0.30 mm, cost 30 gave 2 open / 87 vias. The default via-cost setting stays 14. There is still a large gap to the attached reference of 48/48 and 26 vias; removing redundant vias alone is not a solution to excessive layer changes.

Regression: the synthetic crossing case (opposite layers, same XY, plus a detour around a via-restrict region and a fully blocked region) fails without the layer-aware repair, then passes; the original wires remain preserved. A second real-board browser regression requires 47/48 or better at 0.254 mm with zero new DRC findings and the same result after EAGLE XML reimport. The first PR commit produced 45/48 on that configuration, so the new threshold is evidence-based.

```sh
npm run bench:exram -- medium 2 0.254 14
npm run bench:exram -- medium 2 0.30 30
```


## Follow-up — DRC-checked final via optimization

Baseline: merged PR #24, commit `0e4f9db5385577d459dd4adecfc6d9f31e087d94`. A separate Medium Omni bus run at 0.254 mm / via cost 14 established a fully connected baseline (48/48). The new test reproduced that result and failed on the via count (119). All figures below use the same fixture, routing options and imported DRU on both sides; no rules were relaxed.

| Variant and grid | Before: routed / vias / mm | After: routed / vias / mm | New DRC / reimport open |
| --- | ---: | ---: | ---: |
| Low H/V, 0.35 mm | 41/48 / 57 / 1928.03 | 41/48 / 56 / 1927.29 | 0 / 7 |
| Medium V/H, 0.254 mm | 47/48 / 87 / 2354.32 | 47/48 / 85 / 2352.02 | 0 / 1 |
| Medium Omni bus, 0.254 mm | 48/48 / 119 / 2425.15 | 48/48 / 115 / 2422.84 | 0 / 0 |

The final optimizer examines bounded unbranched subpaths on a graph whose vertices include the copper layer, and proposes shorter or equal-length octilinear shortcuts on one layer. It does not merge connections merely because they share XY coordinates. Each accepted shortcut removes at least one via, passes the configured-clearance spatial check and exact board DRC, and retains full connectivity of the affected signal. The candidate board is immutable until accepted; the index is rebuilt after successful changes. Existing wires/vias are retained, and partial nets, pours, routing regions and specialized rules (e.g. differential pairs, length matching, RF fences, guards and rounded/hand-drawn routing) are deliberately excluded.

The Chromium regression requires 48/48, fewer than 119 vias, no longer total traces and no new DRC after XML export/reimport. A synthetic test covers removal of a two-via hop, preservation of fixed copper, disabling optimization, and rejection of a foreign copper barrier. Search is bounded (up to 24 edges per candidate path, 10,000 traversal steps per net/pass, three sweeps and 48 exact board validations).

The fully connected EXRAM improves by 4 vias (3.4%) and 2.31 mm. **This is incremental, not EAGLE parity:** the attached reference still has only 26 vias, and independent EAGLE verification has not been run. A larger reduction likely needs a different global routing strategy or targeted rip-up of blocking nets instead of only local shortcuts.

```sh
npm run bench:exram -- medium 1 0.254 14
node --test tests/exram-routing.test.mjs
```
