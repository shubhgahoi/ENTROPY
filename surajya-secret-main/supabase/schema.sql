-- Enable pgvector extension for 768-dim Gemini embedding vectors (gemini-embedding-2)
create extension if not exists vector;

-- 1. Grievance Category Master (Dynamic Policy Gatekeeper source of truth)
create table if not exists public.grievance_category_master (
  id text primary key,
  category_name text not null,
  department text not null,
  sla_days integer not null default 2,
  sensitive boolean not null default false,
  identity_hiding boolean not null default false,
  auto_resolution_allowed boolean not null default true,
  description text,
  created_at timestamptz not null default now()
);

-- 2. Department Directory (Officer & Webhook Routing)
create table if not exists public.department_directory (
  id text primary key,
  department text not null,
  taluka text not null default 'ALL',
  officer_name text not null,
  officer_email text not null,
  officer_phone text not null,
  supervisor_name text not null,
  supervisor_phone text not null,
  mock_webhook_id text not null
);

-- 3. Historical Grievances (800-row RAG Memory seeded via POST /api/admin/seed-history)
create table if not exists public.mock_grievance_history (
  id text primary key,
  taluka text not null,
  locality text,
  category_id text,
  department text,
  clean_description text not null,
  resolution_summary text,
  resolution_hours numeric,
  resolved_at timestamptz,
  embedding vector(768)
);

create index if not exists idx_mock_history_embedding
  on public.mock_grievance_history using ivfflat (embedding vector_cosine_ops)
  with (lists = 20);

-- 4. Active Grievances (Live Citizen Submissions & Clusters)
create table if not exists public.active_grievances (
  grievance_id text primary key,
  title text not null,
  clean_description text not null,
  category_id text references public.grievance_category_master(id),
  department text not null,
  taluka text not null,
  locality text not null,
  lat double precision not null,
  lng double precision not null,
  urgency text not null,
  sentiment text,
  confidence numeric not null,
  routing_mode text not null default 'AUTO_DISPATCH',
  status text not null default 'Open',
  identity_masked boolean not null default false,
  citizen_name text,
  citizen_contact text,
  assigned_officer text,
  cluster_id text not null,
  report_count integer not null default 1,
  sla_days integer not null,
  sla_due_at timestamptz not null,
  sla_risk text not null default 'NORMAL',
  supervisor_alert text,
  policy_rule_applied text,
  langfuse_trace_url text,
  precedent_cases jsonb default '[]'::jsonb,
  dispute_reason text,
  resolution_notes text,
  before_photo_url text,
  after_photo_url text,
  vision_verification_note text,
  citizen_confirmed_resolution boolean not null default false,
  embedding vector(768),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 5. Simulated Dispatches (WhatsApp / Email / Webhook Dispatch Ledger)
create table if not exists public.simulated_dispatches (
  id uuid primary key default gen_random_uuid(),
  grievance_id text not null references public.active_grievances(grievance_id) on delete cascade,
  channel text not null,
  recipient text not null,
  subject text,
  message text not null,
  webhook_id text,
  delivery_status text not null default 'DELIVERED',
  payload jsonb default '{}'::jsonb,
  created_at timestamptz not null default now()
);

-- 6. Immutable Audit Logs
create table if not exists public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  grievance_id text,
  taluka text,
  actor text not null default 'AI_SYSTEM',
  model text,
  confidence numeric,
  action text not null,
  reasoning text not null,
  policy_rule_applied text,
  langfuse_trace_url text,
  latency_ms integer,
  created_at timestamptz not null default now()
);

-- 6A. Policy Update Lab Tables (Atomic Versioned Snapshots, Local Rules, Fields)
create table if not exists public.local_rules (
  id text primary key,
  category_id text not null,
  taluka text not null,
  department_id text,
  sla_days integer,
  escalation_hours integer,
  escalation_hours_spec text,
  require_review boolean,
  auto_resolution_allowed boolean,
  evidence_mode text,
  required_fields text,
  notes text,
  created_at timestamptz not null default now()
);

create table if not exists public.policy_fields (
  field_id text primary key,
  field_name text not null,
  prompt text,
  field_type text not null,
  category_id text,
  department_id text,
  required boolean not null default false,
  sensitive boolean not null default false,
  pii boolean not null default false,
  visible boolean not null default true,
  min_length integer,
  max_length integer,
  min_value numeric,
  max_value numeric,
  "constraint" text,
  display_order integer,
  sla_days integer,
  escalation_hours integer,
  escalation_hours_spec text,
  options text,
  description text,
  created_at timestamptz not null default now()
);

create table if not exists public.policy_versions (
  id text primary key,
  version_name text not null,
  version_number integer,
  status text not null,
  is_current boolean not null default false,
  content_hash text not null,
  row_counts jsonb not null default '{}'::jsonb,
  error_details jsonb,
  snapshot_payload jsonb,
  reevaluation_summary jsonb,
  created_at timestamptz not null default now()
);

alter table public.local_rules add column if not exists escalation_hours_spec text;
alter table public.local_rules add column if not exists evidence_mode text;
alter table public.local_rules add column if not exists required_fields text;

alter table public.policy_fields add column if not exists prompt text;
alter table public.policy_fields add column if not exists min_value numeric;
alter table public.policy_fields add column if not exists max_value numeric;
alter table public.policy_fields add column if not exists "constraint" text;
alter table public.policy_fields add column if not exists escalation_hours_spec text;

alter table public.policy_versions add column if not exists version_number integer;
alter table public.policy_versions add column if not exists snapshot_payload jsonb;
alter table public.policy_versions add column if not exists reevaluation_summary jsonb;

create index if not exists idx_policy_versions_is_current
  on public.policy_versions (is_current) where is_current = true;
create index if not exists idx_policy_versions_created_at
  on public.policy_versions (created_at desc);


-- 7. Vector RAG Memory RPC
create or replace function public.match_historical_grievances(
  query_embedding vector(768),
  match_count int default 3,
  match_threshold float default 0.35
)
returns table (
  id text,
  taluka text,
  locality text,
  category_id text,
  department text,
  clean_description text,
  resolution_summary text,
  resolution_hours numeric,
  similarity float
)
language sql stable
as $$
  select
    h.id,
    h.taluka,
    h.locality,
    h.category_id,
    h.department,
    h.clean_description,
    h.resolution_summary,
    h.resolution_hours,
    1 - (h.embedding <=> query_embedding) as similarity
  from public.mock_grievance_history h
  where h.embedding is not null
    and 1 - (h.embedding <=> query_embedding) >= match_threshold
  order by h.embedding <=> query_embedding
  limit match_count;
$$;

-- 8. Ensure service_role & PostgREST roles have required table/sequence/function privileges
grant usage on schema public to postgres, anon, authenticated, service_role;
grant all on all tables in schema public to postgres, service_role;
grant all on all sequences in schema public to postgres, service_role;
grant execute on all functions in schema public to postgres, anon, authenticated, service_role;


