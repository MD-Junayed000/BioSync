## Routes

| Prefix         | Auth                | Notes                                                     |
| -------------- | ------------------- | --------------------------------------------------------- |
| `/auth`        | public + bearer     | `register`, `login`, `me`, `logout`. Rate-limited.        |
| `/ingest`      | device API key      | Wearable telemetry; uses `x-device-key` header.           |
| `/patients`    | bearer + RLS        | Per-patient data; `requirePatientAccess` middleware.      |
| `/clinicians`  | bearer (`doctor`/`caregiver`) | Lists assigned patients via `patient_access`.   |
| `/admin`       | bearer (`admin`)    | System owner: metrics, user mgmt, audit log, grants.      |

Public registration is restricted to `role=patient`. Privileged accounts
(`admin`, `doctor`, `caregiver`) must be created by an admin via
`POST /admin/users`.
