-- Admins can edit user profile fields and delete accounts, but cannot promote users.
drop function if exists public.admin_set_user_role(uuid,text);
drop function if exists public.admin_set_user_role_from_api(uuid,uuid,text);

notify pgrst, 'reload schema';
