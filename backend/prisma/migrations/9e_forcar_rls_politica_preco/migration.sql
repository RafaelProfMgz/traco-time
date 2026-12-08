BEGIN;

-- O RLS de politica_preco vale também para o dono da tabela; só superuser ou BYPASSRLS o ignoram.
ALTER TABLE public.politica_preco FORCE ROW LEVEL SECURITY;

COMMIT;
