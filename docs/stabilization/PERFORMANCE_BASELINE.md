# Performance baseline — 2026-12-17

**There is no measured slowdown from 3.17.0 to 3.18.0 in the calculations.** Almost all waiting time is spent on the server. The history calculation in this branch is 2.3 times faster locally, with identical results. On Forge, development 3.19.0 answers in 3.3 s instead of 9.1 s (medians of five runs).

## Hosted, development 3.18.0, five runs each

Times come from the browser's own network record. "Inside Atlassian" is the time that Atlassian's edge reports for the request. It includes our function and Atlassian's gateway, so it is an upper limit for our code.

| Work | Whole call, ms | Inside Atlassian, ms | Network, about |
| --- | --- | --- | --- |
| Crisis Lab, recovery call | 6920, 7691, 4713, 6696, 6778 | 6711, 7556, 4605, 6491, 6648 | 0.1–0.2 s |
| Synthetic history and backtest | 9089, 9616, 8598, 9522, 8301 | 8955, 9412, 8446, 9237, 8200 | 0.1–0.3 s |
| Release Rescue recovery search | 5013, 5810, 4528, 6104, not recorded | fifth run 4617; others not listed here | not separated |
| App start, three calls | 685, 988, 1401 | not separated | not separated |

Crisis Lab from click to verdict took 8.1, 8.5, 5.7, 7.3 and 7.6 s (median 7.6). Of that, loading the scenario took 0.5–1.1 s and the page itself about 0.05–0.1 s.

The older single figures for 3.17.0 (Crisis Lab 5.9 s, history 6.1 s) are inside or below this spread. One run cannot show a regression. The local comparison below can.

## Hosted, development 3.19.0, the same runs on 2026-12-16 UTC

| Work | Whole call, ms | Inside Atlassian, ms | Median, 3.18.0 to 3.19.0 |
| --- | --- | --- | --- |
| Synthetic history and backtest | 4347, 3002, 3147, 4171, 3307 | 4187, 2832, 2982, 4044, 3058 | **9.1 s to 3.3 s** |
| Crisis Lab, recovery call | 6852, 6798, 6314, 5389, 6441 | 6552, 6614, 6045, 5206, 6246 | 6.8 s to 6.4 s |

Crisis Lab from click to verdict took 7.7, 7.9, 7.2, 6.4 and 7.1 s (median 7.2, before 7.6). Its code did not change, so this difference is normal variation.

All five history answers had the same size, and the last one scored 24 of 24 releases. Both result digests are the ones recorded from 3.17.0 and 3.18.0. Every call stayed well under the 6 second backtest limit.

## Local comparison of the same server code

`npm run benchmark:resolvers` in `static/main-custom-ui` runs the real resolvers with stand-ins for Jira and storage. Apple M1, Node 24, medians of 15 runs, in alternating rounds.

| Work | 3.17.0 | 3.18.0 | This branch | Result digests |
| --- | --- | --- | --- | --- |
| Recovery search | 133–138 ms | 130–135 ms | 130 ms | identical |
| History and backtest | 288–295 ms | 293–306 ms | **128–129 ms** | identical |

## Workspace navigation, local browser

Click to first painted frame, processor slowed four times, 15 measurements after one warm-up round, two rounds. No workspace change calls the server.

| Workspace | 3.17.0 | 3.18.0 | This branch |
| --- | --- | --- | --- |
| Executive Command Center | 31, 31 ms | 47, 40 ms | 37, 40 ms |
| Decision Lab | 36, 36 ms | 47, 45 ms | 41, 40 ms |
| Governance & Execution | 11, 11 ms | 16, 14 ms | 13, 14 ms |
| Decision DNA & Trust Center | 32, 32 ms | 40, 37 ms | 35, 36 ms |

**This is a small, real increase:** 3.18.0 draws more on each page and takes about 3–16 ms longer, on a deliberately slow processor. This branch is still 2–9 ms above 3.17.0. All medians stay below 50 ms, so no feature was removed to win it back.

## What was wrong, and what changed

The backtest stops after 6 seconds. On Forge it sometimes reached that limit. An earlier run scored 22 of 24 releases and the last one 24 of 24. Two of the five answers above were also smaller, which fits the same cause, though their counts were not read. So the accuracy figures could change with server speed. The app listed the skipped releases as "time limit reached".

The random draw repeated the same filter and sum for every one of its runs. It now prepares that part once per issue and then does the same additions in the same order. A test pins both result digests to those recorded from the older builds. The limit remains, so a slow server can still reach it.

## Recommendation that needs a decision

Forge takes roughly 30–40 times longer than the local machine. The function has 256 MB. Atlassian documents a default of 512 MB, a maximum of 1,024 MB, and says that more memory also gives [more processor share](https://developer.atlassian.com/platform/forge/manifest-reference/). Raising `memoryMB` is the cheapest likely speed-up. It needs no new scope, but it can affect platform cost, and it was not changed. Measure 512 and 1,024 MB on development with the runs above before choosing.

## Limits

One site, one account, one day, synthetic data. Hosted samples are small. Cold starts were not separated. Atlassian's gateway and our function cannot be told apart from the browser.
