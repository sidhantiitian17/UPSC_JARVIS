-- up
-- Temporary migration number (renumber with python -m jarvis.db.renumber at merge time).
-- Public-domain quote bank (M12.7, M12.9). Popups may only show owner_verified = 1 rows.
create table if not exists quote_bank (
    id text primary key,
    text text not null check (length(trim(text)) > 0),
    author text not null check (length(trim(author)) > 0),
    source_title text not null check (length(trim(source_title)) > 0),
    citation text not null check (length(trim(citation)) > 0),
    public_domain_basis text not null check (length(trim(public_domain_basis)) > 0),
    source_excerpt text not null check (length(trim(source_excerpt)) > 0),
    mains_use_hint text,
    owner_verified integer not null default 0 check (owner_verified in (0, 1)),
    created_at text not null
);

-- down
drop table if exists quote_bank;
