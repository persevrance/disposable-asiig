-- =====================================================================
-- PEMBERSIH: menghapus semua tabel, fungsi, trigger, dan aturan akses
-- yang dibuat schema.sql dan v2.sql. SEMUA DATA ACARA HILANG.
-- Akun login (auth.users) dan file di bucket tidak disentuh.
-- Pakai hanya jika schema.sql gagal karena "already exists".
-- Setelah ini, jalankan schema.sql lalu v2.sql lagi.
-- =====================================================================

drop trigger if exists on_auth_user_created on auth.users;
drop trigger if exists on_auth_user_ready_claim_events on auth.users;

drop policy if exists "unggah foto yang dipesan" on storage.objects;
drop policy if exists "baca foto album"          on storage.objects;
drop policy if exists "pemilik hapus foto acara" on storage.objects;
drop policy if exists "sampul: baca pengelola"   on storage.objects;
drop policy if exists "sampul: unggah"           on storage.objects;
drop policy if exists "sampul: hapus"            on storage.objects;
drop policy if exists "suara: unggah"            on storage.objects;
drop policy if exists "suara: dengar"            on storage.objects;
drop policy if exists "suara: hapus"             on storage.objects;

drop view if exists stored_objects;
drop table if exists job_runs, album_push, email_outbox, orders, promo_codes, creation_waitlist, creator_requests, data_requests, guestbook, album_watch, push_subscriptions, r2_objects,
  photo_reports, favorites, client_errors, downloads, audit_log, user_roles, app_settings,
  photos, event_members, event_invites, events, event_creators, profiles cascade;

drop function if exists
  valid_shot_options(jsonb),
  handle_new_user(), gen_code(), assert_owner(uuid),
  join_event(text), reserve_shot(uuid, uuid), confirm_shot(uuid),
  visible_photos(uuid), get_album(uuid, timestamptz, int),
  my_status(uuid), my_events(), can_create_event(),
  can_upload(text), can_view(text), owns_path(text), viewable_paths(text[]),
  create_event(text, int, int, boolean),
  create_event(text, int, int, boolean, text), create_event(text, int, int, boolean, text, boolean, int),
  create_event(text, int, int, boolean, text, boolean, int, timestamptz, timestamptz),
  set_event(uuid, text, boolean, timestamptz, timestamptz, int, boolean),
  set_event(uuid, jsonb),
  rotate_code(uuid), get_invites(uuid), set_invites(uuid, text[]),
  hide_photo(uuid, boolean), block_member(uuid, uuid, boolean),
  release_pending(uuid, uuid), list_members(uuid), owner_paths(uuid), delete_event(uuid),
  -- v2
  superadmin_ids(), assign_event_creator(uuid, text), claim_assigned_events(),
  valid_film(text), is_superadmin(), my_role(), can_manage(uuid),
  assert_superadmin(), assert_not_banned(), log_audit(text, text, jsonb), get_settings(),
  event_preview(text), claim_downloads(uuid, uuid[]), set_cover(uuid, text),
  get_roll(uuid, uuid), admin_overview(), admin_roles(), admin_set_role(text, text),
  admin_set_settings(jsonb), admin_events(text), admin_users(text),
  admin_ban(uuid, boolean), admin_audit(int),
  my_verified_email(), admin_overdue_events(), admin_client_errors(int),
  admin_events(text, text, text, int, int), admin_users(text, text, int, int),
  admin_audit(int, int, text, text, timestamptz), event_stats(uuid), album_progress(uuid),
  admin_live_events(),
  log_client_error(uuid, text, text, text),
  my_event_quota(), admin_set_event_limit(text, int, int),
  -- tugas otomatis
  job_report(text, boolean, jsonb), purge_due(int), purge_files(uuid, int), purge_finish(uuid, int), orphan_files(int),
  admin_orphans(int), r2_forget(text[]), db_cron_state(), admin_jobs(), jobs_watch(), late_grace(), stamp_event_closed(),
  orders_to_check(int), superseded_orders(uuid, text), drop_order(text), event_open_orders(uuid), admin_order_done(text),
  admin_order_mode(text, boolean), mark_push_result(uuid, text[], text[]), push_due_count(),
  -- fase 3
  open_now(events), owner_bytes(uuid), reserve_shot(uuid, uuid, text),
  get_album(uuid, timestamptz, int, text, uuid), album_owners(uuid), toggle_favorite(uuid),
  duplicate_event(uuid), report_photo(uuid, text, text), list_reports(uuid),
  resolve_reports(uuid, text), admin_trends(int), slideshow_photos(uuid, int),
  admin_set_storage_limit(text, int),
  -- fase 4
  r2_viewable(text[]), r2_deletable(text[]), save_push(text, text, text, text),
  watch_album(uuid, boolean), my_album_watch(uuid), due_album_notifications(),
  mark_album_notified(uuid[]), drop_push(text[]), r2_migration_batch(int),
  add_message(uuid, text, text, int), confirm_message(uuid), list_messages(uuid),
  hide_message(uuid, boolean), delete_message(uuid), owner_voice_paths(uuid),
  can_upload_voice(text), can_hear_voice(text), can_delete_voice(text),
  request_data_deletion(text, uuid, text), my_data_requests(), admin_data_requests(text),
  admin_request_paths(bigint), admin_process_request(bigint, text, text),
  -- pengajuan pembuat acara
  normalize_wa(text), my_creator_request(), request_creator(text, text, date, int, text),
  admin_creator_requests(text), admin_resolve_creator_request(bigint, boolean, text),
  -- kolase v2 dan pengaman kapasitas
  valid_ornament(text), creation_mode_now(text, timestamptz), event_photo_estimate(int, int),
  creation_state(), can_create_event(int, int), set_creation_mode(text, text, timestamptz, int, int),
  join_creation_waitlist(boolean), due_waitlist_notifications(), mark_waitlist_notified(uuid[]),
  capacity_meter(text, numeric, numeric, numeric), capacity_meters(), capacity_peak(jsonb),
  admin_capacity(), capacity_tick(), review_event(uuid),
  -- pembayaran
  valid_price_steps(jsonb, int), price_settings(), price_quote_raw(int, int), promo_discount(text, int),
  price_quote(int, int, text, uuid), apply_order_paid(text, text), start_order(uuid, int, int, text), start_order(uuid, int, int, text, text),
  start_order(uuid, int, int, text, text, boolean, int), shots_cap(), keep_fee(int),
  price_quote_raw(int, int, boolean), price_quote(int, int, text, uuid, boolean, int),
  price_quote(int, int, text, uuid, boolean, int, timestamptz), price_quote(int, int, text, uuid, boolean, int, timestamptz, timestamptz),
  start_order(uuid, int, int, text, text, boolean, int, timestamptz), reschedule_fee(timestamptz, timestamptz),
  set_order_snap(text, text, text), midtrans_notify(text, text, text, text, numeric, numeric), order_status(text),
  event_orders(uuid), admin_orders(text, text, int, int), admin_promos(), admin_save_promo(jsonb),
  admin_set_pay_status(uuid, text),
  -- buat acara v2
  valid_slug(text), slug_available(text, uuid), resolve_slug(text),
  -- notifikasi email
  superadmin_emails(), user_email(uuid), email_kick(text), queue_email(text, text, text, text, jsonb),
  trg_email_orders(), trg_email_reports(), trg_email_events(), trg_email_creator_requests(),
  trg_email_data_requests(), trg_email_capacity(), email_flush(text), email_sent_today(),
  claim_emails(text, int), finish_emails(bigint[], jsonb)
cascade;
