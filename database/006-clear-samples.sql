-- Removes the sample content, so the site starts empty and real articles,
-- albums and photos can be added through the admin area.
--
-- Run once, when you are ready to put real content in. It is safe to run
-- again: there is simply nothing left to remove.
--
-- This does NOT touch admin accounts, questions or the visitor counter.
-- The database stores media links. Manage the files with their hosting provider.

begin;

delete from photos;
delete from albums;
delete from articles;

commit;
