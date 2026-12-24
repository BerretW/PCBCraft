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
