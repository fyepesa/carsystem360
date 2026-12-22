-- Defensa adicional en Supabase: la aplicación entra con el rol postgres desde el servidor y no usa la API pública.
-- Hoy la RLS sin políticas ya bloquea a anon/authenticated; esto les quita además los permisos sobre las tablas, para que
-- una tabla futura creada sin RLS tampoco quede expuesta. No cambia datos ni estructura.
-- Reversa: GRANT ALL ON ALL TABLES IN SCHEMA public TO anon, authenticated; (y lo mismo para secuencias y funciones).
BEGIN;
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon, authenticated;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon, authenticated;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON TABLES FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM anon, authenticated;
COMMIT;
