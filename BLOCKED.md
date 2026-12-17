# Blocked on Nick

Nothing in the build is blocked. The browser Fiber node shipped inside its 3-hour timebox: it is live in the hosted app and passes `pnpm e2e:browser`. The steps below need Nick's account or his decision.

| # | Action | Why it needs Nick |
| --- | --- | --- |
| 1 | **Publish the repo.** Create a public GitHub repo (e.g. `doro`), then `git remote add origin … && git push -u origin main` from `projects/doro`. | The rule for this build is no remote and no push until Nick decides. Judges will want a code link. |
| 2 | **Record the demo video.** About 3 min, following the beats in `specs/doro-fiber.md`. Use two phones, or the browser plus a phone, against https://doro-fiber.vercel.app. Show the door phone in airplane mode. | It needs a go-ahead and the voice choice. The form's video field is "TBD" until then. |
| 3 | **Submit on CKBoost** using `HACKATHON_SUBMISSION_FORM.md`, after a pass to rewrite the copy in your own words. | It needs Nick's CKBoost account. The rules also say "Do not submit unedited AI generated content." |
| 4 | Optional: **run a real small meetup** on testnet (5–10 people) and replace "Builders Night (demo event)" with it. | It needs real people. The judges' feedback in `research/fiber-dec17/LOOP-RESULTS.md` asked for real organiser demand. |

## Keep it running until judging

- The VPS services are `hk-doro-org`, `hk-doro-buyer` and `hk-doro-api`, all under `/opt/hk/doro/`. Each fnn node is capped at `MemoryMax=600M`.
- The organiser can receive about 150 CKB per bottle channel. When its inbound drops below 60 CKB, the rebalancer keysends 100 CKB back to the demo buyer. This was verified on Dec 17: payment `0x4fb5d8eb…f7a8`.
- The demo wallet is rate-limited to 6 payments per IP per 10 min and 300 per day. The faucet proxy is limited to 2 per IP per hour and 40 per day.
- If bottle (the public testnet peer) goes down, all payments fail. Nothing in this repo can fix that; the app reports the node error as is.
