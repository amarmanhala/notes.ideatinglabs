CREATE TABLE notes_auth_user (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  emailVerified INTEGER NOT NULL,
  image TEXT,
  createdAt DATE NOT NULL,
  updatedAt DATE NOT NULL,
  notesWelcomeSeen INTEGER DEFAULT 0
);

CREATE TABLE notes_auth_session (
  id TEXT PRIMARY KEY NOT NULL,
  expiresAt DATE NOT NULL,
  token TEXT NOT NULL UNIQUE,
  createdAt DATE NOT NULL,
  updatedAt DATE NOT NULL,
  ipAddress TEXT,
  userAgent TEXT,
  userId TEXT NOT NULL REFERENCES notes_auth_user(id) ON DELETE CASCADE
);
CREATE INDEX notes_auth_session_user_idx ON notes_auth_session(userId);

CREATE TABLE notes_auth_account (
  id TEXT PRIMARY KEY NOT NULL,
  accountId TEXT NOT NULL,
  providerId TEXT NOT NULL,
  userId TEXT NOT NULL REFERENCES notes_auth_user(id) ON DELETE CASCADE,
  accessToken TEXT,
  refreshToken TEXT,
  idToken TEXT,
  accessTokenExpiresAt DATE,
  refreshTokenExpiresAt DATE,
  scope TEXT,
  password TEXT,
  createdAt DATE NOT NULL,
  updatedAt DATE NOT NULL
);
CREATE INDEX notes_auth_account_user_idx ON notes_auth_account(userId);

CREATE TABLE notes_auth_verification (
  id TEXT PRIMARY KEY NOT NULL,
  identifier TEXT NOT NULL,
  value TEXT NOT NULL,
  expiresAt DATE NOT NULL,
  createdAt DATE NOT NULL,
  updatedAt DATE NOT NULL
);
CREATE INDEX notes_auth_verification_identifier_idx ON notes_auth_verification(identifier);

-- No accounts have hosted AI access until a later entitlement flow grants it.
CREATE TABLE notes_hosted_ai_access (
  userId TEXT PRIMARY KEY NOT NULL REFERENCES notes_auth_user(id) ON DELETE CASCADE
);
