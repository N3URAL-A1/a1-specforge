# Wave 3 evidence (047-needs-hull-reason): merge-check split

Hull run, code = Waves 2 and 3.

| suite | before (origin/main) | after |
|---|---|---|
| a1-pr-merge-check | 364 / 0 | 404 passed, 3 failed (only the three NH-DOC asserts, they turn green in Wave 4) |
| a1-exit2-audit | 36 / 0 | 36 / 0 |

364 pre-existing cases + 40 new passing asserts; NH1 to NH15 all green. `needs_hull` first in `reasons[]`; `suite_red_on_head` stays only with another cause (NH3, NH14). `pre_existing_red` / `--bug` branch untouched.
