-- BriefReady database schema (PostgreSQL)
-- Mirrors the data the frontend prototype keeps in localStorage:
-- users, posts, comments/reviews, offers, deals, checkpoints, notifications,
-- message requests, conversations, follows and project reviews.
-- AI tables at the bottom are placeholders for the AI review step (built later).

CREATE EXTENSION IF NOT EXISTS pgcrypto;  -- gen_random_uuid()

-- ---------- ENUMS ----------
CREATE TYPE user_role      AS ENUM ('client', 'freelancer');
CREATE TYPE point_status   AS ENUM ('Comment', 'Confirmed', 'Unclear', 'Missing');
CREATE TYPE request_status AS ENUM ('pending', 'accepted', 'declined');

-- ---------- USERS ----------
CREATE TABLE users (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name          TEXT NOT NULL,
  email         TEXT NOT NULL,
  -- TODO: plain text for now (hashing postponed by team decision).
  -- Before any real use, store a bcrypt/argon2 hash here instead.
  password      TEXT NOT NULL,
  role          user_role NOT NULL,            -- fixed at signup
  username      TEXT NOT NULL,
  headline      TEXT NOT NULL DEFAULT '',
  about         TEXT NOT NULL DEFAULT '',
  phone         TEXT NOT NULL DEFAULT '',
  organization  TEXT NOT NULL DEFAULT '',
  skills        TEXT[] NOT NULL DEFAULT '{}',
  portfolio     TEXT NOT NULL DEFAULT '',
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- case-insensitive uniqueness, as the frontend lowercases emails
CREATE UNIQUE INDEX users_email_uniq    ON users (lower(email));
CREATE UNIQUE INDEX users_username_uniq ON users (lower(username));

CREATE TABLE follows (
  follower_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  followed_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (follower_id, followed_id),
  CHECK (follower_id <> followed_id)
);

-- ---------- POSTS ----------
CREATE TABLE posts (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,  -- the client
  title       TEXT NOT NULL,
  description TEXT NOT NULL,
  deadline    TEXT NOT NULL DEFAULT '',        -- frontend stores the raw form value
  tags        TEXT[] NOT NULL DEFAULT '{}',
  visibility  TEXT NOT NULL DEFAULT 'public',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX posts_user_idx    ON posts (user_id);
CREATE INDEX posts_created_idx ON posts (created_at DESC);

-- Images/videos attached to a post. The prototype embeds base64 data URLs;
-- here we keep a URL (or storage path) instead of the file bytes.
CREATE TABLE post_media (
  id       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id  UUID NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  name     TEXT NOT NULL,
  mime     TEXT NOT NULL,
  url      TEXT NOT NULL
);
CREATE INDEX post_media_post_idx ON post_media (post_id);

-- Freelancer "Add review" on a post: Confirmed / Unclear / Missing + description.
-- 'Comment' is a plain comment with no label.
CREATE TABLE post_comments (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id    UUID NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status     point_status NOT NULL DEFAULT 'Comment',
  text       TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX post_comments_post_idx ON post_comments (post_id, created_at);

-- ---------- OFFERS ----------
-- Private offers sent by freelancers. Selecting one moves the others into the deal.
CREATE TABLE offers (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id       UUID NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  freelancer_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  amount        NUMERIC(12,2) NOT NULL CHECK (amount >= 0),
  deadline      TEXT NOT NULL DEFAULT '',
  message       TEXT NOT NULL DEFAULT '',
  -- 'open'      : visible to the client on the post
  -- 'selected'  : chosen, deal in progress
  -- 'held'      : post locked by another selected offer (restored if that deal is declined)
  -- 'rejected'  : client rejected it
  status        TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','selected','held','rejected')),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (post_id, freelancer_id)              -- one offer per freelancer per post
);
CREATE INDEX offers_post_idx ON offers (post_id);

-- ---------- DEALS & CHECKPOINTS ----------
-- stage: -1 = waiting for both confirmations
--         0 Deal confirmed | 1 Processing | 2 50% | 3 75%
--         4 Check for changes | 5 Project Delivered | 6 Project Received
-- (names match the prototype's CHECKPOINTS array)
CREATE TABLE deals (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id               UUID NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  client_id             UUID NOT NULL REFERENCES users(id),
  freelancer_id         UUID NOT NULL REFERENCES users(id),
  offer_id              UUID NOT NULL REFERENCES offers(id),
  offer_amount          NUMERIC(12,2) NOT NULL,   -- snapshot at selection time
  offer_deadline        TEXT NOT NULL DEFAULT '',
  offer_message         TEXT NOT NULL DEFAULT '',
  client_confirmed      BOOLEAN NOT NULL DEFAULT true,
  freelancer_confirmed  BOOLEAN NOT NULL DEFAULT false,
  stage                 SMALLINT NOT NULL DEFAULT -1 CHECK (stage BETWEEN -1 AND 6),
  rejected              BOOLEAN NOT NULL DEFAULT false,
  rejected_at           TIMESTAMPTZ,
  started_at            TIMESTAMPTZ,
  received_at           TIMESTAMPTZ,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (client_id <> freelancer_id)
);
-- Only ONE live (not declined) deal per post: blocks two freelancers both being selected.
CREATE UNIQUE INDEX deals_one_active_per_post ON deals (post_id) WHERE NOT rejected;
CREATE INDEX deals_client_idx     ON deals (client_id);
CREATE INDEX deals_freelancer_idx ON deals (freelancer_id);

-- Timeline: "Client confirmed...", "Freelancer confirmed...", each stage change.
CREATE TABLE deal_history (
  id       BIGSERIAL PRIMARY KEY,
  deal_id  UUID NOT NULL REFERENCES deals(id) ON DELETE CASCADE,
  event    TEXT,                               -- text events
  stage    SMALLINT CHECK (stage BETWEEN -1 AND 6),  -- stage events
  by_name  TEXT NOT NULL,                      -- user name or 'System'
  at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX deal_history_deal_idx ON deal_history (deal_id, at);

-- Ratings left after a deal reaches stage 6. One per side per deal.
CREATE TABLE project_reviews (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  deal_id     UUID NOT NULL REFERENCES deals(id) ON DELETE CASCADE,
  from_id     UUID NOT NULL REFERENCES users(id),
  to_id       UUID NOT NULL REFERENCES users(id),
  rating      SMALLINT NOT NULL CHECK (rating BETWEEN 1 AND 5),
  text        TEXT NOT NULL CHECK (length(trim(text)) >= 5),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (deal_id, from_id),
  CHECK (from_id <> to_id)
);
CREATE INDEX project_reviews_to_idx ON project_reviews (to_id);

-- ---------- NOTIFICATIONS ----------
-- The prototype groups notifications by group_key and keeps a list of items.
CREATE TABLE notifications (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  recipient_id  UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type          TEXT NOT NULL,                 -- deal_confirmation, offers, project_activity, message_request, review ...
  group_key     TEXT NOT NULL,                 -- e.g. 'deal:<id>', 'offers:<postId>'
  count         INT  NOT NULL DEFAULT 1,
  is_read       BOOLEAN NOT NULL DEFAULT false,
  items         JSONB NOT NULL DEFAULT '[]',   -- [{actorId, actorName, text, postId, dealId, ...}]
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  latest_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX notifications_recipient_idx ON notifications (recipient_id, latest_at DESC);
CREATE INDEX notifications_group_idx     ON notifications (recipient_id, group_key);

-- ---------- MESSAGING ----------
CREATE TABLE message_requests (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  from_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  to_id           UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  post_id         UUID REFERENCES posts(id) ON DELETE SET NULL,
  message         TEXT NOT NULL,
  status          request_status NOT NULL DEFAULT 'pending',
  conversation_id UUID,                        -- set when accepted (FK added below)
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (from_id <> to_id)
);
CREATE INDEX message_requests_to_idx ON message_requests (to_id, status);

CREATE TABLE conversations (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE conversation_participants (
  conversation_id UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (conversation_id, user_id)
);
CREATE INDEX conv_part_user_idx ON conversation_participants (user_id);

CREATE TABLE messages (
  id              BIGSERIAL PRIMARY KEY,
  conversation_id UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  from_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  text            TEXT NOT NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX messages_conv_idx ON messages (conversation_id, created_at);

ALTER TABLE message_requests
  ADD CONSTRAINT message_requests_conv_fk
  FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE SET NULL;

-- ---------- AI REVIEW (placeholders, filled when the AI step is built) ----------
-- One AI run over a post's description.
CREATE TABLE ai_reviews (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id     UUID NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  model       TEXT,                            -- which model produced it
  source_text TEXT NOT NULL,                   -- exact text that was reviewed
  raw_json    JSONB,                           -- model output as returned
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ai_reviews_post_idx ON ai_reviews (post_id, created_at DESC);

-- One labelled point. Confirmed/Unclear must carry a quote that exists in source_text;
-- the backend verifies this before inserting and sets quote_verified.
CREATE TABLE ai_points (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ai_review_id    UUID NOT NULL REFERENCES ai_reviews(id) ON DELETE CASCADE,
  topic           TEXT NOT NULL,               -- e.g. 'Deadline', 'Pages', 'Style'
  status          point_status NOT NULL CHECK (status IN ('Confirmed','Unclear','Missing')),
  quote           TEXT,
  quote_verified  BOOLEAN NOT NULL DEFAULT false,
  vague_terms     TEXT[] NOT NULL DEFAULT '{}',
  question        TEXT,                        -- question to ask the client
  priority        SMALLINT NOT NULL DEFAULT 3,
  user_edited     BOOLEAN NOT NULL DEFAULT false,   -- human oversight: user may override
  -- Confirmed/Unclear need a quote; Missing has none
  CHECK (status = 'Missing' OR quote IS NOT NULL)
);
CREATE INDEX ai_points_review_idx ON ai_points (ai_review_id);

-- Editable brief fields; unresolved ones stay 'To be confirmed'.
-- A freelancer's own copy of the brief is a row with a different owner_id.
CREATE TABLE brief_fields (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id    UUID NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  owner_id   UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  field      TEXT NOT NULL,                    -- 'Goal', 'Deliverables', 'Deadline', ...
  value      TEXT NOT NULL DEFAULT 'To be confirmed',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (post_id, owner_id, field)
);
