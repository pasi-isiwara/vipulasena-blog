-- Associate each sheet-managed article with its source spreadsheet and tab.
alter table articles add column if not exists sheet_source text;
create index if not exists articles_sheet_source on articles (sheet_source) where sheet_source is not null;
