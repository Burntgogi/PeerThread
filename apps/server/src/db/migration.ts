export const initialMigration = `
CREATE TABLE papers (
  id INTEGER PRIMARY KEY AUTOINCREMENT, sha256 TEXT NOT NULL UNIQUE CHECK(length(sha256)=64 AND sha256 NOT GLOB '*[^0-9a-f]*'),
  revision INTEGER NOT NULL DEFAULT 1, title TEXT NOT NULL, authors TEXT NOT NULL DEFAULT '[]', year INTEGER,
  venue TEXT, doi TEXT, arxiv_id TEXT, abstract TEXT, lang TEXT, warnings TEXT NOT NULL DEFAULT '[]',
  normalized_text TEXT, extraction TEXT, page_count INTEGER NOT NULL DEFAULT 0, post_count INTEGER NOT NULL DEFAULT 0,
  revealed_seq INTEGER NOT NULL DEFAULT 0, read_seq INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL CHECK(status IN ('ingesting','ready','failed')), error_code TEXT, error TEXT,
  pdf_state TEXT NOT NULL DEFAULT 'kept' CHECK(pdf_state IN ('kept','dropped')), pdf_bytes INTEGER NOT NULL,
  created_at TEXT NOT NULL, last_opened_at TEXT, finished_at TEXT,
  CHECK(read_seq BETWEEN 0 AND revealed_seq AND revealed_seq <= post_count)
);
CREATE TABLE sections (
  id INTEGER PRIMARY KEY AUTOINCREMENT, paper_id INTEGER NOT NULL REFERENCES papers ON DELETE CASCADE,
  ord INTEGER NOT NULL, level INTEGER NOT NULL, title TEXT NOT NULL, kind TEXT NOT NULL,
  first_seq INTEGER NOT NULL, last_seq INTEGER NOT NULL, UNIQUE(paper_id,ord), UNIQUE(paper_id,id)
);
CREATE TABLE refs (
  id INTEGER PRIMARY KEY AUTOINCREMENT, paper_id INTEGER NOT NULL REFERENCES papers ON DELETE CASCADE,
  label TEXT NOT NULL, text TEXT NOT NULL
);
CREATE INDEX refs_paper ON refs(paper_id);
CREATE TABLE agents (
  id INTEGER PRIMARY KEY AUTOINCREMENT, handle TEXT NOT NULL COLLATE NOCASE UNIQUE, spec TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE agent_usage (agent_id INTEGER NOT NULL REFERENCES agents ON DELETE CASCADE, day TEXT NOT NULL, tokens INTEGER NOT NULL, PRIMARY KEY(agent_id,day));
CREATE TABLE posts (
  id INTEGER PRIMARY KEY AUTOINCREMENT, paper_id INTEGER NOT NULL REFERENCES papers ON DELETE CASCADE,
  seq INTEGER, section_id INTEGER, thread_id INTEGER, thread_pos INTEGER, thread_len INTEGER,
  parent_id INTEGER, root_id INTEGER, agent_id INTEGER REFERENCES agents ON DELETE SET NULL,
  author_type TEXT NOT NULL, kind TEXT NOT NULL, status TEXT NOT NULL, text TEXT NOT NULL,
  source TEXT, src_start INTEGER, src_end INTEGER, meta TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL,
  UNIQUE(paper_id,seq), UNIQUE(paper_id,id),
  FOREIGN KEY(paper_id,section_id) REFERENCES sections(paper_id,id) ON DELETE CASCADE,
  FOREIGN KEY(paper_id,parent_id) REFERENCES posts(paper_id,id) ON DELETE CASCADE,
  FOREIGN KEY(paper_id,root_id) REFERENCES posts(paper_id,id) ON DELETE CASCADE,
  CHECK((author_type='paper' AND seq IS NOT NULL AND seq>0 AND parent_id IS NULL AND root_id IS NULL AND section_id IS NOT NULL)
    OR (author_type IN ('user','agent') AND seq IS NULL AND section_id IS NULL AND parent_id IS NOT NULL AND root_id IS NOT NULL))
);
CREATE INDEX posts_parent ON posts(parent_id);
CREATE INDEX posts_root ON posts(root_id);
CREATE INDEX posts_section ON posts(section_id);
CREATE INDEX posts_agent ON posts(agent_id);
CREATE TABLE paper_batches (
  paper_id INTEGER NOT NULL REFERENCES papers ON DELETE CASCADE, revision INTEGER NOT NULL,
  first_seq INTEGER NOT NULL, last_seq INTEGER NOT NULL CHECK(last_seq>=first_seq),
  PRIMARY KEY(paper_id,revision,first_seq)
);
CREATE TABLE likes (
  post_id INTEGER PRIMARY KEY REFERENCES posts ON DELETE CASCADE, note TEXT, liked_at TEXT NOT NULL
);
CREATE TABLE collections (
  id INTEGER PRIMARY KEY AUTOINCREMENT, parent_id INTEGER REFERENCES collections ON DELETE CASCADE,
  kind TEXT NOT NULL, name TEXT NOT NULL, color TEXT, icon TEXT, sort INTEGER NOT NULL, created_at TEXT NOT NULL
);
CREATE INDEX collections_parent ON collections(parent_id);
CREATE TABLE collection_papers (
  collection_id INTEGER NOT NULL REFERENCES collections ON DELETE CASCADE, paper_id INTEGER NOT NULL REFERENCES papers ON DELETE CASCADE,
  added_at TEXT NOT NULL, PRIMARY KEY(collection_id,paper_id)
);
CREATE INDEX collection_papers_paper ON collection_papers(paper_id);
CREATE TABLE collection_posts (
  collection_id INTEGER NOT NULL REFERENCES collections ON DELETE CASCADE, post_id INTEGER NOT NULL REFERENCES posts ON DELETE CASCADE,
  added_at TEXT NOT NULL, PRIMARY KEY(collection_id,post_id)
);
CREATE INDEX collection_posts_post ON collection_posts(post_id);
CREATE TABLE agent_jobs (
  id INTEGER PRIMARY KEY AUTOINCREMENT, agent_id INTEGER REFERENCES agents ON DELETE SET NULL,
  paper_id INTEGER NOT NULL REFERENCES papers ON DELETE CASCADE, revision INTEGER NOT NULL,
  trigger_post_id INTEGER NOT NULL REFERENCES posts ON DELETE CASCADE, target_post_id INTEGER NOT NULL REFERENCES posts ON DELETE CASCADE,
  reply_post_id INTEGER NOT NULL REFERENCES posts ON DELETE CASCADE, status TEXT NOT NULL, instruction TEXT NOT NULL,
  prompt TEXT NOT NULL, reserved INTEGER NOT NULL, budget_day TEXT NOT NULL, error_code TEXT, error TEXT,
  input_tokens INTEGER, output_tokens INTEGER, created_at TEXT NOT NULL, started_at TEXT, finished_at TEXT, last_seq_no INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX jobs_reply ON agent_jobs(reply_post_id);
CREATE INDEX jobs_trigger ON agent_jobs(trigger_post_id);
CREATE INDEX jobs_target ON agent_jobs(target_post_id);
CREATE INDEX jobs_paper ON agent_jobs(paper_id);
CREATE INDEX jobs_budget ON agent_jobs(agent_id,budget_day);
CREATE INDEX jobs_queue ON agent_jobs(status,id);
CREATE TABLE requests (
  id TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, anchor_post_id INTEGER NOT NULL REFERENCES posts ON DELETE CASCADE,
  reply_id INTEGER REFERENCES posts ON DELETE CASCADE, job_ids TEXT NOT NULL
);
CREATE INDEX requests_anchor ON requests(anchor_post_id);
CREATE INDEX requests_reply ON requests(reply_id);
CREATE TABLE notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT, type TEXT NOT NULL, paper_id INTEGER NOT NULL REFERENCES papers ON DELETE CASCADE,
  post_id INTEGER REFERENCES posts ON DELETE CASCADE, agent_id INTEGER REFERENCES agents ON DELETE SET NULL,
  text TEXT NOT NULL, read_at TEXT, created_at TEXT NOT NULL
);
CREATE INDEX notifications_paper ON notifications(paper_id);
CREATE INDEX notifications_post ON notifications(post_id);
CREATE INDEX notifications_agent ON notifications(agent_id);
CREATE TABLE daily_stats (day TEXT PRIMARY KEY, likes INTEGER NOT NULL DEFAULT 0, batches INTEGER NOT NULL DEFAULT 0);
CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE VIEW searchable_posts AS SELECT id,text FROM posts WHERE status='done';
CREATE VIRTUAL TABLE posts_fts USING fts5(text,content='searchable_posts',content_rowid='id');
CREATE TRIGGER posts_fts_insert AFTER INSERT ON posts WHEN new.status='done' BEGIN
  INSERT INTO posts_fts(rowid,text) VALUES(new.id,new.text);
END;
CREATE TRIGGER posts_fts_delete AFTER DELETE ON posts WHEN old.status='done' BEGIN
  INSERT INTO posts_fts(posts_fts,rowid,text) VALUES('delete',old.id,old.text);
END;
CREATE TRIGGER posts_fts_update AFTER UPDATE OF status,text ON posts BEGIN
  INSERT INTO posts_fts(posts_fts,rowid,text) SELECT 'delete',old.id,old.text WHERE old.status='done';
  INSERT INTO posts_fts(rowid,text) SELECT new.id,new.text WHERE new.status='done';
END;
INSERT INTO posts_fts(posts_fts) VALUES('rebuild');
INSERT INTO posts_fts(posts_fts,rank) VALUES('integrity-check',1);
`

export const round2Migration = `
UPDATE papers SET revision=2 WHERE revision=1 AND status='ingesting';
ALTER TABLE agent_jobs ADD COLUMN cost REAL;
CREATE TABLE local_providers (id TEXT PRIMARY KEY, spec TEXT NOT NULL);
CREATE TABLE agent_threads (
  id INTEGER PRIMARY KEY REFERENCES posts ON DELETE CASCADE,
  paper_id INTEGER NOT NULL REFERENCES papers ON DELETE CASCADE,
  kind TEXT NOT NULL, section_id INTEGER REFERENCES sections ON DELETE CASCADE,
  anchor_seq INTEGER
);
CREATE INDEX agent_threads_paper ON agent_threads(paper_id,id);
`

export const annotationMigration = `
CREATE TABLE reading_anchors (
  post_id INTEGER PRIMARY KEY REFERENCES posts ON DELETE CASCADE,
  exact TEXT NOT NULL, prefix TEXT NOT NULL, suffix TEXT NOT NULL, page INTEGER
);
CREATE TABLE detached_records (
  id INTEGER PRIMARY KEY AUTOINCREMENT, paper_id INTEGER NOT NULL REFERENCES papers ON DELETE CASCADE,
  revision INTEGER NOT NULL, original_post_id INTEGER NOT NULL, exact TEXT NOT NULL,
  prefix TEXT NOT NULL, suffix TEXT NOT NULL, page INTEGER, post_text TEXT NOT NULL,
  author_type TEXT NOT NULL, liked_at TEXT, like_note TEXT, created_at TEXT NOT NULL,
  UNIQUE(paper_id,original_post_id)
);
CREATE INDEX detached_by_paper ON detached_records(paper_id,id);
`


export const dailyReaderMigration = `
ALTER TABLE papers ADD COLUMN resume_seq INTEGER NOT NULL DEFAULT 0;
ALTER TABLE papers ADD COLUMN resume_at INTEGER NOT NULL DEFAULT 0;
UPDATE papers SET resume_seq=read_seq;
CREATE TABLE restored_quotes (post_id INTEGER PRIMARY KEY REFERENCES posts ON DELETE CASCADE, exact TEXT NOT NULL, page INTEGER);
CREATE TABLE reading_list_refs (
  paper_id INTEGER NOT NULL REFERENCES papers ON DELETE CASCADE,
  text TEXT NOT NULL,
  PRIMARY KEY(paper_id,text)
);
`

export const detachedCollectionMigration = `
CREATE TABLE detached_collection_posts (
  record_id INTEGER NOT NULL REFERENCES detached_records ON DELETE CASCADE,
  collection_id INTEGER NOT NULL REFERENCES collections ON DELETE CASCADE,
  added_at TEXT NOT NULL,
  PRIMARY KEY(record_id,collection_id)
);
CREATE INDEX detached_collection_by_collection ON detached_collection_posts(collection_id);
`

export const citationKeyMigration = `
ALTER TABLE papers ADD COLUMN citekey TEXT;
UPDATE papers SET citekey='xp-' || id;
CREATE UNIQUE INDEX papers_citekey ON papers(lower(citekey));
CREATE TRIGGER default_citekey AFTER INSERT ON papers WHEN NEW.citekey IS NULL
BEGIN
  UPDATE papers SET citekey='xp-' || NEW.id WHERE id=NEW.id;
END;
`

export const privatePaperMigration = `
ALTER TABLE papers ADD COLUMN ai_policy TEXT NOT NULL DEFAULT 'allow_configured'
CHECK(ai_policy IN ('allow_configured','blocked'));
`

export const citationReviewMigration = `
ALTER TABLE papers ADD COLUMN page_ranges TEXT NOT NULL DEFAULT '[]';
CREATE TABLE citation_reviews (
  paper_id INTEGER NOT NULL REFERENCES papers ON DELETE CASCADE,
  page INTEGER NOT NULL, source_text TEXT NOT NULL, quote TEXT NOT NULL,
  end_page INTEGER NOT NULL, checked_at TEXT NOT NULL,
  PRIMARY KEY(paper_id,page,source_text)
) WITHOUT ROWID;
`

export const abstractMigration = `
ALTER TABLE papers ADD COLUMN abstract_kind TEXT CHECK(abstract_kind IN ('explicit','inferred','none'));
`
