# Demo Flow

1. Seed the database (idempotent):

   ```
   npm run seed
   ```

2. Start ingestion (sends 30 vitals samples over ~1 minute):

   ```
   npm run demo:ingest
   ```

3. Open the dashboard at `http://localhost:3000`, sign in as one of the demo
   users, and watch the live updates.

4. Run the smoke test (asserts auth, RBAC, RLS, WebSocket):

   ```
   npm run smoke
   ```

## Demo credentials (dev only)

| Role      | Email                   | Password           |
| --------- | ----------------------- | ------------------ |
| admin     | admin@demo.local        | AdminDemo!2026     |
| doctor    | doctor@demo.local       | DoctorDemo!2026    |
| caregiver | caregiver@demo.local    | CareDemo!2026      |
| patient   | patient1@demo.local     | PatientDemo!2026   |

> Rotate these and the `DEMO_DEVICE_KEY` before any non-local deployment.
