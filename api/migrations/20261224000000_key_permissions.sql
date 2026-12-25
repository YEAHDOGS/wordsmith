-- What each agent API key may do, everywhere and in each project, and which keys may change each note.
--   api_tokens.can_create  1: file new notes, projects, designs and tapes
--   api_tokens.can_update  1: change what exists (claim, status, text, triage, attach files, designs, tapes)
--   api_tokens.can_delete  1: delete designs and attached files, archive notes, blank out text, drop design boxes
--   projects.agent_rules   JSON array of { key, deny }: what keys may not do in this project (src/lib/agent-access.js).
--                          key is an api_tokens id or '*' for the rest; deny lists read, create, update, delete
--   notes.agent_access     'any' key with can_update, only the 'chosen' keys in agent_keys, or 'none' (read only to keys)
--   notes.agent_keys       JSON array of api_tokens ids, used while agent_access is 'chosen'
-- Every key can read, except projects that deny it. Keys made before this migration keep everything they could do; the owner narrows them in
-- Settings. New keys start without can_delete (api/functions/api/tokens/index.js).
-- Recovery: additive only. Old Workers and app builds never read or write the new columns, so rolling the code back
-- needs no database change (keys then go back to full access until the code returns).
ALTER TABLE api_tokens ADD COLUMN can_create INTEGER NOT NULL DEFAULT 1;
ALTER TABLE api_tokens ADD COLUMN can_update INTEGER NOT NULL DEFAULT 1;
ALTER TABLE api_tokens ADD COLUMN can_delete INTEGER NOT NULL DEFAULT 1;
ALTER TABLE projects ADD COLUMN agent_rules TEXT NOT NULL DEFAULT '[]';
ALTER TABLE notes ADD COLUMN agent_access TEXT NOT NULL DEFAULT 'any';
ALTER TABLE notes ADD COLUMN agent_keys TEXT NOT NULL DEFAULT '[]';
