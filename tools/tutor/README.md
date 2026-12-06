# TEF Master study plan and coach

What it is: a "My Plan" page that builds a day-by-day study plan, plus a coach chat that can change the plan.

## How it works, in four lines

1. `build-index.js` reads the lesson pages and writes `js/tutor/units.json` (246 lessons). Run it again when a lesson page changes.
2. `js/tutor/planner.js` builds the plan in the browser. It costs nothing and can only use lessons that are in the index.
3. The chat sends one message to `netlify/functions/tutor-chat.js`. The AI returns a short reply plus commands. It never writes the plan.
4. The planner checks every command. A command it does not know, or one outside the limits, is dropped.

## Files

| File | Job |
|---|---|
| `pages/plan.html`, `js/tutor/plan-ui.js` | The page |
| `js/tutor/planner.js`, `js/tutor/units.json` | The plan engine and the lesson index |
| `js/tutor/deeplink.js` | Opens one lesson from the plan and shows "Done. Back to my plan" |
| `server/tutor-core.js`, `netlify/functions/tutor-chat.js` | The coach endpoint |
| `db/2026-12-06_tutor_usage.sql` | Daily caps and the spend brake (already applied to the TEFFMASTER database) |
| `tools/tutor/` | Tests |

## Limits that protect the money

| Limit | Value | Where |
|---|---|---|
| Messages per learner per day | 20 (Self-Study, $39) or 100 (Exam Coach, $99) | `CAPS` in `server/tutor-core.js`, enforced in the database by `tutor_claim` |
| Coach included for | 90 days from purchase, or from launch for earlier buyers | `WINDOW_DAYS`, env `TUTOR_LAUNCH_DATE` (YYYY-MM-DD) |
| All learners together per day | $5 | env `TUTOR_DAILY_BUDGET_USD` |
| Off switch | set env `TUTOR_ENABLED=false` | no redeploy of code needed, only a redeploy to pick up the env |
| Message length | 500 characters | `LIMITS` |

If the database cannot count a message, the coach refuses. It never answers uncounted.

## Run the tests

```
sh tools/tutor/run-all.sh          # everything, about 4 minutes
node tools/tutor/dev-server.js     # local copy with a scripted fake coach: http://localhost:8788/pages/plan.html
node tools/tutor/test-live.js https://<preview-host>   # 24 real coach messages, costs about 5 cents
```

## Known limits (honest list)

- Access is by purchase email only, as on the rest of the site. Someone who knows a buyer's email can use that buyer's 20 messages. The daily cap and the $5 brake bound the cost.
- Chat history lives in the browser only. It does not follow the learner to another device. The plan and the finished lessons do.
- Reviews are reminders. The page does not track whether a review was done.
- The lesson bank is about 16 hours. At 30 minutes a day new lessons end after about 7 weeks. After that the plan is review.
- The coach cannot hear speech and does not mark writing.
