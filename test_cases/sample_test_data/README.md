# Sample Test Data — Surajya AI

This directory contains ready-to-use fixtures aligned with Surajya AI's runtime schemas and API routes:

| File / Folder | Purpose |
| :--- | :--- |
| `grievance_intake_samples.json` | Multilingual intake test payloads (English, हिंदी, मराठी), sensitive whistleblower case (`IDENTITY_SHIELD` / `HUMAN_REVIEW`), duplicate cluster pair, and citizen dispute payload. |
| `security_and_workflow_samples.json` | Payloads for **Extension 02** (`POST /api/security/scan`) and **Extension 03** (`POST /api/security/workflow-trace`). |
| `policy_snapshot_v3/*.csv` | Complete 4-CSV policy bundle (`department_directory.csv`, `grievance_category_master.csv`, `local_rules.csv`, `fields.csv`) ready for upload in the **Policy Update Lab** (`POST /api/policy/snapshots`). |
