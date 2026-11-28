-- รันสคริปต์นี้ใน Supabase -> SQL Editor เพื่อสร้างตารางเก็บสถานะไฟ LED และเปิดใช้งาน Realtime

create table if not exists public.led_logs (
  id bigint generated always as identity primary key,
  status text not null check (status in ('ON', 'OFF')),
  brightness_pct integer not null check (brightness_pct >= 0 and brightness_pct <= 100),
  pwm_value integer not null check (pwm_value >= 0 and pwm_value <= 255),
  log_date date not null,
  log_time time not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_led_logs_created_at
  on public.led_logs (created_at desc);

-- เปิด Row Level Security (RLS) และกำหนดสิทธิ์สำหรับเว็บและสคริปต์ส่งข้อมูล
alter table public.led_logs enable row level security;

drop policy if exists "Allow public read led_logs" on public.led_logs;
create policy "Allow public read led_logs"
  on public.led_logs
  for select
  to anon, authenticated
  using (true);

drop policy if exists "Allow public insert led_logs" on public.led_logs;
create policy "Allow public insert led_logs"
  on public.led_logs
  for insert
  to anon, authenticated
  with check (true);

-- เปิดการส่งข้อมูลแบบ Realtime ให้ตาราง led_logs (สำหรับกราฟบน GitHub Pages)
do $$
begin
  alter publication supabase_realtime add table public.led_logs;
exception
  when duplicate_object then null;
end $$;


