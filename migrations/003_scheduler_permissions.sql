-- Solo el servidor puede reservar búsquedas programadas. La migración 001 retiró el permiso
-- a PUBLIC, pero Supabase lo había concedido además a anon y authenticated.
revoke execute on function public.claim_due_workflows(integer, integer) from public, anon, authenticated;
grant execute on function public.claim_due_workflows(integer, integer) to service_role;
