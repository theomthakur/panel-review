# Panel Review

**[Open the Render demo](https://panel-review-demo.onrender.com/)** · Enter the demo passcode provided separately. Access is remembered for 60 minutes in that browser.

Panel Review helps a product manager investigate wall-panel leaks and decide whether to ask engineering to review a design revision or field operations to check installation. Both synthetic scenarios show the same overall leak rates. The evidence behind those rates changes the next step.

## Try the demo

1. Choose **Start walkthrough** under **Reviewer resources**. Compare **Crews balanced** with **One crew dominates** to see why the recommendation changes.
2. Open **View evidence → Follow one complaint** to trace the installed panel from Procore through NetSuite, Arena PLM, and SolidWorks PDM.
3. Open the recommended request preview. The investigation is read-only, and a request is saved in the demo only if you confirm it.
4. Explore **Analytics** for evidence coverage, pilot KPIs, and estimated ROI. In **Ask AI**, try **“Tell me about the complaints”** and open the evidence behind the reply.

The sidebar also has a **System diagram** and a five-slide **Presentation**. For the API contract and measured AI checks, see [CONTRACT.md](CONTRACT.md) and [the evaluation summary](evals/RESULTS.md).

## Run locally

Requires Node.js 24 and npm. From the repository root:

```bash
npm run setup
npm run dev
```

Open [localhost:5173](http://localhost:5173). To enable live Ask AI, copy `.env.example` to `.env`, set `OPENROUTER_API_KEY`, and restart the app. Investigation, evidence, and request previews work without a model key.

```bash
npm run typecheck
npm test
npx playwright install chromium
npm run e2e
npm run e2e:ask
```

## Demo scope

React and TypeScript serve the interface. The Express API joins synthetic source records in memory, computes rates and decision checks, and controls which requests can be previewed and saved. The proposed production design uses Postgres, enterprise sign-in, and source-system approval workflows. The hosted demo uses a shared passcode, simulated identities, and temporary records.
