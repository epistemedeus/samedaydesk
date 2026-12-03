-- Render into the existing private Care schema with care-enrollment.mjs.
alter table public.care_orders drop constraint if exists care_orders_check;
alter table public.care_orders drop constraint if exists care_orders_amount_cents_check;
alter table public.care_orders add constraint care_orders_amount_cents_check check ((offer, amount_cents) in (
  ('agent_front_door', 24900), ('keep_it_working', 10000), ('machine_payment_route', 49900),
  ('agent_storefront', 99900), ('legacy_skill_watch', 1200),
  ('agent_workflow', 14900), ('agent_mcp_server', 34900), ('agent_first_use_report', 4900)
));
